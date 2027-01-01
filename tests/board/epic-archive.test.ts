import { afterEach, expect, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { applySnapshotDelta, normalizeSnapshot } from "../../src/board/assets/state/utils.js";
import { createBoardEventBus } from "../../src/board/event-bus";
import { createBoardApiHandler } from "../../src/board/routes";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { startWalWatcher } from "../../src/board/wal-watcher";
import { createIdea, getIdea, linkIdeasToEpic, readIdeaThread } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openTrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { rollbackDatabase } from "../../src/storage/migrations";
import { openFixture } from "../pilot/fixture";
import { openIdeasFixture } from "./ideas-fixture";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

function fixture(done = false) {
  const f = openIdeasFixture();
  const { db, cwd } = f;
  const peer = openTrekoonDatabase(cwd);
  const eventBus = createBoardEventBus();
  const changes: unknown[] = [];
  eventBus.subscribe(event => changes.push(event.snapshotDelta));
  cleanup.push(f.close, peer.close, eventBus.close);
  const writer = new MutationService(db, cwd);
  const { id } = writer.createEpic({ title: "Filters", description: "Save filters", status: done ? "done" : "in_progress" });
  const task = (title: string, status = "todo") =>
    writer.createTask({ epicId: id, title, description: "Private details", owner: "Sam", status }).id;
  const first = task("Save", "done");
  const second = task("Restore", "in_progress");
  const third = task("Clear");
  const unlinked = task("Read /tmp/SECRET-MARKER");
  const other = createIdea(db, cwd, { title: "Different epic" });
  const [finished, a, b] = writeTransaction(db, () => linkIdeasToEpic(db, cwd, id, [
    { ideaId: f.preview.id, revision: 1, taskIds: [first] },
    { ideaId: f.filters.id, revision: f.filters.revision, taskIds: [first, second] },
    { ideaId: f.keyboard.id, revision: 1, taskIds: [second, third] },
  ]));
  const handle = createBoardApiHandler({ ...f, token: "fixture", eventBus });
  const url = `http://board.test/api/epics/${id}/archive`;
  const headers = { authorization: "Bearer fixture", "content-type": "application/json" };
  const preview = async () => (await (await handle(new Request(url, { headers }))).json()).data;
  const save = ({ version, fingerprint }: { version?: number; fingerprint: string }, releaseIdeaIds: unknown, key = "archive") =>
    handle(new Request(url, {
      method: "PATCH", headers: { ...headers, "x-trekoon-idempotency-key": key, ...(version && { "if-match": String(version) }) },
      body: JSON.stringify({ fingerprint, releaseIdeaIds }),
    }));
  const rows = (...tables: string[]) => tables.map(table => db.query(`SELECT * FROM ${table} ORDER BY rowid`).all());
  return { ...f, id, peer: peer.db, eventBus, changes, writer, second, unlinked, other, finished: finished!, a: a!, b: b!,
    handle, url, previewArchive: preview, save, rows };
}

test("archive none, one or all unfinished ideas, retaining comments, task history and untouched coverage", async () => {
  for (const count of [0, 1, 2]) {
    const f = fixture(count === 2);
    const before = f.rows("tasks", "idea_comments");
    const history = () => f.db.query("SELECT * FROM events WHERE entity_kind='task' ORDER BY rowid").all();
    const events = history();
    const initial = normalizeSnapshot(buildBoardSnapshot(new TrackerDomain(f.db)));
    const preview = await f.previewArchive();
    expect(preview).toMatchObject({ epicId: f.id, version: 1, finishedIdeas: [{ id: f.finished.id }],
      unlinkedTasks: [{ id: f.unlinked }] });
    expect(preview.unfinishedIdeas).toHaveLength(2);
    expect(JSON.stringify(preview)).not.toMatch(/SECRET-MARKER|Private details/);
    const ids = [f.a.id, f.b.id].slice(0, count);
    const response = await f.save(preview, ids);
    expect(response.status).toBe(200);
    const { snapshotDelta } = (await response.json()).data;
    expect(snapshotDelta.epics).toMatchObject([{ id: f.id, archived: true, version: 2, status: count === 2 ? "done" : "in_progress" }]);
    expect(snapshotDelta.ideas).toHaveLength(count + 1);
    expect(applySnapshotDelta(initial, snapshotDelta).epics[0].archived).toBe(true);
    expect(getIdea(f.peer, f.finished.id)).toMatchObject({ status: "archived", epicId: f.id, taskIds: f.finished.taskIds });
    for (const idea of [f.a, f.b]) {
      if (!ids.includes(idea.id)) expect(getIdea(f.peer, idea.id)).toEqual(idea);
      else expect(getIdea(f.peer, idea.id)).toMatchObject({ status: "open", epicId: null, taskIds: [], revision: idea.revision + 1 });
    }
    expect(readIdeaThread(f.peer, f.a.id).comments).toEqual([f.comment]);
    expect(f.rows("tasks", "idea_comments")).toEqual(before);
    expect(history()).toEqual(events);
    expect(buildBoardSnapshot(new TrackerDomain(f.peer)).epics).toEqual(snapshotDelta.epics);
    expect((await f.save(preview, ids)).status).toBe(200);
    expect((await f.save(await f.previewArchive(), [], "repeat")).status).toBe(200);
    expect(f.changes).toEqual([snapshotDelta]);
    expect(f.db.query("SELECT operation FROM events WHERE operation='idea.released'").all()).toHaveLength(count);
    expect(() => rollbackDatabase(f.db, 19)).toThrow("0020_board_epic_archive");
    expect(f.db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  }
});

test("stale, invalid and failed archive attempts leave no changes before a successful retry", async () => {
  const f = fixture();
  for (const method of ["GET", "PATCH"]) expect((await f.handle(new Request(f.url, { method }))).status).toBe(401);
  const before = await f.previewArchive();
  expect((await f.save({ fingerprint: before.fingerprint }, [])).status).toBe(428);
  expect((await f.save(before, [], "")).status).toBe(400);
  f.writer.updateTask(f.second, { status: "done" });
  const current = await f.previewArchive();
  expect(current.version).toBe(before.version);
  expect(current.fingerprint).not.toBe(before.fingerprint);
  const records = () => f.rows("epics", "tasks", "epic_archives", "ideas", "idea_tasks", "idea_comments", "events",
    "idea_applied_events", "board_idempotency_keys");
  const original = records();
  for (const stale of [before, { ...current, version: 42 }]) {
    const response = await f.save(stale, [f.a.id]);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("precondition_failed");
    expect(records()).toEqual(original);
  }
  for (const invalid of [[f.other.id], [f.a.id], [f.b.id, f.b.id], [null], "invalid"]) {
    expect((await f.save(current, invalid)).status).toBe(400);
    expect(records()).toEqual(original);
  }
  f.db.exec("CREATE TRIGGER reject_archive BEFORE UPDATE ON epics BEGIN SELECT RAISE(ABORT, 'late failure'); END");
  expect((await f.save(current, [f.b.id])).status).toBe(500);
  expect(records()).toEqual(original);
  expect(f.changes).toHaveLength(0);
  f.db.exec("DROP TRIGGER reject_archive");
  expect((await f.save(current, [f.b.id])).status).toBe(200);
  expect((await f.save(current, [f.b.id])).status).toBe(200);
  expect((await f.save(current, [])).status).toBe(400);
  expect(f.changes).toHaveLength(1);
  expect(getIdea(f.db, f.a.id).status).toBe("archived");
  expect(getIdea(f.db, f.b.id).status).toBe("open");
});

test("a second board sees membership and released ideas in one WAL reconciliation", () => {
  const f = fixture();
  const watcher = startWalWatcher(f);
  cleanup.push(watcher.close);
  const peer = new MutationService(f.peer, f.cwd);
  const { version, fingerprint } = peer.previewEpicArchive(f.id);
  peer.archiveEpic(f.id, version, fingerprint, [f.a.id], "external");
  watcher.reconcile();
  watcher.reconcile();
  expect(f.changes).toMatchObject([{ epics: [{ id: f.id, archived: true, progress: { phase: "current" } }],
    ideas: expect.arrayContaining([expect.objectContaining({ id: f.a.id, status: "open" })]) }]);
});

test("archiving a reviewed epic keeps an outstanding submission and does not create closure", async () => {
  const f = openFixture();
  cleanup.push(f.close);
  const api = f.worker("api");
  f.call(api, "claim");
  f.call(api, "submit", { input: { criteriaRevision: 1, artifact: "response v1",
    summary: "Checked", evidence: { contract: "note: Both responses" } } });
  const review = f.call(api, "resume");
  expect(review.state).toBe("review");
  const domain = new TrackerDomain(f.db);
  const before = buildBoardSnapshot(domain);
  const handle = createBoardApiHandler({ ...f, token: "fixture" });
  const headers = { authorization: "Bearer fixture", "content-type": "application/json" };
  const url = `http://board.test/api/epics/${f.id}/archive`;
  const { version, fingerprint } = (await (await handle(new Request(url, { headers }))).json()).data;
  const result = await handle(new Request(url, {
    method: "PATCH", headers: { ...headers, "if-match": String(version), "x-trekoon-idempotency-key": "pilot" },
    body: JSON.stringify({ fingerprint }),
  }));
  expect(result.status).toBe(200);
  const after = buildBoardSnapshot(domain);
  const { completed, total, phase } = before.epics[0]!.progress;
  expect(after.epics[0]).toMatchObject({ archived: true, status: before.epics[0]!.status, progress: { completed, total, phase } });
  expect(Object.values(before.epics[0]!.progress.tasks).some(task => task.isReady)).toBe(true);
  expect(Object.values(after.epics[0]!.progress.tasks).every(task => !task.isReady)).toBe(true);
  expect(after.tasks).toEqual(before.tasks);
  expect(after.epics[0]!.pilot?.closure).toBeUndefined();
  expect(f.call(api, "resume")).toEqual({ ...review, archived: true });
});
