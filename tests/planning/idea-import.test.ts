import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decode } from "@toon-format/toon";
import { afterEach, expect, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { archiveIdea, createIdea, getIdea, listIdeas, postIdeaComment, readIdeaThread, updateIdea } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { renderResult } from "../../src/io/output";
import { amendPlan } from "../../src/pilot/amend";
import { changePilot } from "../../src/pilot/record";
import type { IdeaSource, PilotPlan } from "../../src/planning/pilot-plan";
import { openTrekoonDatabase } from "../../src/storage/database";
import { renewalPlan } from "../fixtures/pilot/renewal";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0)) close(); });

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-idea-import-"));
  const storage = openTrekoonDatabase(cwd);
  cleanup.push(() => { storage.close(); rmSync(cwd, { force: true, recursive: true }); });
  const { db } = storage;
  const first = createIdea(db, cwd, { title: "Renew expired sessions" });
  const second = createIdea(db, cwd, { title: "Resume a saved action" });
  const other = createIdea(db, cwd, { title: "Explain session renewal" });
  function snapshot() {
    const tables = ["epics", "pilot_epics", "tasks", "subtasks", "dependencies", "idea_tasks", "idea_comments",
      "events", "idea_applied_events", "pilot_applied_events", "pilot_write_scope"];
    const counts = Object.fromEntries(tables.map(table => [table,
      db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n]));
    return { counts, ideas: listIdeas(db) };
  }
  function run(input: unknown, ...flags: string[]) {
    writeFileSync(join(cwd, "plan.json"), JSON.stringify(input));
    return runEpic({ cwd, mode: "json", args: ["create", "--from-file", "plan.json", ...flags] });
  }
  const strict = (input: unknown, ...flags: string[]) => run(input, "--quality", "strict", ...flags);
  const show = (id: string, ...flags: string[]) => runEpic({ cwd, mode: "json", args: ["show", id, ...flags] });
  return { cwd, db, first, second, other, snapshot, run, strict, show };
}

function source({ id, revision }: { id: string; revision: number }, ...taskKeys: string[]): IdeaSource {
  return { ideaId: id, revision, taskKeys };
}

function plan(...sources: IdeaSource[]) {
  const base = renewalPlan();
  base.pilot.questions = [];
  return {
    ...base,
    subtasks: [{ key: "trace", parent: "@api", title: "Capture a response", description: "Verify the contract." }],
    ideas: { selectedIds: sources.map(s => s.ideaId), sources },
  };
}

test("an independent selection catches missing, extra and substituted ideas before preview or import", async () => {
  const { first, second, other, snapshot, strict } = fixture();
  const both = plan(source(first, "api"), source(second, "ui"));
  const { ideas, ...standalone } = both;
  const expected = ["--expect-ideas", [second.id, first.id].join(",")];
  const before = snapshot();
  for (const flags of [["--dry-run"], []]) {
    for (const input of [standalone, plan(source(first, "api")), plan(...ideas.sources, source(other, "ui")),
      plan(source(other, "ui"), source(first, "api"))]) {
      expect((await strict(input, ...expected, ...flags)).error?.message).toContain("--expect-ideas");
    }
    for (const args of [["--expect-ideas"], ["--expect-ideas", first.id + "," + first.id], [...expected, ...expected]]) {
      expect((await strict(both, ...args, ...flags)).ok).toBeFalse();
    }
  }
  expect((await strict(standalone, "--dry-run")).ok).toBeTrue();
  const preview = await strict(both, ...expected, "--dry-run");
  expect(preview.data).toMatchObject({ ideas });
  expect(snapshot()).toEqual(before);
  const saved = await strict(both, ...expected, "--summary");
  expect(saved.data).toMatchObject({ ideas, fingerprint: (preview.data as { fingerprint: string }).fingerprint });
  expect(snapshot().counts).toMatchObject({ epics: 1, idea_tasks: 2 });
});

test("strict previews fingerprint the exact discussion revision and task coverage; a single-source summary keeps the real links", async () => {
  const { cwd, db, first, second, snapshot, strict, show } = fixture();
  const single = plan(source(first, "api"));
  const before = snapshot();
  const preview = await strict(single, "--dry-run");
  expect(preview.data).toMatchObject({ dryRun: true, readiness: { status: "ready" } });
  const { fingerprint, ideas: previewIdeas } = preview.data as { fingerprint: string; ideas: unknown };
  expect(previewIdeas).toEqual(single.ideas);
  expect(preview.human).toContain(`Idea ${first.id} (revision 1) → api`);
  expect((await strict(single, "--summary", "--dry-run")).data).toMatchObject({ fingerprint });
  for (const changed of [plan(source(first, "ui")), plan(source(second, "api"))]) {
    const alternate = await strict(changed, "--dry-run");
    expect(alternate.ok).toBeTrue();
    expect(alternate.data).not.toMatchObject({ fingerprint });
  }
  expect(snapshot()).toEqual(before);

  const comment = postIdeaComment(db, cwd, { ideaId: first.id, text: "Publish both responses.", requestId: "request" }, "Sam");
  const afterComment = snapshot();
  for (const flags of [["--dry-run"], []]) {
    const stale = await strict(single, ...flags);
    expect(stale.data).toMatchObject({ code: "precondition_failed", ideaId: first.id, providedVersion: 1, currentVersion: 2 });
    expect(stale.human).toContain("latest discussion");
    expect(stale.human).toContain(first.id);
    expect(stale.human).toContain("No changes written.");
  }
  const fresh = plan(source(readIdeaThread(db, first.id), "api"));
  const updated = await strict(fresh, "--dry-run");
  expect(updated.ok).toBeTrue();
  expect(updated.data).not.toMatchObject({ fingerprint });
  expect(snapshot()).toEqual(afterComment);
  const saved = await strict(fresh, "--summary");
  expect(saved.ok).toBeTrue();
  expect(decode(renderResult(saved, "toon"))).toEqual(JSON.parse(renderResult(saved, "json")));
  const { epic, ideas } = saved.data as { epic: { id: string }; ideas: unknown };
  const planned = readIdeaThread(db, first.id);
  expect(planned).toMatchObject({ status: "planned", epicId: epic.id, revision: 3, comments: [comment] });
  expect(planned.taskIds).toHaveLength(1);
  expect(ideas).toEqual({ selectedIds: [first.id], sources: [{ ...source({ ...first, revision: 2 }, "api"), taskIds: planned.taskIds }] });
  expect(saved.data).toMatchObject({ fingerprint: (updated.data as { fingerprint: string }).fingerprint });
  expect((await show(epic.id)).data).toMatchObject({ ideas, pilot: { tasks: { api: { id: planned.taskIds[0] } } } });
  expect(getIdea(db, second.id)).toEqual(second);
});

test("preview and save redact sensitive idea IDs, unknown task keys and malformed fields in every output mode", async () => {
  const { first, snapshot, run } = fixture();
  const before = snapshot();
  const secret = "syntheticPrivateValue";
  const input = plan(source(first, "api"));
  const unreviewed = { key: `eyJheader.eyJbody.${secret}`, title: "Extra task", description: "Missing criteria." };
  for (const flags of [["--dry-run"], []]) {
    const missing = await run(plan(source({ id: `token=${secret}`, revision: 1 }, "api")), ...flags);
    const unknown = await run(plan(source(first, `Bearer ${secret}`)), "--quality", "strict", ...flags);
    const unmatched = await run({ ...input, ideas: { ...input.ideas, selectedIds: [first.id, `/tmp/${secret}`] } }, ...flags);
    const malformed = await run({
      ...input,
      ideas: { ...input.ideas, [`api_key=${secret}`]: true, [`/tmp/${secret}`]: true },
      pilot: { ...input.pilot, tasks: { ...input.pilot.tasks, [`/tmp/${secret}`]: {}, [`Bearer\t${secret}`]: {} } },
    }, ...flags);
    const partial = await run({ ...input, tasks: [...input.tasks, unreviewed] }, ...flags);
    expect(missing.error?.code).toBe("not_found");
    expect(unknown.human).toContain("Unknown task key");
    expect(unknown.data).toMatchObject({ ideaId: first.id, quality: { mode: "strict" } });
    expect(unmatched.human).toContain("Missing idea sources");
    expect(malformed.human).toContain("$.ideas");
    expect(partial.data).toMatchObject({ readiness: { status: "partial", tasks: { api: [] } } });
    for (const result of [missing, unknown, unmatched, malformed, partial]) {
      expect(result.ok).toBeFalse();
      for (const mode of ["human", "json", "toon"] as const) expect(renderResult(result, mode)).not.toContain(secret);
    }
  }
  expect(snapshot()).toEqual(before);
});

test("invalid selections, revisions and task keys fail strict preview and save without any writes", async () => {
  const { first, second, snapshot, strict } = fixture();
  const a = source(first, "api");
  const b = source(second, "ui");
  const input = plan(a, b);
  const before = snapshot();
  const { selectedIds, sources } = input.ideas;
  for (const ideas of [
    null, [], {}, { sources }, { selectedIds }, { selectedIds: [], sources: [] },
    { selectedIds: [first.id, first.id], sources }, { selectedIds, sources: [a] },
    { selectedIds: [first.id], sources }, { selectedIds, sources: [a, a] },
    { selectedIds, sources, unexpected: true }, { selectedIds, sources: [a, { ...b, taskIds: [] }] },
    ...[undefined, 0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map(revision => ({ selectedIds, sources: [a, { ...b, revision }] })),
    ...[undefined, [], [""], "ui", ["ui", "ui"], ["missing"], ["@api"], ["trace"], ["constructor"], ["__proto__"]]
      .map(taskKeys => ({ selectedIds, sources: [a, { ...b, taskKeys }] })),
  ]) {
    for (const flags of [["--dry-run"], []]) {
      const result = await strict({ ...input, ideas }, ...flags);
      expect(result.error?.code).toBe("invalid_input");
    }
  }
  expect(snapshot()).toEqual(before);
});

test("selecting ideas requires a ready pilot, even without strict mode; ordinary imports retain their holds", async () => {
  const { first, snapshot, run, strict } = fixture();
  const { ideas } = plan(source(first, "api"));
  const partial = renewalPlan();
  const before = snapshot();
  for (const flags of [["--dry-run"], []]) {
    expect((await strict({ ...partial, ideas }, ...flags)).data).toMatchObject({ readiness: { status: "partial" } });
    expect((await run({ ...partial, ideas, pilot: {} }, ...flags)).data).toMatchObject({ readiness: { status: "draft" } });
    expect((await strict({ ...partial, ideas, pilot: {} }, ...flags)).data).toMatchObject({ quality: { handoffReady: false } });
  }
  expect(snapshot()).toEqual(before);
  const ordinary = await strict(partial);
  expect(ordinary.data).toMatchObject({ readiness: { status: "partial" } });
  expect(ordinary.data).not.toHaveProperty("ideas");
  expect(snapshot().ideas).toEqual(before.ideas);
});

test("a stale edit, archive or missing second idea aborts the whole graph and names the conflicting idea", async () => {
  const { cwd, db, first, second, snapshot, strict } = fixture();
  const input = plan(source(first, "api"), source(second, "ui"));
  expect((await strict(input, "--dry-run")).ok).toBeTrue();
  updateIdea(db, cwd, second.id, { description: "Retry only once." });
  const edited = snapshot();
  expect((await strict(input)).data).toMatchObject({ code: "precondition_failed", ideaId: second.id, currentVersion: 2 });
  expect(snapshot()).toEqual(edited);
  const archived = archiveIdea(db, cwd, second.id);
  const missing = { id: randomUUID(), revision: 1 };
  const before = snapshot();
  for (const flags of [["--dry-run"], []]) {
    expect((await strict(input, ...flags)).data).toMatchObject({ code: "invalid_state", ideaId: archived.id, status: "archived" });
    const absent = await strict(plan(source(first, "api"), source(missing, "ui")), ...flags);
    expect(absent.data).toMatchObject({ code: "not_found", ideaId: missing.id });
  }
  expect(snapshot()).toEqual(before);
});

test("a late link failure rolls back enrollment, graph, links and events; one save then covers grouped and split ideas", async () => {
  const { db, first, second, other, snapshot, strict, show } = fixture();
  const input = plan(source(first, "api", "ui"), source(second, "ui"));
  const before = snapshot();
  db.exec(`CREATE TRIGGER reject_last BEFORE INSERT ON idea_tasks WHEN (SELECT count(*) FROM idea_tasks) = 2
    AND EXISTS (SELECT 1 FROM events WHERE operation = 'dependency.added')
    AND EXISTS (SELECT 1 FROM events WHERE operation = 'idea.planned')
    BEGIN SELECT RAISE(ABORT, 'late link failure'); END`);
  for (const flags of [["--dry-run"], []]) {
    expect((await strict(input, ...flags)).ok).toBeFalse();
    expect(snapshot()).toEqual(before);
  }
  db.exec("DROP TRIGGER reject_last");
  const preview = await strict(input, "--dry-run");
  expect(preview.data).toMatchObject({ ideas: input.ideas });
  expect(snapshot()).toEqual(before);
  const saved = await strict(input);
  expect(saved.ok).toBeTrue();
  const { epic, pilot, ideas } = saved.data as { epic: { id: string }; pilot: PilotPlan; ideas: unknown };
  const api = pilot.tasks.api!.id;
  const ui = pilot.tasks.ui!.id;
  expect(saved.data).toMatchObject({ fingerprint: (preview.data as { fingerprint: string }).fingerprint, epic: { status: "todo" } });
  expect(ideas).toEqual({ selectedIds: [first.id, second.id], sources: [
    { ...source(first, "api", "ui"), taskIds: [api, ui] }, { ...source(second, "ui"), taskIds: [ui] },
  ] });
  for (const flags of [[], ["--all"], ["--view", "compact"], ["--view", "tree"]]) {
    const read = await show(epic.id, ...flags);
    expect(read.data).toMatchObject({ ideas });
    expect(read.human).toContain(`Idea ${first.id} (revision 1) → api, ui`);
  }
  expect(getIdea(db, first.id)).toMatchObject({ status: "planned", epicId: epic.id, taskIds: [api, ui].sort() });
  expect(getIdea(db, second.id)).toMatchObject({ status: "planned", epicId: epic.id, taskIds: [ui] });
  expect(getIdea(db, other.id)).toEqual(other);
  expect(snapshot().counts).toMatchObject({ epics: 1, pilot_epics: 1, tasks: 3, subtasks: 1, dependencies: 1, idea_tasks: 3,
    events: 11, idea_applied_events: 5, pilot_applied_events: 8, pilot_write_scope: 0 });
  expect(db.query("SELECT operation FROM events ORDER BY created_at").values().flat().slice(3)).toEqual([
    "epic.created", "task.created", "task.created", "task.created", "subtask.created", "dependency.added", "idea.planned", "idea.planned",
  ]);
  expect(db.query("SELECT status FROM tasks").values().flat()).toEqual(["todo", "todo", "todo"]);
  expect(db.query("SELECT lead_hash, workflow FROM pilot_epics").get()).toEqual({ lead_hash: null, workflow: null });
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});

test("amending the plan preserves the reviewed sources and cannot replace the selection or remove a linked task", async () => {
  const { cwd, db, first, second, strict, show } = fixture();
  const saved = await strict(plan(source(first, "docs")));
  const { epic, ideas } = saved.data as { epic: { id: string }; ideas: unknown };
  const lead = { kind: "lead", name: "test", secret: "", epicId: epic.id, taskId: null } as const;
  const amend = (input: unknown) => changePilot(db, cwd, epic.id, (p, mutations) => amendPlan(db, p, lead, {
    role: lead, input, ref: String(p.row.version), text: "Clarify the renewal description.",
  }, mutations));
  const base = renewalPlan();
  base.pilot.questions = [];
  expect(() => amend({ ...base, ideas: plan(source(second, "ui")).ideas })).toThrow("Omit ideas");
  const { api, ui } = base.pilot.tasks;
  expect(() => amend({ ...base, tasks: base.tasks.filter(t => t.key !== "docs"), pilot: { ...base.pilot, tasks: { api, ui } } }))
    .toThrow("linked to a planned idea");
  amend({ ...base, description: "Readers lose their saved action on renewal." });
  expect((await show(epic.id)).data).toMatchObject({ ideas });
  expect(getIdea(db, second.id)).toEqual(second);
});

test("concurrent overlapping CLI imports have one winner; retries and mixed selections return the existing epic", async () => {
  const { cwd, db, first, second, other, snapshot, strict } = fixture();
  const plans = [first, other].map(own => plan(source(own, "api"), source(second, "ui")));
  const attempts = plans.map((input, i) => {
    const file = join(cwd, `plan-${i}.json`);
    writeFileSync(file, JSON.stringify(input));
    return Bun.spawn([process.execPath, join(import.meta.dir, "../../src/index.ts"), "--json", "epic", "create",
      "--from-file", file, "--summary", "--quality", "strict"], { cwd, stdout: "pipe", stderr: "pipe" });
  });
  const results = await Promise.all(attempts.map(async child => {
    const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { exit, reply: JSON.parse(exit === 0 ? out : err) };
  }));
  expect(results.map(r => r.exit).sort()).toEqual([0, 1]);
  const winner = results.findIndex(r => r.exit === 0);
  const epicId = results[winner]!.reply.data.epic.id;
  const shared = getIdea(db, second.id);
  expect(shared.epicId).toBe(epicId);
  expect(results[1 - winner]!.reply.data).toMatchObject({ code: "invalid_state", ideaId: second.id, status: "planned", epicId, taskIds: shared.taskIds });
  const untouched = winner === 0 ? other : first;
  expect(getIdea(db, untouched.id)).toEqual(untouched);
  const before = snapshot();
  expect(before.counts).toMatchObject({ epics: 1, pilot_epics: 1, tasks: 3, dependencies: 1, subtasks: 1, idea_tasks: 2, events: 11 });
  for (const input of plans) {
    for (const flags of [["--dry-run"], []]) {
      const retry = await strict(input, ...flags);
      expect(retry.data).toMatchObject({ code: "invalid_state", status: "planned", epicId });
      expect(retry.human).toContain(epicId);
    }
  }
  expect(snapshot()).toEqual(before);
});

test("replanning a released idea keeps original pilot sources, task records and review state intact", async () => {
  const { db, cwd, first, second, strict, show } = fixture();
  const comment = postIdeaComment(db, cwd, { ideaId: first.id, text: "Remember denial too.", requestId: "note" }, "Sam");
  const imported = await strict(plan(source(getIdea(db, first.id), "api", "ui"), source(second, "api")), "--summary");
  expect(imported.ok).toBeTrue();
  const { epic, ideas } = imported.data as { epic: { id: string }; ideas: unknown };
  const writer = new MutationService(db, cwd);
  const original = () => ({
    pilot: db.query("SELECT * FROM pilot_epics WHERE epic_id=?").get(epic.id),
    tasks: db.query("SELECT * FROM tasks WHERE epic_id=? ORDER BY id").all(epic.id),
    history: db.query("SELECT * FROM events WHERE entity_kind='task' AND entity_id IN (SELECT id FROM tasks WHERE epic_id=?) ORDER BY id")
      .all(epic.id),
    retained: getIdea(db, second.id),
  });
  const before = original();
  const preview = writer.previewEpicArchive(epic.id);
  writer.archiveEpic(epic.id, preview.version, preview.fingerprint, [first.id], "archive");
  const released = readIdeaThread(db, first.id);
  expect(released).toMatchObject({ status: "open", epicId: null, revision: 4, comments: [comment], taskIds: [] });
  const next = await strict(plan(source(released, "docs")), "--summary");
  expect(next.ok).toBeTrue();
  const newEpicId = (next.data as { epic: { id: string } }).epic.id;
  expect(newEpicId).not.toBe(epic.id);
  expect(readIdeaThread(db, first.id)).toMatchObject({ status: "planned", epicId: newEpicId, revision: 5, comments: [comment] });
  expect(original()).toEqual(before);
  expect((await show(epic.id)).data).toMatchObject({ ideas });
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});
