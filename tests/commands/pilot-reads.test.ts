import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { runSession } from "../../src/commands/session";
import { runTask } from "../../src/commands/task";
import { buildTaskReadiness } from "../../src/commands/task-readiness";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { buildEpicExportBundle } from "../../src/export/build-epic-export-bundle";
import { emptyWork, newWorkflow } from "../../src/pilot/state";
import type { PilotPlan } from "../../src/planning/pilot-plan";
import { openTrekoonDatabase } from "../../src/storage/database";
import { rollbackDatabase } from "../../src/storage/migrations";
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
    expect(brief.data).toMatchObject({ state: "blocked", next: "resolve blockers", intent: pilot.outcome });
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
      expect(session.human).toContain("pilot resume");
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
      candidates: expect.arrayContaining([expect.objectContaining({ task: expect.objectContaining({ id: ui!.id }),
        blockerSummary: expect.objectContaining({ blockedByCount: 0 }) })]),
    });
    const revised = await runEpic({ ...context, args: ["show", epic.id] });
    expect(revised.human).not.toContain("Which sign-in route");
    expect(revised.human).toContain("Use the regular sign-in screen.");
  } finally {
    close();
  }
});

test("a read-only pre-pilot database exports and schedules legacy work without a migration", () => {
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
    expect(ready.candidates.map(c => c.task.id)).toEqual([task.id]);
    expect(ready.inFlight).toBeUndefined();
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'pilot_epics'").get()).toBeNull();
  } finally {
    db.close();
  }
});
