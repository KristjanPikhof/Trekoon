import { afterEach, expect, test } from "bun:test";

import { createBoardEventBus, type BoardDeltaEvent } from "../../src/board/event-bus";
import { createBoardApiHandler } from "../../src/board/routes";
import { buildBoardSnapshot, buildBoardSnapshotDelta, ideaSummary } from "../../src/board/snapshot";
import { startWalWatcher } from "../../src/board/wal-watcher";
import { archiveIdea, createIdea, getIdea, postIdeaComment, readIdeaThread, updateIdea } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openTrekoonDatabase } from "../../src/storage/database";
import { openIdeasFixture } from "./ideas-fixture";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

function board() {
  const f = openIdeasFixture();
  const peer = openTrekoonDatabase(f.cwd);
  const eventBus = createBoardEventBus();
  cleanup.push(f.close, peer.close, eventBus.close);
  const events: BoardDeltaEvent[] = [];
  eventBus.subscribe(event => events.push(event));
  const handle = createBoardApiHandler({ ...f, eventBus, token: "fixture" });
  const headers = { cookie: "trekoon_board_session=fixture", "content-type": "application/json" };
  const get = (path: string) => handle(new Request(`http://board.test/api/${path}`, { headers }));
  const write = (path: string, method: string, body: object, key?: string) => handle(new Request(`http://board.test/api/${path}`, {
    method, body: JSON.stringify(body),
    headers: key ? { ...headers, [method === "POST" ? "x-trekoon-idempotency-key" : "if-match"]: key } : headers,
  }));
  return { ...f, peer: peer.db, eventBus, events, handle, get, write };
}

test("zero epics: snapshots, targeted deltas and lists have summaries only, with unchanged work counts", async () => {
  const f = board();
  const domain = new TrackerDomain(f.db);
  const snapshot = buildBoardSnapshot(domain);
  expect(snapshot.ideas).toEqual([f.preview, f.keyboard, f.filters].map(ideaSummary));
  expect(snapshot.epics).toEqual([]);
  expect(snapshot.counts).toMatchObject({ epics: { total: 0 }, tasks: { total: 0 }, subtasks: { total: 0 } });
  expect(buildBoardSnapshotDelta(domain, { ideaIds: [f.filters.id, f.filters.id, "missing"] }).ideas)
    .toEqual([ideaSummary(f.filters)]);
  expect((await (await f.get("ideas")).json()).data).toEqual({ repositoryId: snapshot.repositoryId, ideas: snapshot.ideas });
  expect(snapshot.ideas[0]?.descriptionPreview).toBe("Keep the current task visible.");
  expect(snapshot.ideas[1]).not.toHaveProperty("descriptionPreview");
  expect(JSON.stringify(snapshot)).not.toMatch(/"description"|"comments"|Reset filters/u);
  expect((await f.get("ideas/missing")).status).toBe(404);
  const linked = f.plan();
  expect((await (await f.get(`ideas/${linked.id}`)).json()).data.idea).toEqual({ ...linked, comments: [f.comment] });
  expect((await f.write(`ideas/${linked.id}/comments`, "POST", { text: "Late" }, "late")).status).toBe(400);
  expect((await f.write(`ideas/${linked.id}`, "PATCH", { title: "Late" }, String(linked.revision))).status).toBe(400);
  const stale = await f.write(`ideas/${linked.id}`, "PATCH", { title: "Before planning" }, String(f.filters.revision));
  expect(stale.status).toBe(409);
  expect((await stale.json()).error.details.snapshotDelta.ideas).toEqual([ideaSummary(linked)]);
  expect(buildBoardSnapshot(domain).ideas).toContainEqual(ideaSummary(linked));
});

test("a peer import cannot split a planned idea from its tasks in the initial snapshot", () => {
  const f = board();
  class ConcurrentReader extends TrackerDomain {
    override listIdeas() {
      f.plan(f.peer);
      return super.listIdeas();
    }
  }
  const during = buildBoardSnapshot(new ConcurrentReader(f.db));
  expect(during.epics).toEqual([]);
  expect(during.ideas).toContainEqual(ideaSummary(f.filters));
  const after = buildBoardSnapshot(new TrackerDomain(f.db));
  expect(after.ideas.find(row => row.id === f.filters.id)).toMatchObject({ status: "planned", epicId: after.epics[0]!.id });
  expect(after.tasks).toHaveLength(2);
});

test("a tab from a different repository cannot submit drafts even with a valid session", async () => {
  const f = board();
  for (const [path, method, body] of [
    ["ideas", "POST", { title: "Stray note" }],
    [`ideas/${f.keyboard.id}`, "PATCH", { title: "Stray edit" }],
    [`ideas/${f.keyboard.id}/comments`, "POST", { text: "Stray reply" }],
  ] as const) {
    const response = await f.handle(new Request(`http://board.test/api/${path}`, {
      method, body: JSON.stringify(body), headers: {
        cookie: "trekoon_board_session=fixture", "content-type": "application/json", "x-trekoon-repository-id": "another",
        "x-trekoon-idempotency-key": "first", "if-match": "1",
      },
    }));
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("repository_mismatch");
  }
  expect(new TrackerDomain(f.peer).listIdeas()).toEqual([f.preview, f.keyboard, f.filters]);
  expect(f.events).toHaveLength(0);
});

test("masked fields are protected individually and a rejected comment reports the closed summary", async () => {
  const f = board();
  const original = createIdea(f.peer, f.cwd, { title: "Details", description: "See /tmp/SECRET-MARKER\nOther text" });
  const path = `ideas/${original.id}`;
  const { idea } = (await (await f.get(path)).json()).data;
  expect(idea.maskedFields).toEqual(["description"]);
  expect(idea.description).toBe("See [local file]\nOther text");
  const blocked = await f.write(path, "PATCH", { description: idea.description + "!" }, "1");
  expect(blocked.status).toBe(400);
  expect(await blocked.text()).not.toContain("SECRET-MARKER");
  expect((await f.write(path, "PATCH", { title: "Renamed" }, "1")).ok).toBe(true);
  expect(getIdea(f.peer, original.id)).toEqual({ ...original, title: "Renamed", revision: 2, updatedAt: expect.any(Number) });
  const archived = archiveIdea(f.peer, f.cwd, original.id);
  const rejected = await f.write(`${path}/comments`, "POST", { text: "Too late" }, "late");
  expect(rejected.status).toBe(400);
  expect((await rejected.json()).error).toMatchObject({ code: "invalid_state", details: {
    snapshotDelta: { ideas: [ideaSummary(archived)] },
  } });
  expect(f.events).toHaveLength(1);
});

test("previews redact first, stop at one line and never split Unicode or leak the rest of the note", async () => {
  const f = board();
  const prefix = "📝".repeat(158);
  const description = `${prefix}🏡 Long tail\nPrivate second line`;
  const long = createIdea(f.peer, f.cwd, { title: "Long", description });
  const multiline = createIdea(f.peer, f.cwd, { title: "Short", description: "  Look at /tmp/SECRET-MARKER\r\nPrivate second line" });
  const redacted = "Look at [local file]…";
  expect(ideaSummary({ ...long, description: "  \n " })).not.toHaveProperty("descriptionPreview");
  expect(ideaSummary(multiline).descriptionPreview).toBe(redacted);
  expect(ideaSummary(long).descriptionPreview).toBe(`${prefix}🏡…`);
  for (const path of ["ideas", "snapshot"]) {
    const data = (await (await f.get(path)).json()).data;
    const ideas = (data.snapshot ?? data).ideas;
    expect(ideas).toContainEqual(ideaSummary(long));
    expect(ideas).toContainEqual(ideaSummary(multiline));
    expect(JSON.stringify(ideas)).not.toMatch(/"description"|"comments"|Long tail|Private second line|SECRET-MARKER/u);
  }
  const detail = (await (await f.get(`ideas/${long.id}`)).json()).data;
  expect(detail.descriptionPreview).toBe(ideaSummary(long).descriptionPreview);
  expect(detail.idea.description).toBe(description);
});

test("board writes authenticate, enforce domain rules and keep retries to one canonical event", async () => {
  const f = board();
  for (const [method, suffix] of [["GET", ""], ["POST", ""], ["GET", "/id"], ["POST", "/id/comments"], ["PATCH", "/id"]] as const) {
    expect((await f.handle(new Request(`http://board.test/api/ideas${suffix}`, { method }))).status).toBe(401);
  }
  for (const input of [{ title: "  " }, { title: "Bad", status: "planned" }, { title: "Bad", description: 2 }]) {
    expect((await f.write("ideas", "POST", input, "bad")).status).toBe(400);
  }
  const capture = { title: "  Export the list  " };
  expect((await f.write("ideas", "POST", capture)).status).toBe(400);
  const post = () => f.write("ideas", "POST", capture, "capture");
  const first = await post();
  expect(first.status).toBe(201);
  const { idea } = (await first.json()).data;
  expect(idea).toMatchObject({ title: "Export the list", description: "", revision: 1 });
  expect((await (await post()).json()).data.idea).toEqual(idea);
  expect((await f.write("ideas", "POST", { title: "Other" }, "capture")).status).toBe(400);
  const path = `ideas/${idea.id}`;
  const update = { title: "Export the current list" };
  const required = await f.write(path, "PATCH", update);
  expect(required.status).toBe(428);
  expect((await required.json()).error.code).toBe("precondition_required");
  expect((await f.write(path, "PATCH", update, "*")).status).toBe(400);
  expect((await f.write(path, "PATCH", { status: "planned" }, "1")).status).toBe(400);
  expect((await f.write(path, "PATCH", update, 'W/"1"')).ok).toBe(true);
  const edited = getIdea(f.peer, idea.id);
  expect(edited).toMatchObject({ ...update, revision: 2 });
  expect((await (await post()).json()).data.idea).toEqual(edited);
  const input = { text: "Use CSV.", author: "lead" };
  expect((await f.write(`${path}/comments`, "POST", input)).status).toBe(400);
  const send = () => f.write(`${path}/comments`, "POST", input, "csv");
  const comment = (await (await send()).json()).data.comment;
  expect(comment).toMatchObject({ ideaId: idea.id, author: "board user", text: input.text });
  expect((await (await send()).json()).data.comment).toEqual(comment);
  expect((await f.write(`${path}/comments`, "POST", { text: "Other" }, "csv")).status).toBe(400);
  const discussed = getIdea(f.peer, idea.id);
  const stale = await f.write(path, "PATCH", { title: "Stale" }, '"2"');
  expect(stale.status).toBe(409);
  expect((await stale.json()).error).toMatchObject({ code: "precondition_failed", details: {
    providedVersion: 2, currentVersion: 3, snapshotDelta: { ideas: [ideaSummary(discussed)] },
  } });
  expect(readIdeaThread(f.peer, idea.id)).toEqual({ ...discussed, comments: [comment] });
  expect((await f.write(path, "PATCH", { status: "archived" }, "2")).status).toBe(409);
  expect((await f.write(path, "PATCH", { status: "archived" }, "3")).ok).toBe(true);
  const archived = getIdea(f.peer, idea.id);
  expect(archived.status).toBe("archived");
  expect((await (await send()).json()).data.comment).toEqual(comment);
  const rows = f.peer.query<{ operation: string; payload: string }, [string]>(
    "SELECT operation, payload FROM events WHERE entity_kind='idea' AND entity_id=? ORDER BY created_at, id",
  ).all(idea.id);
  expect(rows.map(row => ({ operation: row.operation, ...JSON.parse(row.payload) }))).toEqual([
    { operation: "idea.created", fields: idea }, { operation: "idea.updated", fields: edited },
    { operation: "idea.commented", fields: { ...discussed, comment, requestId: "csv" } },
    { operation: "idea.archived", fields: archived },
  ]);
  expect(f.events.map(event => event.snapshotDelta.ideas)).toEqual([idea, edited, discussed, archived].map(row => [ideaSummary(row)]));
  expect(new TrackerDomain(f.peer).listEpics()).toEqual([]);
});

test("SSE, board and external CLI service writes converge through the WAL cursor and reconnect, with redacted text", async () => {
  const f = board();
  const paths: string[] = [];
  const watcher = startWalWatcher({ ...f, onReconcile: info => paths.push(info.path) });
  cleanup.push(watcher.close);
  async function connect() {
    const stream = await f.get("snapshot/stream");
    const reader = stream.body!.getReader();
    return {
      async next(event: string) {
        const frame = new TextDecoder().decode((await reader.read()).value);
        expect(frame).toContain(`event: ${event}\n`);
        expect(frame).not.toMatch(/SECRET-MARKER|Reset filters|comment body|private continuation/u);
        return JSON.parse(frame.split("data: ")[1]!)[event];
      },
      close: () => reader.cancel(),
    };
  }
  const stream = await connect();
  expect((await stream.next("snapshot")).ideas).toHaveLength(3);
  const description = "note body /tmp/SECRET-MARKER\nprivate continuation";
  const created = await f.write("ideas", "POST", { title: "Export /tmp/SECRET-MARKER", description }, "export");
  const { idea, snapshotDelta } = (await created.json()).data;
  expect(idea.description).toBe("note body [local file]\nprivate continuation");
  expect(snapshotDelta.ideas[0].descriptionPreview).toBe("note body [local file]…");
  expect(getIdea(f.peer, idea.id).description).toBe(description);
  expect(await stream.next("snapshotDelta")).toEqual(snapshotDelta);
  const post = await f.write(`ideas/${idea.id}/comments`, "POST", { text: "comment body token=SECRET-MARKER" }, "secret");
  expect(await post.text()).not.toContain("SECRET-MARKER");
  expect((await stream.next("snapshotDelta")).ideas[0].revision).toBe(2);
  const external = createIdea(f.peer, f.cwd, { title: "CLI idea" });
  watcher.reconcile();
  expect((await stream.next("snapshotDelta")).ideas).toEqual([ideaSummary(external)]);
  postIdeaComment(f.peer, f.cwd, { ideaId: idea.id, text: "Peer comment", requestId: "cli" }, "Sam");
  watcher.reconcile();
  expect((await stream.next("snapshotDelta")).ideas).toEqual([ideaSummary(getIdea(f.peer, idea.id))]);
  const discussion = (await (await f.get(`ideas/${idea.id}`)).json()).data.idea;
  expect(JSON.stringify(discussion)).not.toContain("SECRET-MARKER");
  expect(discussion.comments).toMatchObject([{ author: "board user" }, { author: "Sam", text: "Peer comment" }]);
  const linked = f.plan(f.peer);
  watcher.reconcile();
  const planned = await stream.next("snapshotDelta");
  expect(planned.ideas).toEqual([ideaSummary(linked)]);
  expect(planned.epics[0].id).toBe(linked.epicId);
  expect(planned.tasks).toHaveLength(2);
  expect(paths).toEqual(["event-cursor", "event-cursor", "event-cursor"]);
  await stream.close();
  const offline = updateIdea(f.peer, f.cwd, external.id, { title: "Changed while offline" });
  const reconnected = await connect();
  const latest = await reconnected.next("snapshot");
  expect(latest.ideas).toContainEqual(ideaSummary(offline));
  expect(latest.ideas).toContainEqual(ideaSummary(linked));
  expect(latest.ideas).toHaveLength(5);
  await reconnected.close();
});

test("full WAL reconciliation detects a revision alone, suppresses board echoes and keeps repositories isolated", async () => {
  const f = board();
  const other = board();
  const watcher = startWalWatcher({ ...f, forceFullSnapshotReconcile: true });
  cleanup.push(watcher.close);
  await f.write("ideas", "POST", { title: "One" }, "first");
  await f.write("ideas", "POST", { title: "Two" }, "second");
  watcher.reconcile();
  expect(f.events).toHaveLength(2);
  f.peer.query("UPDATE ideas SET revision = revision + 1 WHERE id = ?").run(f.filters.id);
  watcher.reconcile();
  watcher.reconcile();
  expect(f.events).toHaveLength(3);
  expect(f.events[2]!.snapshotDelta.ideas).toEqual([{ ...ideaSummary(f.filters), revision: f.filters.revision + 1 }]);
  expect(other.events).toHaveLength(0);
  expect((await other.get(`ideas/${f.filters.id}`)).status).toBe(404);
});

test("a peer comment committed during WAL cursor recovery is still seen on the next tick", () => {
  const f = board();
  let recover = false;
  const watcher = startWalWatcher({ ...f, buildSnapshot(domain) {
    const snapshot = buildBoardSnapshot(domain);
    if (recover) postIdeaComment(f.peer, f.cwd, { ideaId: f.filters.id, text: "During recovery", requestId: "peer" }, "Sam");
    return snapshot;
  } });
  cleanup.push(watcher.close);
  f.peer.query("DELETE FROM events WHERE entity_id = ?").run(f.preview.id);
  recover = true;
  watcher.reconcile();
  watcher.reconcile();
  expect(f.events.map(event => event.snapshotDelta.ideas)).toEqual([[ideaSummary(getIdea(f.peer, f.filters.id))]]);
});

test("a completed epic sends the linked archive in the response and live update, including cascades", async () => {
  for (const cascade of [false, true]) {
    const f = board();
    const planned = f.plan();
    const service = new MutationService(f.db, f.cwd);
    const epic = service.updateEpicStatusCascadeWithIfMatch(planned.epicId!, 1, "in_progress");
    if (!cascade) for (const id of planned.taskIds) service.updateTask(id, { status: "done" });
    const path = `epics/${epic.rootId}${cascade ? "/cascade" : ""}`;
    const response = await f.write(path, "PATCH", { status: "done" }, "2");
    expect(response.status).toBe(200);
    const archived = getIdea(f.peer, planned.id);
    expect(archived).toMatchObject({ status: "archived", revision: planned.revision + 1, epicId: planned.epicId, taskIds: planned.taskIds });
    expect((await response.json()).data.snapshotDelta.ideas).toEqual([ideaSummary(archived)]);
    expect(f.events.map(event => event.snapshotDelta.ideas)).toEqual([[ideaSummary(archived)]]);
    expect(buildBoardSnapshot(new TrackerDomain(f.peer)).ideas).toContainEqual(ideaSummary(archived));
    expect((await (await f.get(`ideas/${planned.id}`)).json()).data.idea).toEqual({ ...archived, comments: [f.comment] });
  }
});
