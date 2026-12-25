import { afterEach, expect, test } from "bun:test";

// @ts-expect-error Untyped browser modules are exercised directly.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Untyped browser modules are exercised directly.
import { createApi, subscribeSnapshotStream } from "../../src/board/assets/state/api.js";
// @ts-expect-error Untyped browser modules are exercised directly.
import { createStore } from "../../src/board/assets/state/store.js";
import { ideaSummary } from "../../src/board/snapshot";
import { ideaComment, ideaThread, openIdea, plannedIdea } from "../fixtures/ideas";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const other = { ...openIdea, id: "other", title: "Export board", createdAt: openIdea.createdAt + 1 };
const repositoryId = "one";
const initial = { repositoryId, generatedAt: 10, ideas: [openIdea, other].map(ideaSummary) };

class Stream extends EventTarget {
  emit(name: string, value: object) {
    this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify({ [name]: value }) }));
  }
  close() {}
}

function client() {
  function pending(path: string, init: RequestInit) {
    const { promise, resolve } = Promise.withResolvers<Response>();
    return {
      path, init, headers: new Headers(init.headers), promise,
      async finish(payload: object, status = 200) {
        resolve(Response.json(status === 200 ? { ok: true, data: payload } : { ok: false, error: payload }, { status }));
        // Drain the request, response body and queue callbacks before asserting.
        await new Promise<void>(done => setImmediate(done));
      },
    };
  }
  const calls: ReturnType<typeof pending>[] = [];
  globalThis.fetch = ((path: string, init: RequestInit) => {
    const call = pending(path, init);
    calls.push(call);
    return call.promise; // Deliver even aborted requests to exercise late replies.
  }) as unknown as typeof fetch;
  const model = createStore(initial);
  const rerender = () => {};
  const api = createApi(model, { rerender });
  const actions = createBoardActions({ model, api, rerender });
  const stream: Stream = subscribeSnapshotStream(model, { rerender, EventSourceCtor: Stream }).eventSource;
  return { model, api, actions, stream, calls, state: model.getBoardState };
}

test("a discussion ahead of the stream updates the bounded preview without retaining the body in the list", async () => {
  const { model, actions, calls, state } = client();
  actions.showIdeas();
  actions.openIdea(openIdea.id);
  const idea = { ...ideaThread, description: "[local file]\nNot a list field" };
  const descriptionPreview = "[local file]…";
  await calls[0]!.finish({ repositoryId, idea, descriptionPreview });
  expect(state().ideaThread).toEqual(idea);
  expect(model.getIdeaById(openIdea.id)).toEqual({ ...ideaSummary(idea), descriptionPreview });
  actions.closeIdea();
  model.applySnapshotDelta({ ideas: [{ ...idea, revision: 3, descriptionPreview: "🔍".repeat(200) }] });
  expect(model.getIdeaById(openIdea.id).descriptionPreview).toBe("🔍".repeat(160));
  expect(JSON.stringify(model.store.snapshot)).not.toMatch(/Not a list field|Reset filters/u);
});

test("checking open ideas is independent of discussion, survives search and drops closed or missing records", () => {
  const { model, actions, calls, state, stream } = client();
  actions.showIdeas();
  actions.selectIdea(other.id, true);
  actions.selectIdea(openIdea.id, true);
  actions.selectIdea("missing", true);
  actions.updateSearch("export");
  actions.flushSearch();
  expect(state().selectedIdeaIds).toEqual(new Set([other.id, openIdea.id]));
  expect(state().ideaModalOpen).toBe(false);
  expect(calls).toHaveLength(0);
  actions.openIdea(other.id);
  expect(state().selectedIdeaId).toBe(other.id);
  expect(state().selectedIdeaIds.size).toBe(2);
  stream.emit("snapshotDelta", { repositoryId, ideas: [plannedIdea] });
  actions.selectIdea(openIdea.id, true);
  expect(state().selectedIdeaIds).toEqual(new Set([other.id]));
  model.applySnapshotDelta({ deletedIdeaIds: [other.id] });
  expect(state().selectedIdeaIds.size).toBe(0);
  expect(state().ideaModalOpen).toBe(false);
});

test("open idea follows comment-only and planned revisions through SSE and reconnect, with no background threads", async () => {
  const { model, actions, stream, calls, state } = client();
  expect(calls).toHaveLength(0);
  actions.openIdea(openIdea.id);
  expect(state()).toMatchObject({ ideaModalOpen: true, ideaThreadLoading: true, selectedIdeaId: openIdea.id });
  expect(calls[0]!.path).toBe(`/api/ideas/${openIdea.id}`);
  await calls[0]!.finish({ repositoryId, idea: { ...openIdea, comments: [] } });
  expect(state().ideaThread.comments).toEqual([]);
  const changed = { ...other, revision: 3, title: "Changed" };
  stream.emit("snapshotDelta", { repositoryId, ideas: [changed] });
  stream.emit("snapshotDelta", { repositoryId: "two", ideas: [plannedIdea] });
  stream.emit("snapshot", { repositoryId: "two", ideas: [plannedIdea] });
  expect(calls).toHaveLength(1);
  const discussed = ideaSummary(ideaThread);
  stream.emit("snapshotDelta", { repositoryId, ideas: [discussed, other] });
  stream.emit("snapshotDelta", { repositoryId, ideas: [discussed] });
  expect(model.getIdeaById(other.id).title).toBe(changed.title);
  expect(state().ideaThread).toBeNull();
  expect(calls).toHaveLength(2);
  await calls[1]!.finish({ repositoryId, idea: ideaThread });
  expect(state().ideaThread).toEqual(ideaThread);
  stream.emit("snapshot", { ...initial, ideas: [plannedIdea, other] });
  stream.emit("snapshot", { ...initial, ideas: [openIdea, changed] });
  expect(state().selectedIdea).toEqual(ideaSummary(plannedIdea));
  expect(calls).toHaveLength(3);
  const planned = { ...plannedIdea, comments: [ideaComment] };
  await calls[2]!.finish({ repositoryId, idea: planned });
  expect(state().ideaThread).toEqual(planned);
  expect(model.store.snapshot.ideas).toEqual([changed, plannedIdea].map(ideaSummary));
  actions.closeIdea();
  expect(state()).toMatchObject({ ideaModalOpen: false, selectedIdeaId: null, ideaThread: null, ideaThreadLoading: false });
  stream.emit("snapshotDelta", { repositoryId, ideas: [{ ...changed, revision: 4 }] });
  expect(calls).toHaveLength(3);
});

test("switch, close, reopen and refresh discard superseded reads; only the newest response may advance the list", async () => {
  const { model, actions, calls, state } = client();
  actions.openIdea(openIdea.id);
  actions.openIdea(other.id);
  expect(calls[0]!.init.signal!.aborted).toBe(true);
  await calls[0]!.finish({ repositoryId, idea: ideaThread });
  expect(state().selectedIdeaId).toBe(other.id);
  expect(state().ideaThread).toBeNull();
  actions.closeIdea();
  await calls[1]!.finish({ repositoryId, idea: { ...other, revision: 9, comments: [] } });
  expect(model.getIdeaById(other.id).revision).toBe(1);
  expect(calls).toHaveLength(2);
  actions.openIdea(openIdea.id);
  const refresh = actions.refreshIdea();
  await calls[3]!.finish({ repositoryId, idea: ideaThread });
  await refresh;
  await calls[2]!.finish({ message: "Old failure" }, 503);
  expect(model.getIdeaById(openIdea.id)).toEqual(ideaSummary(ideaThread));
  expect(state().ideaThread).toEqual(ideaThread);
  expect(state().ideaThreadError).toBeNull();
  expect(calls).toHaveLength(4);
  actions.refreshIdea();
  await calls[4]!.finish({ repositoryId: "two", idea: { ...ideaThread, description: "Foreign note" } });
  expect(state().ideaThreadError).toBeTruthy();
  expect(state().ideaThread).toBeNull();
  model.replaceSnapshot(initial);
  expect(calls).toHaveLength(6);
  model.replaceSnapshot({ ...initial, ideas: [other], generatedAt: 20 });
  await calls[5]!.finish({ repositoryId, idea: ideaThread });
  expect(state().ideaModalOpen).toBe(false);
  expect(model.store.snapshot.ideas).toEqual([ideaSummary(other)]);
  expect(calls).toHaveLength(6);
});

test("queued posts reuse request IDs across retry and delayed mutation replies cannot regress a live thread", async () => {
  const { actions, api, calls, model, state, stream } = client();
  actions.openIdea(openIdea.id);
  await calls[0]!.finish({ repositoryId, idea: { ...openIdea, comments: [] } });
  actions.createIdea({ title: "New" });
  actions.postIdeaComment(openIdea.id, ideaComment.text);
  expect(calls).toHaveLength(2);
  expect(calls[1]!.path).toBe("/api/ideas");
  const created = { ...other, id: "created", title: "New" };
  await calls[1]!.finish({ snapshotDelta: { repositoryId, generatedAt: 12, ideas: [created] } });
  const comment = calls[2]!;
  expect(comment.path).toBe(`/api/ideas/${openIdea.id}/comments`);
  const requestId = comment.headers.get("x-trekoon-idempotency-key");
  expect(requestId).toBeTruthy();
  expect(requestId).not.toBe(calls[1]!.headers.get("x-trekoon-idempotency-key"));
  await comment.finish({ code: "database_busy" }, 503);
  expect(api.retryLastFailedMutation()).toBe(true);
  expect(calls[3]!.init.body).toBe(comment.init.body);
  expect(calls[3]!.headers.get("x-trekoon-idempotency-key")).toBe(requestId);
  stream.emit("snapshotDelta", { repositoryId, ideas: [plannedIdea] });
  const planned = { ...plannedIdea, comments: [ideaComment] };
  await calls[4]!.finish({ repositoryId, idea: planned });
  const changed = { ...other, title: "Updated", revision: 2 };
  await calls[3]!.finish({ snapshotDelta: { repositoryId, generatedAt: 9, ideas: [ideaThread, changed] } });
  expect(api.retryLastFailedMutation()).toBe(false);
  expect(model.getIdeaById(other.id)).toEqual(ideaSummary(changed));
  expect(state().ideaThread).toEqual(planned);
  expect(model.store.snapshot.ideas).toHaveLength(3);
  expect(calls).toHaveLength(5);
  stream.emit("snapshot", { ...initial, generatedAt: 12 });
  expect(model.getIdeaById(created.id)).toEqual(ideaSummary(created));
});

test("a foreign mutation response cannot enter the list or reach a draft callback", async () => {
  const { model, calls, actions } = client();
  let saved = false;
  actions.createIdea({ title: "First" }, { onSuccess: () => { saved = true; } });
  const idea = { ...other, id: "foreign", title: "Wrong repository" };
  await calls[0]!.finish({ idea, snapshotDelta: { repositoryId: "two", ideas: [idea] } });
  expect(saved).toBe(false);
  expect(model.getIdeaById(idea.id)).toBeNull();
  expect(model.store.notice.type).toBe("error");
});

test("failed edits revert only their own optimistic fields and retry the displayed revision, never a later comment", async () => {
  const { actions, stream, model, calls, api } = client();
  const original = { ...openIdea, description: "[local file]\r\nMore" };
  actions.editIdea(original, { title: "Draft", description: "[local file]\nMore" });
  expect(model.getIdeaById(openIdea.id).title).toBe("Draft");
  expect(calls[0]!.init.body).toBe(JSON.stringify({ title: "Draft" }));
  const changed = { ...other, title: "Live", revision: 2 };
  stream.emit("snapshotDelta", { repositoryId, ideas: [changed] });
  await calls[0]!.finish({ code: "database_busy" }, 503);
  expect(model.getIdeaById(openIdea.id)).toEqual(ideaSummary(openIdea));
  expect(model.getIdeaById(other.id)).toEqual(ideaSummary(changed));
  stream.emit("snapshotDelta", { repositoryId, ideas: [ideaThread] });
  expect(api.retryLastFailedMutation()).toBe(true);
  expect(model.getIdeaById(openIdea.id)).toEqual(ideaSummary(ideaThread));
  expect(calls[1]!.headers.get("if-match")).toBe("1");
  await calls[1]!.finish({ code: "precondition_failed", details: { snapshotDelta: { repositoryId, ideas: [ideaThread] } } }, 409);
  expect(api.retryLastFailedMutation()).toBe(false);
  expect(model.store.notice.code).toBe("stale_version");
  expect(model.store.notice.retryMutationId).toBeUndefined();
  actions.archiveIdea(ideaThread);
  expect(model.getIdeaById(openIdea.id).status).toBe("archived");
  stream.emit("snapshotDelta", { repositoryId, ideas: [plannedIdea] });
  await calls[2]!.finish({ code: "invalid_state" }, 400);
  expect(model.getIdeaById(openIdea.id)).toEqual(ideaSummary(plannedIdea));
});

test("an edit waiting behind a comment uses its original revision; a conflict refreshes the open thread without SSE", async () => {
  const { actions, calls, state, api } = client();
  actions.openIdea(openIdea.id);
  await calls[0]!.finish({ repositoryId, idea: { ...openIdea, comments: [] } });
  actions.postIdeaComment(openIdea.id, ideaComment.text);
  actions.editIdea(state().ideaThread, { title: "Draft" });
  expect(calls).toHaveLength(2);
  await calls[1]!.finish({ snapshotDelta: { repositoryId, ideas: [ideaThread] } });
  expect(calls[3]!.headers.get("if-match")).toBe("1");
  expect(state().selectedIdea.title).toBe(openIdea.title);
  const next = { ...ideaThread, revision: 3, title: "CLI edit" };
  await calls[3]!.finish({ code: "precondition_failed", details: { snapshotDelta: { repositoryId, ideas: [next] } } }, 409);
  expect(api.retryLastFailedMutation()).toBe(false);
  await calls[4]!.finish({ repositoryId, idea: next });
  await calls[2]!.finish({ repositoryId, idea: ideaThread });
  expect(state().ideaThread).toEqual(next);
  expect(calls).toHaveLength(5);
});
