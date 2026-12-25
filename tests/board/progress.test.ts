import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

// @ts-expect-error The browser normalizer is a plain JavaScript module.
import { applySnapshotDelta, normalizeSnapshot } from "../../src/board/assets/state/utils.js";
// @ts-expect-error The browser store is a plain JavaScript module.
import { createStore } from "../../src/board/assets/state/store.js";
import { buildBoardSnapshot, buildBoardSnapshotDelta } from "../../src/board/snapshot";
import { runTask } from "../../src/commands/task";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { steerPilot } from "../../src/pilot/messages";
import { readRole } from "../../src/pilot/role";
import type { EpicProgress } from "../../src/board/progress";
import { withPilotWrite } from "../../src/storage/pilot-guards";
import { approval, openFixture } from "../pilot/fixture";
import { openWorksheetFixture } from "./worksheet-fixture";

async function compareCli(cwd: string, epicId: string, progress: EpicProgress): Promise<void> {
  const cli = await runTask({ cwd, mode: "json", args: ["ready", "--epic", epicId] });
  expect(cli.ok).toBe(true);
  const result = cli.data as {
    candidates: { task: { id: string } }[];
    blocked: { task: { id: string }; blockerSummary: { blockedBy: { id: string }[] } }[];
  };
  expect(new Set(result.candidates.map(entry => entry.task.id))).toEqual(
    new Set(Object.keys(progress.tasks).filter(id => progress.tasks[id]!.isReady)),
  );
  for (const entry of result.blocked) {
    expect(progress.tasks[entry.task.id]?.unfinishedPrerequisiteIds).toEqual(entry.blockerSummary.blockedBy.map(node => node.id));
  }
}

test("ordinary progress matches CLI readiness, preserves siblings in deltas and follows a cross-epic prerequisite", async () => {
  const f = openFixture();
  try {
    const domain = new TrackerDomain(f.db);
    const mutations = new MutationService(f.db, f.cwd);
    const epic = mutations.createEpic({ title: "Repair", description: "Restore the delivery queue." });
    const planned = mutations.createEpic({ title: "Future work", description: "Named owner, no execution." });
    const empty = mutations.createEpic({ title: "Outline", description: "No planned tasks." });
    const archive = mutations.createEpic({ title: "Archive", description: "Already released.", status: "done" });
    const plan = mutations.createTask({ title: "Schedule it", description: "Finish the queue repair.", epicId: planned.id, owner: "Taylor" });
    const upstream = mutations.createTask({ epicId: epic.id, title: "Producer", description: "Finish the queue repair." });
    const downstream = mutations.createTask({ epicId: epic.id, title: "Consumer", description: "Finish the queue repair." });
    const held = mutations.createTask({ epicId: epic.id, title: "Manual decision", description: "Finish the queue repair.", status: "blocked" });
    mutations.addDependency(downstream.id, upstream.id);
    mutations.addDependency(plan.id, upstream.id);
    const active = mutations.createTask({ epicId: epic.id, title: "Inspect the queue", description: "Finish the queue repair." });
    mutations.updateTask(active.id, { status: "in_progress", owner: "Dana" });
    mutations.updateEpic(archive.id, { description: "A newly corrected archive." });

    const first = buildBoardSnapshot(domain);
    const read = (id: string) => first.epics.find(row => row.id === id)!.progress;
    expect(read(epic.id)).toMatchObject({ phase: "current", completed: 0, total: 4, unit: "done" });
    expect(read(epic.id).tasks[active.id]).toMatchObject({ state: "in_progress", isReady: true, owner: "Dana", ownerSource: "task" });
    expect(read(epic.id).tasks[held.id]).toMatchObject({ state: "blocked", isReady: false, unfinishedPrerequisiteIds: [], holds: ["Manually marked blocked."] });
    expect(read(epic.id).tasks[downstream.id]).toMatchObject({ state: "blocked", unfinishedPrerequisiteIds: [upstream.id], holds: [] });
    expect(read(planned.id).phase).toBe("planned");
    expect(read(empty.id)).toEqual({ phase: "planned", completed: 0, total: 0, unit: "done", tasks: {} });
    expect(read(archive.id).phase).toBe("completed");
    await compareCli(f.cwd, epic.id, read(epic.id));
    await compareCli(f.cwd, planned.id, read(planned.id));

    mutations.updateTask(upstream.id, { status: "in_progress" });
    mutations.updateTask(upstream.id, { status: "done" });
    const delta = buildBoardSnapshotDelta(domain, { taskIds: [upstream.id] });
    const visit = createStore(first);
    visit.syncState({ screen: "tasks", selectedEpicId: planned.id });
    visit.applySnapshotDelta(delta);
    expect(visit.store.changedTaskIds).toEqual(new Set([plan.id]));
    const merged = normalizeSnapshot(applySnapshotDelta(normalizeSnapshot(first), delta));
    const fresh = buildBoardSnapshot(domain);
    for (const id of [epic.id, planned.id]) {
      expect(merged.epics.find((entry: { id: string }) => entry.id === id).progress).toEqual(fresh.epics.find(row => row.id === id)!.progress);
    }
    const released = fresh.epics.find(row => row.id === planned.id)!.progress;
    expect(released.tasks[plan.id]).toMatchObject({ state: "ready", completedPrerequisiteIds: [upstream.id], unfinishedPrerequisiteIds: [] });
    await compareCli(f.cwd, planned.id, released);
    mutations.updateTask(downstream.id, { status: "in_progress" });
    mutations.updateTask(downstream.id, { status: "done" });
    const done = buildBoardSnapshot(domain).epics.find(row => row.id === epic.id)!.progress;
    expect(done.completed).toBe(2);
    expect(done.tasks[downstream.id]).toMatchObject({ state: "done", isReady: false, completedPrerequisiteIds: [upstream.id], unfinishedPrerequisiteIds: [] });
    await compareCli(f.cwd, epic.id, done);

    const paused = mutations.createTask({ epicId: empty.id, title: "Needs approval", description: "Wait for approval.", status: "blocked" });
    expect(buildBoardSnapshot(domain).epics.find(row => row.id === empty.id)!.progress.phase).toBe("planned");
    mutations.updateTask(paused.id, { status: "in_progress" });
    mutations.updateTask(paused.id, { status: "blocked" });
    expect(buildBoardSnapshot(domain).epics.find(row => row.id === empty.id)!.progress.phase).toBe("current");

    const child = mutations.createSubtask({ taskId: plan.id, title: "First inspection", description: "Finish the queue repair." });
    mutations.updateSubtask(child.id, { status: "in_progress" });
    expect(buildBoardSnapshot(domain).epics.find(row => row.id === planned.id)!.progress.phase).toBe("current");
  } finally {
    f.close();
  }
});

test("pilot progress follows assignment, claim, review, acceptance, and delivery", async () => {
  const f = openFixture();
  try {
    const domain = new TrackerDomain(f.db);
    const snapshot = () => buildBoardSnapshot(domain).epics.find(row => row.id === f.id)!;
    const read = () => snapshot().progress;
    const [api, ui] = snapshot().pilot!.tasks;
    expect(read()).toMatchObject({ phase: "planned", total: 3, completed: 0, unit: "accepted" });
    expect(read().tasks[api!.id]).toMatchObject({ state: "ready", isReady: true, owner: null, ownerSource: null });
    expect(read().tasks[ui!.id]).toMatchObject({ state: "blocked", unfinishedPrerequisiteIds: [api!.id], holds: ["Which sign-in route handles a denial?"] });
    await compareCli(f.cwd, f.id, read());

    const worker = f.worker("api", "Morgan");
    expect(read().phase).toBe("planned");
    expect(read().tasks[api!.id]).toMatchObject({ state: "assigned", isReady: false, owner: "Morgan", ownerSource: "pilot-assignment" });
    f.call(worker, "claim");
    expect(read().tasks[api!.id]?.state).toBe("in_progress");
    const { submission } = f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Contract v1", summary: "Publish both responses", evidence: { contract: "test output" },
    } });
    expect(read()).toMatchObject({ phase: "current", completed: 0 });
    expect(read().tasks[api!.id]).toMatchObject({ state: "review", isReady: false });
    await compareCli(f.cwd, f.id, read());

    const reviewer = join(f.cwd, "reviewer.role");
    f.call(f.lead, "reviewer", { task: "api", name: "Rae", roleOut: reviewer });
    const visit = createStore(buildBoardSnapshot(domain));
    const before = read().tasks[api!.id]!.activityVersion;
    f.call(readRole(reviewer), "review", { ref: String(submission), decision: "approve", text: "Both responses match." });
    expect(read().tasks[api!.id]!.activityVersion).toBeGreaterThan(before);
    visit.replaceSnapshot(buildBoardSnapshot(domain));
    expect(visit.store.changedTaskIds).toEqual(new Set([api!.id]));
    visit.syncState({ screen: "epics" });
    f.call(f.lead, "accept", approval("api", submission));
    visit.replaceSnapshot(buildBoardSnapshot(domain));
    expect(visit.syncState({ screen: "tasks" }).changedTaskIds).toEqual(new Set([api!.id]));
    f.call(f.lead, "resolve", { ref: "0", text: "Use the usual route." });
    expect(read().completed).toBe(1);
    expect(read().tasks[api!.id]?.state).toBe("accepted");
    // Accepted results must still be delivered before a consumer can use them.
    expect(read().tasks[ui!.id]).toMatchObject({ state: "blocked", unfinishedPrerequisiteIds: [api!.id], completedPrerequisiteIds: [], holds: [] });
    const target = join(f.cwd, "contract-v1.json");
    writeFileSync(target, "{}");
    f.call(f.lead, "deliver", { task: "api", ref: String(submission), target });
    expect(read().tasks[ui!.id]).toMatchObject({ state: "ready", unfinishedPrerequisiteIds: [], completedPrerequisiteIds: [api!.id] });
    await compareCli(f.cwd, f.id, read());
  } finally {
    f.close();
  }
});

test("manual and unlinked pauses preserve their instructions without blaming an unmet prerequisite", () => {
  const f = openWorksheetFixture();
  try {
    const domain = new TrackerDomain(f.db);
    const { preview, export: source } = f.ids;
    const read = () => buildBoardSnapshot(domain).epics.find(e => e.id === f.id)!.progress.tasks[preview]!;
    f.advanceTo("six");
    const { revision } = f.call(f.lead, "brief", { task: "preview" });
    const instruction = "Wait for the teacher to confirm.";
    steerPilot(f.db, f.id, preview, Number(revision), instruction, "hold", f.cwd);
    expect(read()).toMatchObject({ state: "paused", reason: instruction, recheckIds: [] });
    f.advanceTo("reopened");
    expect(read()).toMatchObject({ state: "paused", reason: instruction, recheckIds: [source] });
    f.call(f.lead, "continue", { task: "preview", text: "Teacher confirmed." });
    expect(read()).toMatchObject({ state: "paused", reason: null, recheckIds: [source], unfinishedPrerequisiteIds: [source] });

    // A legacy instruction without a matching ID cannot identify the cause, even with just one unfinished task.
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=json_set(workflow, ?, json(?)) WHERE epic_id=?")
      .run(`$.tasks."${preview}".rechecks`, JSON.stringify({ unknown: instruction }), f.id));
    expect(read()).toMatchObject({ state: "paused", reason: instruction, recheckIds: [], unfinishedPrerequisiteIds: [source] });
  } finally { f.close(); }
});

test("a paused task keeps plan questions and manual instructions alongside linked rechecks", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("six");
    const { preview, export: source } = f.ids;
    const { revision } = f.call(f.lead, "brief", { task: "preview" });
    const instruction = "Wait for the teacher.";
    steerPilot(f.db, f.id, preview, Number(revision), instruction, "hold", f.cwd);
    f.advanceTo("reopened");
    const questions = [{ text: "Which grade?", tasks: [] }, { text: "Which printer?", tasks: ["preview"] }];
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET plan=json_set(plan, '$.questions', json(?)) WHERE epic_id=?")
      .run(JSON.stringify(questions), f.id));
    const domain = new TrackerDomain(f.db);
    const progress = buildBoardSnapshot(domain).epics.find(e => e.id === f.id)!.progress.tasks[preview]!;
    expect(progress).toMatchObject({ state: "paused", reason: instruction, recheckIds: [source] });
    expect(progress.holds).toEqual([instruction, "Which grade?", "Which printer?"]);
    const cli = domain.readPilotOverview(f.id)!.tasks.find(t => t.id === preview)!;
    expect(cli.holds).toEqual(["Which grade?", "Which printer?", instruction, expect.stringContaining("was reopened")]);
    expect(cli).not.toHaveProperty("recheckIds");
  } finally { f.close(); }
});

test("snapshot and delta redact private URLs from pilot feedback and never include file digests", () => {
  const f = openFixture();
  try {
    const worker = f.worker("api");
    f.call(worker, "claim");
    writeFileSync(join(f.cwd, "proof.log"), "private file contents");
    const result = f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: "proof.log",
      summary: "Checked", evidence: { contract: "proof.log" } } });
    f.call(f.lead, "return", { task: "api", ref: String(result.submission), criterion: "contract",
      text: "Repeat https://example.test/trace?token=private-value" });
    const domain = new TrackerDomain(f.db);
    for (const snapshot of [buildBoardSnapshot(domain), buildBoardSnapshotDelta(domain, { epicIds: [f.id] })]) {
      const json = JSON.stringify(snapshot);
      expect(json).toContain("[private URL]");
      expect(json).not.toMatch(/private-value|sha256|private file contents/);
      expect(json).not.toContain(worker.secret);
    }
  } finally { f.close(); }
});
