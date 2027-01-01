import { expect, test } from "bun:test";

// @ts-expect-error Board components are plain JavaScript.
import { renderOverview } from "../../src/board/assets/components/Overview.js";
// @ts-expect-error Board components are plain JavaScript.
import { renderPilotTask } from "../../src/board/assets/components/PilotReview.js";
// @ts-expect-error Browser snapshot handling is a plain JavaScript module.
import { applySnapshotDelta, normalizeSnapshot } from "../../src/board/assets/state/utils.js";
import { readConversationActivity } from "../../src/board/conversation-activity";
import { createBoardEventBus } from "../../src/board/event-bus";
import { createBoardApiHandler } from "../../src/board/routes";
import { type BoardSnapshot, buildBoardSnapshot, buildBoardSnapshotDelta } from "../../src/board/snapshot";
import { buildEpicExportBundle } from "../../src/export/build-epic-export-bundle";
import { renderMarkdown } from "../../src/export/render-markdown";
import { runSession } from "../../src/commands/session";
import { runTask } from "../../src/commands/task";
import { runEpic } from "../../src/commands/epic";
import { createIdea, linkIdeasToEpic } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { readRole } from "../../src/pilot/role";
import { loadPilot } from "../../src/pilot/workflow";
import { openTrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { openFixture } from "../pilot/fixture";
import { openWorksheetFixture } from "./worksheet-fixture";

function board(f: ReturnType<typeof openFixture>, taskId: string) {
  const eventBus = createBoardEventBus();
  const changes: unknown[] = [];
  eventBus.subscribe(event => changes.push(event.snapshotDelta));
  const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture", eventBus });
  const patch = (status: string, version: number | null, key = status, authorized = true) =>
    handle(new Request(`http://board.test/api/tasks/${taskId}/status`, {
      method: "PATCH", headers: { "content-type": "application/json", authorization: authorized ? "Bearer fixture" : "",
        ...(version !== null && { "if-match": String(version) }), "x-trekoon-idempotency-key": key },
      body: JSON.stringify({ status }),
    }));
  const detail = async () => (await (await handle(new Request(`http://board.test/api/epics/${f.id}/tasks/${taskId}/reviews`,
    { headers: { authorization: "Bearer fixture" } }))).json()).data;
  return { patch, detail, changes };
}

test("assignment and resume respect manual acceptance and archive membership", async () => {
  const f = openFixture();
  try {
    const id = f.graph.pilot!.tasks.docs!.id;
    const { patch } = board(f, id);
    const revision = () => loadPilot(f.db, f.id)!.state.tasks[id]!.revision;
    expect((await patch("accepted", revision())).status).toBe(200);
    const task = (...args: string[]) => runTask({ cwd: f.cwd, mode: "json", args });
    expect(buildBoardSnapshot(new TrackerDomain(f.db)).epics[0]!.progress.tasks[id]!.isReady).toBe(false);
    const accepted = { id, status: "done", manualStatus: "accepted", workflowState: "ready" };
    expect((await task("list", "--status", "done")).data).toMatchObject({ tasks: [accepted] });
    expect((await task("show", id)).data).toMatchObject({ task: accepted });
    expect((await task("brief", id)).data).toMatchObject({ state: "ready", manualStatus: "accepted" });
    expect((await task("ready")).data).toMatchObject({ candidates: [{ task: { id: f.graph.pilot!.tasks.api!.id } }] });
    expect(f.call(f.lead, "resume").readyKeys).toEqual(["api"]);
    expect(f.call(f.lead, "brief", { task: id })).toMatchObject({
      manualStatus: "accepted", state: "ready", guidance: { action: "wait" },
    });
    expect(() => f.worker("docs")).toThrow("accepted");
    expect(() => f.call(f.lead, "self", { task: id })).toThrow("accepted");
    for (const args of [["show", f.id, "--all"], ["show", f.id, "--view", "tree"], ["waves", f.id]]) {
      const result = await runEpic({ cwd: f.cwd, mode: "json", args });
      expect(result.human).toContain("accepted on board, ready in workflow");
    }
    const waves = await runEpic({ cwd: f.cwd, mode: "json", args: ["waves", f.id, "--summary"] });
    expect(waves.data).toMatchObject({ summary: { readyCount: 1, doneCount: 1 } });
    const bundle = buildEpicExportBundle(new TrackerDomain(f.db), f.id);
    expect(bundle.summary.taskStatuses.done).toBe(1);
    expect(renderMarkdown(bundle)).toContain("accepted on board, ready in workflow");
    expect((await patch("blocked", revision())).status).toBe(200);
    expect((await task("ready")).data).toMatchObject({ blocked: expect.arrayContaining([
      expect.objectContaining({ task: expect.objectContaining({ id, status: "blocked" }) }),
    ]) });
    expect((await patch("in_progress", revision())).status).toBe(200);
    const next = { id, status: "in_progress", manualStatus: "in_progress", workflowState: "ready" };
    expect((await runSession({ cwd: f.cwd, mode: "json", args: [] })).data).toMatchObject({ next });
    expect((await task("ready", "--limit", "1")).data).toMatchObject({ candidates: [{ task: next }] });
    expect((await patch("ready", revision())).status).toBe(200);
    const worker = f.worker("docs");
    const writer = new MutationService(f.db, f.cwd);
    const { version, fingerprint } = writer.previewEpicArchive(f.id);
    writer.archiveEpic(f.id, version, fingerprint, [], "archive");
    expect(renderMarkdown(buildEpicExportBundle(new TrackerDomain(f.db), f.id))).toContain("archived: true");
    expect(f.call(f.lead, "resume")).toMatchObject({ archived: true, readyKeys: [], guidance: { action: "wait" } });
    expect(f.call(worker, "resume")).toMatchObject({ archived: true, guidance: { action: "wait" } });
    expect(() => f.call(worker, "claim")).toThrow("archived");
    expect(() => f.worker("api")).toThrow("archived");
    expect(() => f.call(f.lead, "self", { task: "api" })).toThrow("archived");
  } finally { f.close(); }
});

test("archived submissions remain reviewable and lead transfer preserves manual acceptance", async () => {
  const f = openFixture();
  try {
    const task = "docs";
    const id = f.graph.pilot!.tasks.docs!.id;
    f.call(f.lead, "self", { task });
    f.call(f.lead, "claim", { task });
    const input = { criteriaRevision: 1, artifact: "guide-v1", summary: "Checked", evidence: { guide: "Both paths" } };
    const { submission } = f.call(f.lead, "submit", { task, input });
    const { patch } = board(f, id);
    expect((await patch("accepted", loadPilot(f.db, f.id)!.state.tasks[id]!.revision)).status).toBe(200);
    const writer = new MutationService(f.db, f.cwd);
    const { version, fingerprint } = writer.previewEpicArchive(f.id);
    writer.archiveEpic(f.id, version, fingerprint, [], "archive");
    expect(f.call(f.lead, "brief", { task })).toMatchObject({
      archived: true, manualStatus: "accepted", state: "review", next: "verify", template: { submissionId: submission },
    });
    const roleOut = f.cwd + "/successor";
    f.call(f.lead, "transfer", { name: "successor", roleOut });
    const successor = readRole(roleOut)!;
    expect(f.call(successor, "brief", { task })).toMatchObject({ archived: true, manualStatus: "accepted" });
    expect(() => f.call(successor, "accept", { task, ref: String(submission) })).toThrow("stale");
    expect(buildBoardSnapshot(new TrackerDomain(f.db)).epics[0]!.progress.completed).toBe(1);
  } finally { f.close(); }
});

test("ordinary manual completion skips intermediate states, emits one canonical update and reopens", async () => {
  const f = openFixture();
  try {
    const mutations = new MutationService(f.db, f.cwd);
    const domain = new TrackerDomain(f.db);
    const epic = mutations.createEpic({ title: "Ordinary", description: "Reading log" });
    const task = mutations.createTask({ epicId: epic.id, title: "Log", description: "Save progress", owner: "Jo" });
    const { patch, changes } = board(f, task.id);
    expect((await patch("done", task.version, "auth", false)).status).toBe(401);
    expect((await patch("done", null)).status).toBe(428);
    expect((await patch("done", task.version, "")).status).toBe(400);
    expect((await patch("accepted", task.version)).status).toBe(400);
    expect(changes).toHaveLength(0);
    expect((await patch("done", task.version)).status).toBe(200);
    expect((await patch("done", task.version)).status).toBe(200);
    expect((await patch("todo", task.version, "done")).status).toBe(400);
    expect((await patch("todo", task.version)).status).toBe(409);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ epics: [{ progress: { completed: 1, total: 1 } }], tasks: [{ status: "done" }] });
    const rows = f.db.query<{ payload: string }, [string]>("SELECT payload FROM events WHERE entity_id=? AND operation='task.updated'").all(task.id);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.payload).fields).toEqual({ epic_id: epic.id, title: "Log", description: "Save progress", status: "done", owner: "Jo" });
    expect((await patch("in_progress", task.version + 1)).status).toBe(200);
    expect(buildBoardSnapshot(domain).epics.find(e => e.id === epic.id)?.progress.completed).toBe(0);
    expect(readConversationActivity(f.db, epic.id)).toMatchObject([
      { manual: true, actor: "board user", previousStatus: "todo", status: "done" },
      { manual: true, actor: "board user", previousStatus: "done", status: "in_progress" },
    ]);
  } finally { f.close(); }
});

test("S18 goes from 18 to 19 accepted and back without scoring six answers or bypassing lead checks", async () => {
  const tasks = Array.from({ length: 19 }, (_, i) => ({ key: "S" + (i + 1), title: "Sheet " + (i + 1), description: "Check answers." }));
  const criteria = Array.from({ length: 7 }, (_, i) => ({ id: "q" + i, outcome: "Answer " + i, proof: "Check the calculation." }));
  const f = openFixture({ title: "Workbook", description: "Check all sheets.", tasks,
    pilot: { outcome: "Correct answers.", criteria: criteria.slice(0, 1),
      tasks: Object.fromEntries(tasks.map(({ key }) => [key, { criteria }])) } });
  const second = openTrekoonDatabase(f.cwd);
  try {
    const evidence = Object.fromEntries(criteria.map(c => [c.id, "note: Compared to the solution."]));
    const checks = Object.fromEntries(criteria.map(c => [c.id, { pass: "The answer matches." }]));
    const input = { criteriaRevision: 1, summary: "Calculated answers.", artifact: "Worksheet v1", evidence };
    for (const { key } of tasks) {
      f.call(f.lead, "self", { task: key });
      f.call(f.lead, "claim", { task: key });
      const ref = String(f.call(f.lead, "submit", { task: key, input }).submission);
      if (key === "S18") f.call(f.lead, "return", { task: key, ref, criterion: "q0", text: "Recheck the first answer." });
      else f.call(f.lead, "verify", { task: key, ref, input: { submissionId: ref, checks } });
    }
    const id = f.graph.pilot!.tasks.S18!.id;
    const { patch, changes, detail } = board(f, id);
    const pilot = () => loadPilot(f.db, f.id)!;
    const work = () => pilot().state.tasks[id]!;
    const original = work();
    const before = await detail();
    const compare = async (state: string, completed: number) => {
      const current = await detail();
      expect(current.state).toBe(state);
      expect(current.rounds).toEqual(before.rounds);
      expect(current.rounds[0].verdict.criterion).toBe("q0");
      expect(current.rounds[0].verdict.checks).toBeUndefined();
      expect(current.criteria.slice(1)).toHaveLength(6);
      const snapshot: BoardSnapshot = buildBoardSnapshot(new TrackerDomain(second.db));
      const epic = snapshot.epics[0]!;
      expect(epic.progress.tasks[id]?.state).toBe(state);
      expect(epic.pilot?.tasks.find(t => t.id === id)?.state).toBe(state);
      expect(epic.progress).toMatchObject({ completed, total: 19 });
      expect(epic.counts.done).toBe(completed);
      expect(snapshot.counts.tasks.done).toBe(completed);
      if (completed === 19) {
        const view = renderOverview(epic, snapshot, { messages: [] });
        expect(view).toContain("Checks pending");
        expect(view).not.toContain("Awaiting lead closure");
        expect(view).toContain("Sheet 18");
        expect(view).toContain("Accepted on board · Returned in workflow");
        const task = epic.pilot!.tasks.find(t => t.id === id)!;
        expect(renderPilotTask(task, f.id, null, original.revision)).toContain("data-pilot-revision-alert");
      }
      expect(work()).toMatchObject({ state: "returned", submissions: original.submissions, verdicts: original.verdicts,
        review: null, availableAt: null });
      expect(work().delivery).toBeUndefined();
      expect(pilot().state.closure).toBeUndefined();
      expect(pilot().state.featureProof).toBeNull();
    };
    await compare("returned", 18);
    expect((await patch("accepted", original.revision)).status).toBe(200);
    expect((await board({ ...f, db: second.db }, id).patch("accepted", original.revision)).status).toBe(200);
    expect(changes).toHaveLength(1);
    const stale = await patch("reopened", original.revision);
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.details).toMatchObject({ currentVersion: original.revision + 1,
      snapshotDelta: { epics: [{ progress: { completed: 19 } }] } });
    await compare("accepted", 19);
    const shown = await runEpic({ cwd: f.cwd, mode: "json", args: ["show", f.id] });
    expect(shown.human).toContain("Sheet 18 (accepted on board, returned in workflow)");
    expect(shown.data).toMatchObject({ tasks: expect.arrayContaining([
      expect.objectContaining({ id, state: "returned", manualStatus: "accepted" }),
    ]) });
    expect(() => f.call(f.lead, "close", { input: {} })).toThrow(/accept every promised result/);
    expect(() => f.call(f.lead, "deliver", { task: "S18", ref: original.submissions[0]!.id })).toThrow(/accepted submission/);
    expect((await patch("reopened", work().revision)).status).toBe(200);
    expect((await patch("accepted", original.revision)).status).toBe(200);
    await compare("reopened", 18);
    const latest = normalizeSnapshot(buildBoardSnapshot(new TrackerDomain(second.db)));
    const delayed = normalizeSnapshot(applySnapshotDelta(latest, changes[0]));
    expect(delayed.epics[0].counts.done).toBe(18);
    expect(delayed.epics[0].progress.completed).toBe(18);
    expect(readConversationActivity(f.db, f.id).filter(e => e.manual)).toMatchObject([
      { taskId: id, actor: "board user", previousStatus: "returned", status: "accepted", progress: { before: 18, after: 19, total: 19 } },
      { taskId: id, actor: "board user", previousStatus: "accepted", status: "reopened", progress: { before: 19, after: 18, total: 19 } },
    ]);
    const prior = work().revision;
    const ref = String(f.call(f.lead, "submit", { task: "S18", input }).submission);
    expect((await patch("accepted", prior, "stale")).status).toBe(409);
    expect((await detail()).state).toBe("review");
    expect(() => f.call(f.lead, "verify", { task: "S18", ref })).toThrow(/checks.json/);
    f.call(f.lead, "verify", { task: "S18", ref, input: { submissionId: ref, checks } });
    expect((await detail()).state).toBe("accepted");
    expect(work().manualStatus).toBeUndefined();
    expect(work().verdicts).toHaveLength(2);
  } finally { second.close(); f.close(); }
});

test("an epic-only submission update replaces manual progress and advances the next status choice", async () => {
  const f = openFixture();
  try {
    const worker = f.worker("docs");
    f.call(worker, "claim");
    const domain = new TrackerDomain(f.db);
    const id = f.graph.pilot!.tasks.docs!.id;
    const { patch } = board(f, id);
    const revision = () => loadPilot(f.db, f.id)!.state.tasks[id]!.revision;
    expect((await patch("accepted", revision())).status).toBe(200);
    const before = normalizeSnapshot(buildBoardSnapshot(domain));
    f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: "guide-v1",
      summary: "Checked the guide", evidence: { guide: "note: Compared both outcomes" } } });
    const delta = buildBoardSnapshotDelta(domain, { epicIds: [f.id] });
    const live = normalizeSnapshot(applySnapshotDelta(before, delta));
    const task = live.tasks.find((t: { id: string }) => t.id === id);
    expect(live.epics[0].counts.done).toBe(0);
    expect(task).toMatchObject({ status: "in_progress", revision: revision() });
    expect((await patch("returned", task.revision)).status).toBe(200);
  } finally { f.close(); }
});

test("reopening a lead-accepted result invalidates closure and rechecks dependent results", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const id = f.ids.export;
    const { patch } = board(f, id);
    const work = loadPilot(f.db, f.id)!.state.tasks[id]!;
    expect((await patch("reopened", work.revision)).status).toBe(200);
    const after = loadPilot(f.db, f.id)!;
    expect(after.row.status).toBe("in_progress");
    expect(after.state.featureProof).toBeNull();
    expect(after.state.closure).toBeUndefined();
    expect(after.state.tasks[id]?.verdicts).toEqual(work.verdicts);
    expect(after.state.tasks[f.ids.preview]?.rechecks?.[id]).toBeTruthy();
    expect(() => f.call(f.lead, "close", { input: {} })).toThrow(/accept every promised result/);
  } finally { f.close(); }
});

test("archive previews assess shared tasks independently as manual acceptance changes", async () => {
  const f = openFixture();
  try {
    const service = new MutationService(f.db, f.cwd);
    const { api, ui, docs } = f.graph.pilot!.tasks;
    const a = createIdea(f.db, f.cwd, { title: "API only" });
    const b = createIdea(f.db, f.cwd, { title: "Full feature" });
    writeTransaction(f.db, () => linkIdeasToEpic(f.db, f.cwd, f.id, [
      { ideaId: a.id, revision: 1, taskIds: [api!.id] },
      { ideaId: b.id, revision: 1, taskIds: [api!.id, ui!.id] },
    ]));
    const preview = () => service.assessEpicArchive(f.id);
    const set = async (id: string, status: string) => {
      const current = preview().tasks.find(task => task.id === id)!;
      expect((await board(f, id).patch(status, current.revision, id + status)).status).toBe(200);
    };
    await set(api!.id, "accepted");
    const partial = { finishedIdeas: [{ id: a.id }], unfinishedIdeas: [{ id: b.id, unfinishedTaskIds: [ui!.id] }],
      unlinkedTasks: [{ id: docs!.id }] };
    expect(preview()).toMatchObject(partial);
    await set(ui!.id, "accepted");
    expect(preview()).toMatchObject({ finishedIdeas: [{ id: b.id }, { id: a.id }], unfinishedIdeas: [], unlinkedTasks: [{ id: docs!.id }] });
    await set(ui!.id, "ready");
    const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
    expect(snapshot.epics[0]!.progress.tasks[ui!.id]?.isReady).toBe(false);
    await set(ui!.id, "reopened");
    expect(preview()).toMatchObject(partial);
  } finally { f.close(); }
});
