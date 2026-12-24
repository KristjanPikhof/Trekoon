import { join } from "node:path";

import { expect, test } from "bun:test";

import { readConversationActivity } from "../../src/board/conversation-activity";
import { createBoardEventBus } from "../../src/board/event-bus";
import { createBoardApiHandler } from "../../src/board/routes";
import { buildBoardSnapshot, buildBoardSnapshotDelta } from "../../src/board/snapshot";
import { listConversation, postConversation } from "../../src/domain/conversation";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { steerPilot } from "../../src/pilot/messages";
import { readRole } from "../../src/pilot/role";
import type { Workflow } from "../../src/pilot/state";
import { withPilotWrite } from "../../src/storage/pilot-guards";
import { openWorksheetFixture, worksheetPlan } from "./worksheet-fixture";

test("the worksheet reverses one acceptance, pauses its consumer and closes only after final proof", () => {
  const f = openWorksheetFixture();
  try {
    const domain = new TrackerDomain(f.db);
    const snapshot = () => buildBoardSnapshot(domain);
    const epic = () => snapshot().epics.find(epic => epic.id === f.id)!;
    const { ids } = f;
    f.advanceTo("returned");
    expect(snapshot().epics.map(e => e.progress.phase).sort()).toEqual(["completed", "current", "current", "current"]);
    expect(snapshot().epics.find(e => e.title === "Lesson library")?.progress.total).toBe(0);
    const plain = () => snapshot().epics.find(e => e.id === f.ordinary.id)!.progress;
    expect(plain()).toMatchObject({ total: 1, unit: "done" });
    new MutationService(f.db, f.cwd).createTask({ epicId: f.ordinary.id, title: "Read a story", description: "Read one short story." });
    expect(plain().total).toBe(2);

    expect(epic().progress.tasks[ids.export]).toMatchObject({ state: "returned", reason: "Move the last exercise onto a new page." });
    f.advanceTo("corrected");
    expect(epic().progress.tasks[ids.export]?.state).toBe("review");
    f.advanceTo("six");
    expect(epic().progress).toMatchObject({ completed: 6, total: 13, unit: "accepted" });
    f.advanceTo("reopened");
    const { progress } = epic();
    expect(progress.completed).toBe(5);
    expect(progress.tasks[ids.export]).toMatchObject({ state: "reopened", reason: expect.stringContaining("Landscape printing") });
    expect(progress.tasks[ids.preview]).toMatchObject({ state: "paused", owner: "Theo", unfinishedPrerequisiteIds: [ids.export] });
    expect(Object.values(progress.tasks).filter(t => t.state === "blocked")).toHaveLength(5);
    expect(progress.tasks[ids.publish]?.unfinishedPrerequisiteIds).toEqual([ids.preview, ids.save]);
    expect(buildBoardSnapshotDelta(domain, { epicIds: [f.id] }).epics).toEqual([epic()]);
    f.advanceTo("recovered");
    expect(epic().progress.completed).toBe(6);
    expect(epic().progress.tasks[ids.preview]).toMatchObject({ state: "in_progress", owner: "Theo", reason: null });
    f.advanceTo("accepted");
    expect(epic().progress).toMatchObject({ completed: 13, phase: "current" });
    expect(epic().pilot?.closure).toBeUndefined();
    f.advanceTo("closed");
    expect(epic().progress.phase).toBe("completed");
    expect(epic().pilot?.closure).toMatchObject({ verifiedBy: "lead", proof: { print: "[local file]" },
      observed: expect.stringContaining("Physical printers were not tested"), at: Date.parse("2026-12-23T18:48:18+02:00") });
  } finally { f.close(); }
});

test("review events have stable identities, original times, revision numbers and recorded causes", () => {
  const f = openWorksheetFixture({ discussion: false });
  try {
    const read = () => readConversationActivity(f.db, f.id);
    f.advanceTo("reopened");
    const first = read();
    f.advanceTo("closed");
    const all = read();
    expect(all.slice(0, first.length)).toEqual(first);
    expect(read()).toEqual(all);
    expect(new Set(all.map(event => event.id)).size).toBe(all.length);
    const events = all.filter(event => event.taskId === f.ids.export);
    expect(events.map(e => e.status)).toEqual(["assign", "claim", "verified subtask", "submit", "reviewer", "review",
      "return", "submit", "review", "accept", "reopen", "submit", "review", "accept"]);
    expect(events.filter(e => e.status === "review").map(e => [e.actor, e.decision, e.submissionNumber])).toEqual([
      ["Rae", "request-changes", 1], ["Rae", "approve", 2], ["Rae", "approve", 3],
    ]);
    expect(events.filter(e => e.progress).map(e => e.progress)).toEqual([
      { before: 5, after: 6, total: 13 }, { before: 6, after: 5, total: 13 }, { before: 5, after: 6, total: 13 },
    ]);
    expect(events.find(e => e.status === "claim")).toMatchObject({ actor: "Luna", createdAt: Date.parse("2026-12-23T10:00:00+02:00") });
    expect(all.find(e => e.status === "paused")).toMatchObject({ taskId: f.ids.preview, relatedTaskId: f.ids.export, actor: "lead" });
    expect(all.find(e => e.status === "continue")).toMatchObject({ taskId: f.ids.preview, relatedTaskId: f.ids.export,
      reason: "The corrected export matches the preview." });
    expect(all.at(-2)).toMatchObject({ status: "accept", createdAt: Date.parse("2026-12-23T18:41:49+02:00") });
    expect(all.at(-1)).toMatchObject({ status: "close", actor: "lead", createdAt: Date.parse("2026-12-23T18:48:18+02:00") });
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=json_remove(workflow, '$.history[0]') WHERE epic_id=?").run(f.id));
    expect(read().some(event => event.progress)).toBe(false);
  } finally { f.close(); }
});

test("activity separates fixes from passes by submission and redacts the contents of each check", async () => {
  const plan = structuredClone(worksheetPlan);
  plan.pilot.tasks.source!.criteria.push({ id: "warning", outcome: "A warning appears.", proof: "Check the empty set." });
  const f = openWorksheetFixture({ plan });
  try {
    const task = "source";
    const worker = f.worker(task);
    f.call(worker, "claim");
    const submit = () => String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Worksheet", summary: "Chose a set.",
      evidence: { result: "note: Compared sets.", warning: "note: Checked the empty set." },
    } }).submission);
    const result = { pass: "Both sets match." };
    const first = submit();
    f.call(f.lead, "verify", { task, ref: first, input: { submissionId: first,
      checks: { result, warning: { fix: "Warn on an empty set." } } } });
    const next = submit();
    f.call(f.lead, "verify", { task, ref: next, input: { submissionId: next,
      checks: { result, warning: { pass: "Warning shown. See /tmp/PRIVATE-MARKER/log.txt and token=PRIVATE-MARKER" } } } });
    const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture" });
    const response = await handle(new Request(`http://board.test/api/epics/${f.id}/conversation`,
      { headers: { authorization: "Bearer fixture" } }));
    const { activity } = (await response.json()).data;
    expect(JSON.stringify(activity)).not.toContain("PRIVATE-MARKER");
    expect(activity.filter((e: { checks?: unknown }) => e.checks)).toMatchObject([
      { status: "return", submissionNumber: 1, checks: { warning: "Warn on an empty set." } },
      { status: "accept", submissionNumber: 2, checks: { result: result.pass, warning: "Warning shown. See [local file] and token=REDACTED" } },
    ]);
  } finally { f.close(); }
});

test("authenticated snapshots, stream and activity show public decisions but no private coordination", async () => {
  const f = openWorksheetFixture();
  const eventBus = createBoardEventBus();
  try {
    f.advanceTo("returned");
    const worker = f.workers.export!;
    const secret = "PRIVATE-MARKER";
    const { message } = f.call(worker, "send", { target: "lead", text: secret, requestId: "private" });
    f.call(f.lead, "answer", { ref: (message as { id: string }).id, text: secret + "-answer" });
    f.call(worker, "send", { target: "lead", criterion: "handoff", text: secret, requestId: "private-handoff" });
    postConversation(f.db, f.cwd, { epicId: f.id, kind: "question", text: "Which test? token=" + secret, requestId: "public" });
    new MutationService(f.db, f.cwd).updateEpic(f.ordinary.id, { description: "See /Users/" + secret + "/proof.log and https://test.example/?key=" + secret });
    f.advanceTo("closed");
    const token = "TEST-SESSION";
    const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token, eventBus });
    const conversation = "/epics/" + f.id + "/conversation";
    const get = (path: string) => handle(new Request("http://board.test/api" + path, { headers: { cookie: "trekoon_board_session=" + token } }));
    const reader = (await get("/snapshot/stream")).body!.getReader();
    try {
      const frame = async () => new TextDecoder().decode((await reader.read()).value);
      const initial = await frame();
      eventBus.publishSnapshotDelta(buildBoardSnapshotDelta(new TrackerDomain(f.db), { epicIds: [f.id] }));
      const delta = await frame();
      const snapshot = await (await get("/snapshot")).text();
      const activity = await (await get(conversation)).text();
      expect(activity).toContain("Will the answer key print separately?");
      expect(activity).toContain("Only the teacher copy includes solutions.");
      expect(activity).toContain('"status":"reviewer"');
      expect(activity).toContain('"status":"close"');
      for (const response of [snapshot, activity, initial, delta]) {
        expect(response).toContain("Rae");
        for (const marker of [worker.secret, f.lead.secret, token, secret, "lead_hash", "sha256", "accessProof"]) {
          expect(response.toLowerCase()).not.toContain(marker.toLowerCase());
        }
      }
    } finally { await reader.cancel(); }
  } finally { eventBus.close(); f.close(); }
});

test("amendment preserves historical totals and records a total-only change", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("six");
    const { subtasks, ...plan } = structuredClone(worksheetPlan);
    plan.tasks.pop();
    plan.deps = plan.deps.filter(edge => edge.source !== "@publish");
    plan.pilot.deliverables = plan.pilot.deliverables.filter(edge => edge.source !== "publish");
    delete plan.pilot.tasks.publish;
    f.call(f.lead, "amend", { ref: String(f.call(f.lead, "resume").version), text: "Publish separately.", input: plan });
    const all = readConversationActivity(f.db, f.id);
    expect(all.findLast(e => e.status === "accept")?.progress?.total).toBe(13);
    expect(all.at(-1)?.progress).toEqual({ before: 6, after: 6, previousTotal: 13, total: 12 });
  } finally { f.close(); }
});

test("the last of two rechecks restores an accepted task to the count", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("accepted");
    const count = () => {
      const events = readConversationActivity(f.db, f.id);
      const current = buildBoardSnapshot(new TrackerDomain(f.db)).epics.find(e => e.id === f.id)!.progress;
      expect(events.findLast(event => event.progress)?.progress?.after).toBe(current.completed);
      return current;
    };
    for (const task of ["save", "preview"]) {
      f.call(f.lead, "reopen", { task, text: "Recheck the long worksheet." });
    }
    const before = count().completed;
    for (const task of ["save", "preview"] as const) {
      const artifact = ".trekoon/evidence/" + task + "-1.txt";
      const ref = String(f.call(f.workers[task]!, "submit", { input: {
        criteriaRevision: 1, artifact, summary: "Checked the long sheet.", evidence: { result: artifact },
      } }).submission);
      f.call(f.lead, "verify", { task, ref, target: artifact,
        input: { submissionId: ref, checks: { result: { pass: "The long sheet fits." } } } });
    }
    expect(count().completed).toBe(before + 2);
    expect(count().tasks[f.ids.publish]).toMatchObject({
      state: "paused", unfinishedPrerequisiteIds: [], recheckIds: [f.ids.save, f.ids.preview],
    });
    f.call(f.lead, "continue", { task: "publish", ref: "save", text: "Saved draft matches." });
    expect(count().tasks[f.ids.publish]).toMatchObject({ state: "paused", recheckIds: [f.ids.preview] });
    f.call(f.lead, "continue", { task: "publish", ref: "preview", text: "Preview matches." });
    expect(count().completed).toBe(before + 3);
    expect(count().tasks[f.ids.publish]?.state).toBe("accepted");
  } finally { f.close(); }
});

test("retained pauses keep their public message IDs after earlier history is removed", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("six");
    for (const key of ["preview", "save"] as const) {
      const { revision } = f.call(f.lead, "brief", { task: key });
      steerPilot(f.db, f.id, f.ids[key], Number(revision), "Check " + key, key, f.cwd);
    }
    const message = listConversation(f.db, f.id).find(m => m.taskId === f.ids.save)!;
    const workflow = f.db.query<{ workflow: string }, [string]>("SELECT workflow FROM pilot_epics WHERE epic_id=?").get(f.id)!;
    const state = JSON.parse(workflow.workflow) as Workflow;
    state.history = state.history.slice(-1);
    const read = () => {
      withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));
      return readConversationActivity(f.db, f.id);
    };
    expect(read()).toMatchObject([{ id: message.id, status: "paused", taskId: f.ids.save }]);
    // Before steering persisted direct links, only a unique task and text match is safe.
    delete state.history[0]!.messageId;
    expect(read()).toMatchObject([{ id: message.id, status: "paused", taskId: f.ids.save }]);
  } finally { f.close(); }
});

test("a rejected fix and an independent approval leave the reopened worksheet unresolved until lead acceptance", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("reopened");
    const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture" });
    const check = async (count: number, state: string, resolution: number | null) => {
      const current = buildBoardSnapshot(new TrackerDomain(f.db)).epics.find(e => e.id === f.id)!;
      expect(current.progress.completed).toBe(count);
      expect(readConversationActivity(f.db, f.id).findLast(e => e.progress)?.progress?.after).toBe(count);
      const response = await handle(new Request(`http://board.test/api/epics/${f.id}/tasks/${f.ids.export}/reviews`,
        { headers: { authorization: "Bearer fixture" } }));
      const data = (await response.json()).data;
      expect(data.state).toBe(state);
      expect(data.rounds[1].resolvedBy).toBe(resolution);
      expect(data.rounds[2]).toMatchObject({ verdict: { decision: "return" }, reopenedBy: null, resolvedBy: resolution });
    };
    const task = "export";
    const submit = (summary: string) => String(f.call(f.workers.export!, "submit", { input: {
      criteriaRevision: 1, artifact: "Worksheet", summary, evidence: { result: "note: Compared both copies." },
    } }).submission);
    const rejected = submit("Moved the diagram.");
    f.call(f.lead, "return", { task, ref: rejected, criterion: "result", text: "Still missing a page number." });
    await check(5, "returned", null);
    const ref = submit("Moved the page number too.");
    f.call(readRole(join(f.cwd, "reviewer.role")), "review", { ref, decision: "approve", text: "Both fit." });
    await check(5, "review", null);
    f.call(f.lead, "verify", { task, ref, input: { submissionId: ref, checks: { result: { pass: "Both copies fit." } } } });
    await check(6, "accepted", 4);
  } finally { f.close(); }
});
