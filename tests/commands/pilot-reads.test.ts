import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { runSession } from "../../src/commands/session";
import { runSubtask } from "../../src/commands/subtask";
import { runTask } from "../../src/commands/task";
import { buildTaskReadiness } from "../../src/commands/task-readiness";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { renderMarkdown } from "../../src/export/render-markdown";
import { buildEpicExportBundle } from "../../src/export/build-epic-export-bundle";
import { emptyWork, newWorkflow } from "../../src/pilot/state";
import type { PilotPlan } from "../../src/planning/pilot-plan";
import { openTrekoonDatabase } from "../../src/storage/database";
import { rollbackDatabase } from "../../src/storage/migrations";
import { openFixture } from "../pilot/fixture";
import plan from "../fixtures/pilot/session-renewal.json";
import { withPilotWrite } from "../../src/storage/pilot-guards";

const workspaces: string[] = [];
function workspace(): string {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-pilot-reads-"));
  workspaces.push(cwd);
  return cwd;
}
afterEach(() => {
  for (const cwd of workspaces.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

test("ready, waves and session use the same available work; brief and export carry the promised result", async () => {
  const cwd = workspace();
  const context = { cwd, mode: "toon" as const };
  const file = join(import.meta.dir, "../fixtures/pilot/session-renewal.json");
  const created = await runEpic({ ...context, args: ["create", "--from-file", file] });
  expect(created.ok).toBe(true);
  const { epic, pilot } = created.data as { epic: { id: string }; pilot: PilotPlan };
  const { api, docs, ui } = pilot.tasks;
  const { db, close } = openTrekoonDatabase(cwd);
  try {
    const workflow = newWorkflow();
    workflow.tasks[api!.id] = { ...emptyWork(), state: "review" };
    withPilotWrite(db, () => db.query("UPDATE pilot_epics SET workflow = ? WHERE epic_id = ?").run(JSON.stringify(workflow), epic.id));
    const brief = await runTask({ ...context, args: ["brief", ui!.id, "--owner", "lead"] });
    expect(brief.data).toMatchObject({ state: "blocked", next: `trekoon --toon epic waves ${epic.id}`, intent: pilot.outcome });
    expect(brief.human).toContain("Publish the renewal contract");
    expect(brief.human).toContain("Denial recording.");
    expect(brief.human).not.toContain("task done");

    for (const args of [["ready"], ["ready", "--epic", epic.id]]) {
      const ready = await runTask({ ...context, args });
      expect(ready.data).toMatchObject({ candidates: [{ task: { id: docs!.id } }], inFlight: [{ id: api!.id, state: "review" }],
        blocked: [{ task: { id: ui!.id }, pilot: { state: "blocked" } }] });
    }
    const waves = await runEpic({ ...context, args: ["waves", epic.id] });
    expect(waves.data).toMatchObject({ summary: { readyCount: 1, blockedCount: 1 } });
    for (const args of [[], ["--epic", epic.id], ["--item", api!.id]]) {
      const session = await runSession({ ...context, args });
      expect(session.ok).toBe(true);
      expect(session.human).toContain("epic waves");
      expect(session.human).not.toContain("task claim");
    }
    const show = await runEpic({ ...context, args: ["show", epic.id] });
    expect(show.human.indexOf(pilot.outcome)).toBeLessThan(show.human.indexOf("Deliverables"));
    expect(show.human).toContain("Needs Publish the renewal contract");
    const path = join(cwd, "plan.md");
    const exported = await runEpic({ ...context, args: ["export", epic.id, "--path", path] });
    expect(exported.ok).toBe(true);
    const markdown = readFileSync(path, "utf8");
    expect(markdown).toContain(pilot.outcome);
    expect(markdown.indexOf("## Deliverables")).toBeLessThan(markdown.indexOf("## Summary"));
    expect(markdown).toContain("Needs Publish the renewal contract");

    workflow.answers["0"] = "Use the regular sign-in screen.";
    workflow.tasks[ui!.id] = { ...emptyWork(), disposition: { [api!.id]: "Use the reviewed fixture." } };
    withPilotWrite(db, () => db.query("UPDATE pilot_epics SET workflow = ? WHERE epic_id = ?").run(JSON.stringify(workflow), epic.id));
    const updated = await runTask({ ...context, args: ["ready", "--epic", epic.id] });
    expect(updated.data).toMatchObject({
      blocked: [{ task: { id: ui!.id }, pilot: { state: "blocked" } }],
    });
    const revised = await runEpic({ ...context, args: ["show", epic.id] });
    expect(revised.human).not.toContain("Which sign-in route");
    expect(revised.human).toContain("Use the regular sign-in screen.");
  } finally {
    close();
  }
});

test("archived work stays inspectable without becoming the next assignment", async () => {
  const f = openFixture({ ...plan, subtasks: [{ key: "step", parent: "@docs", title: "Test", description: "Check it." }] });
  try {
    const writer = new MutationService(f.db, f.cwd);
    const { version, fingerprint } = writer.previewEpicArchive(f.id);
    writer.archiveEpic(f.id, version, fingerprint, [], "archive");
    const context = { cwd: f.cwd, mode: "json" as const };
    for (const command of [runTask, runSubtask]) {
      const open = await command({ ...context, args: ["list"] });
      expect(open.meta?.truncation).toMatchObject({ returned: 0 });
      const all = await command({ ...context, args: ["list", "--all"] });
      expect(all.human).toContain("archived (todo)");
    }
    for (const args of [["ready"], ["ready", "--epic", f.id]]) {
      expect((await runTask({ ...context, args })).data).toMatchObject({ candidates: [], summary: { totalOpenTasks: 0 } });
    }
    const session = await runSession({ ...context, args: [] });
    expect(session.data).toMatchObject({ next: null, suggestions: [] });
    expect((await runSession({ ...context, args: ["--epic", f.id] })).data).toMatchObject({ archived: true });
  } finally { f.close(); }
});

test("a read-only pre-pilot database exports legacy work and omits it from scheduling without a migration", () => {
  const cwd = workspace();
  const storage = openTrekoonDatabase(cwd);
  const mutations = new MutationService(storage.db, cwd);
  const epic = mutations.createEpic({ title: "Legacy", description: "Existing plan" });
  const task = mutations.createTask({ epicId: epic.id, title: "Existing task", description: "Ship it" });
  rollbackDatabase(storage.db, 13);
  storage.close();

  const db = new Database(storage.paths.databaseFile, { readonly: true });
  try {
    const domain = new TrackerDomain(db);
    expect(buildEpicExportBundle(domain, epic.id).pilot).toBeUndefined();
    const ready = buildTaskReadiness(domain, undefined);
    expect(ready.candidates).toEqual([]);
    expect(buildTaskReadiness(domain, epic.id).candidates.map(c => c.task.id)).toEqual([task.id]);
    expect(ready.inFlight).toBeUndefined();
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'pilot_epics'").get()).toBeNull();
  } finally {
    db.close();
  }
});

test("mixed projects offer runnable inspection or role-scoped commands in human, JSON and TOON output", () => {
  const fixture = openFixture({ ...plan, subtasks: [{ parent: "@api", key: "verify", title: "Verify", description: "Inspect the result." }] });
  try {
    const old = new MutationService(fixture.db, fixture.cwd);
    const epic = old.createEpic({ title: "Archive", description: "Earlier work.", status: "in_progress" });
    const task = old.createTask({ epicId: epic.id, title: "Legacy task", description: "Earlier work.", owner: "Ada" });
    const subtask = old.createSubtask({ taskId: task.id, title: "Legacy subtask", description: "Earlier work." });
    const worker = fixture.worker("api", "Mira");
    const missing = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/index.ts"), "--json", "pilot", "resume", fixture.id],
      { cwd: fixture.cwd, env: { ...process.env, TREKOON_ROLE_FILE: "" } });
    expect(JSON.parse(missing.stderr.toString())).toMatchObject({
      error: { code: "permission_denied", message: expect.stringContaining("TREKOON_ROLE_FILE") },
      data: { next: `trekoon --toon pilot resume ${fixture.id} --view guided` },
    });
    const reviewedTask = worker.taskId!;
    const reviewedSubtask = new TrackerDomain(fixture.db).listSubtasks(reviewedTask)[0]!.id;
    const cli = (args: string[], flag: string, role = "") => {
      const run = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/index.ts"), ...(flag ? [flag] : []), ...args],
        { cwd: fixture.cwd, env: { ...process.env, TREKOON_ROLE_FILE: role } });
      expect(run.exitCode).toBe(0);
      return run.stdout.toString();
    };
    for (const flag of ["", "--json", "--toon"]) {
      for (const args of [["session"], ["session", "--epic", epic.id], ["session", "--item", epic.id],
        ["session", "--item", task.id], ["session", "--item", subtask.id], ["task", "brief", task.id]]) {
        const output = cli(args, flag);
        expect(output).not.toMatch(/task (claim|update|done)|epic update/);
        expect(output).toMatch(/epic (waves|show)/);
      }
      for (const args of [["session"], ["session", "--epic", fixture.id], ["session", "--item", reviewedTask],
        ["session", "--item", reviewedSubtask], ["task", "brief", reviewedTask]]) {
        expect(cli(args, flag, join(fixture.cwd, "Mira.role"))).toContain(`pilot resume ${fixture.id}`);
      }
      expect(cli(["epic", "show", fixture.id], flag)).toContain(`epic waves ${fixture.id}`);
      expect(cli(["epic", "show", fixture.id], flag, join(fixture.cwd, "lead"))).toContain(`pilot resume ${fixture.id}`);
      const ready = cli(["task", "ready"], flag);
      expect(ready).toContain("Document when renewal runs");
      expect(ready).not.toContain("Legacy task");
    }
    const next = JSON.parse(cli(["task", "brief", reviewedTask], "--json", join(fixture.cwd, "lead"))).data.nextCommand;
    expect(next).toBe(`trekoon --toon pilot resume ${fixture.id} --task ${reviewedTask}`);
    expect(JSON.parse(cli(next.split(" ").slice(2), "--json", join(fixture.cwd, "lead"))).data.taskId).toBe(reviewedTask);
    expect(new TrackerDomain(fixture.db).countEpics()).toBe(2);
  } finally {
    fixture.close();
  }
}, 30_000);

test("exports and CLI views hide private review links and keep stable links", async () => {
  const f = openFixture();
  try {
    const worker = f.worker("api");
    f.call(worker, "claim");
    const result = f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: "run-v1",
      summary: "Checked", evidence: { contract: "Both responses" } } });
    f.call(f.lead, "return", { task: "api", ref: String(result.submission), criterion: "contract",
      text: "See https://example.test/guide and https://example.test/log?token=private-value" });
    const markdown = renderMarkdown(buildEpicExportBundle(new TrackerDomain(f.db), f.id));
    expect(markdown).toContain("https://example.test/guide");
    expect(markdown).not.toContain("private-value");
    const epic = await runEpic({ cwd: f.cwd, mode: "human", args: ["show", f.id] });
    expect(epic.human).toContain("https://example.test/guide");
    expect(epic.human).not.toContain("private-value");
    for (const args of [["--toon", "pilot", "resume", f.id], ["--json", "task", "brief", worker.taskId!]]) {
      const run = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/index.ts"), ...args],
        { cwd: f.cwd, env: { ...process.env, TREKOON_ROLE_FILE: join(f.cwd, "api.role") } });
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toContain("https://example.test/guide");
      expect(run.stdout.toString()).not.toContain("private-value");
    }
  } finally { f.close(); }
});
