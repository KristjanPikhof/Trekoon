import { afterEach, describe, expect, mock, test } from "bun:test";

import { buildBoardSnapshot, buildBoardSnapshotDelta } from "../../src/board/snapshot";
import { listConversation, postConversation, replyToConversation } from "../../src/domain/conversation";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { steerPilot } from "../../src/pilot/messages";
import { openTrekoonDatabase } from "../../src/storage/database";
import { openWorksheetFixture } from "./worksheet-fixture";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createStore, orderEpicsNewestFirst } from "../../src/board/assets/state/store.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createEpicsOverview } from "../../src/board/assets/components/EpicsOverview.js";

type StorageShape = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
};

function createMockStorage(seed: Record<string, string> = {}): StorageShape {
  const values = new Map(Object.entries(seed));

  return {
    clear() {
      values.clear();
    },
    getItem(key) {
      return values.get(key) ?? null;
    },
    removeItem(key) {
      values.delete(key);
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

const originalLocalStorage = globalThis.localStorage;

afterEach(() => {
  if (originalLocalStorage === undefined) {
    Reflect.deleteProperty(globalThis, "localStorage");
    return;
  }

  globalThis.localStorage = originalLocalStorage;
});

describe("board state store reconciliation", () => {
  test("sidebar layout survives live updates and reloads in just this repository", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    const snapshot = { repositoryId: "paper", epics: [], tasks: [], subtasks: [] };
    const model = createStore(snapshot);
    expect(model.sidebar).toEqual({ side: "left", width: null });
    Object.assign(model.sidebar, { side: "right", width: 376 });
    model.persist();
    model.replaceSnapshot(snapshot);
    expect(createStore(snapshot).sidebar).toEqual({ side: "right", width: 376 });
    expect(createStore({ ...snapshot, repositoryId: "ink" }).sidebar).toEqual({ side: "left", width: null });
    localStorage.setItem("trekoon-board-state:paper", JSON.stringify({ sidebar: { side: "top", width: "500px" } }));
    expect(createStore(snapshot).sidebar).toEqual({ side: "left", width: null });
  });

  test("a return finds a reversal, recovery and a reply even with no net progress change", () => {
    const f = openWorksheetFixture({ discussion: false });
    const storage = createMockStorage();
    globalThis.localStorage = storage as Storage;
    try {
      f.advanceTo("six");
      const domain = new TrackerDomain(f.db);
      const question = postConversation(f.db, f.cwd, { epicId: f.id, taskId: f.ids.save,
        kind: "question", text: "PUBLIC QUESTION", requestId: "q" });
      const initial = buildBoardSnapshot(domain);
      const model = createStore(initial);
      expect(model.store.firstVisit).toBe(true);
      expect(model.store.changedTaskIds.size).toBe(0);
      const away = () => model.syncState({ selectedEpicId: f.ordinary.id });
      const back = () => model.syncState({ selectedEpicId: f.id });
      const refresh = () => model.applySnapshotDelta(buildBoardSnapshotDelta(domain, { epicIds: [f.id] }));
      model.syncState({ pane: "conversation", search: "teacher", activitySearch: "Reopened" });
      away();
      expect(model.store.activitySearch).toBe("");
      f.advanceTo("recovered");
      replyToConversation(f.db, f.cwd, { epicId: f.id, replyTo: question.id, text: "PUBLIC ANSWER", requestId: "r" },
        { kind: "owner", name: "Aya" });
      refresh();
      expect(model.store.changedTaskIds.size).toBe(0);
      const changes = f.db.query("SELECT total_changes()").get();
      const visit = back();
      expect(visit).toMatchObject({ search: "teacher", activitySearch: "Reopened" });
      expect(visit.visitCompleted).toBe(6);
      expect(visit.selectedEpic.progress.completed).toBe(6);
      expect(visit.changedTaskIds).toEqual(new Set([f.ids.preview, f.ids.export, f.ids.save]));
      expect(model.syncState({ activitySearch: "" }).changedTaskIds).toEqual(visit.changedTaskIds);
      away();
      expect(back().changedTaskIds.size).toBe(0);
      expect(f.db.query("SELECT total_changes()").get()).toEqual(changes);
      const { message } = f.call(f.workers.save!, "send", { target: "lead", text: "PRIVATE", requestId: "p" });
      f.call(f.lead, "answer", { ref: (message as { id: string }).id, text: "PRIVATE ANSWER" });
      refresh();
      expect(model.store.changedTaskIds.size).toBe(0);
      const revision = f.call(f.lead, "brief", { task: "save" }).revision as number;
      steerPilot(f.db, f.id, f.ids.save, revision, "Check the draft", "pause", f.cwd);
      refresh();
      away();
      const pause = listConversation(f.db, f.id).find(m => m.kind === "instruction")!;
      f.call(f.lead, "answer", { ref: pause.id, text: "Public steering answer" });
      refresh();
      expect(back().changedTaskIds).toEqual(new Set([f.ids.save]));
      const stored = storage.getItem("trekoon-board-state:" + initial.repositoryId)!;
      expect(stored).toContain(f.ids.save);
      expect(stored).not.toMatch(/PRIVATE|PUBLIC|answer|teacher|evidence|proof|credential|secret|worksheet/i);
      expect(initial.repositoryId).not.toContain(f.cwd);
      const reopened = openTrekoonDatabase(f.cwd);
      try { expect(new TrackerDomain(reopened.db).repositoryId()).toBe(initial.repositoryId); }
      finally { reopened.close(); }
    } finally { f.close(); }
  });

  test("a delayed save cannot undo a live move or its progress, even at the same timestamp", () => {
    const records = (version: number, status: string) => ({
      generatedAt: 200,
      epics: [{ id: "e", version: 1, progress: { phase: "current", tasks: { t: { activityVersion: version, state: status } } } }],
      tasks: [{ id: "t", epicId: "e", version, status }],
      subtasks: [{ id: "s", taskId: "t", version, status }],
    });
    const model = createStore(records(2, "todo"));
    model.applySnapshotDelta(records(3, "in_progress"));
    const delayed = records(2, "todo");
    model.applySnapshotDelta({ ...delayed, tasks: [...delayed.tasks, { id: "other", epicId: "e", version: 1 }] });
    expect(model.getTaskById("t").version).toBe(3);
    expect(model.getSubtaskById("s").version).toBe(3);
    expect(model.getBoardState().selectedEpic.progress.tasks.t.state).toBe("in_progress");
    expect(model.getTaskById("other")).toBeTruthy();
  });

  test("idea reconnect ordering cannot make a late readiness change look new", () => {
    const records = (generatedAt: number, isReady: boolean) => ({
      generatedAt,
      epics: [{ id: "e", progress: { phase: "current", tasks: { t: { activityVersion: 1, isReady } } } }],
      tasks: [{ id: "t", epicId: "e", version: 1 }],
    });
    const model = createStore(records(200, true));
    const tasks = model.store.snapshot.tasks;
    model.applySnapshotDelta({ generatedAt: 300, ideas: [{ id: "note", revision: 1, status: "open" }] });
    expect(model.store.snapshot.tasks).toBe(tasks);
    model.applySnapshotDelta(records(100, false));
    expect(model.getBoardState().changedTaskIds.size).toBe(0);
    model.replaceSnapshot({ ...records(250, true), ideas: [] });
    expect(model.getIdeaById("note")).toBeTruthy();
    model.replaceSnapshot({ ...records(310, true), ideas: [] });
    expect(model.getIdeaById("note")).toBeNull();
  });

  test("duplicate, stale and cross-repository updates do not erase or spread markers", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    const snapshot = (repositoryId: string, version: number) => ({
      repositoryId, generatedAt: 200,
      epics: [{ id: "e", createdAt: 100, progress: { phase: "current" } }],
      tasks: [{ id: "t", epicId: "e", updatedAt: 200, version }],
    });
    const model = createStore(snapshot("one", 1));
    model.applySnapshotDelta(snapshot("one", 2));
    model.applySnapshotDelta(snapshot("one", 2));
    model.replaceSnapshot(snapshot("one", 1));
    expect(model.getBoardState().changedTaskIds).toEqual(new Set(["t"]));
    const other = createStore(snapshot("two", 2));
    other.applySnapshotDelta(snapshot("one", 3));
    other.replaceSnapshot(snapshot("one", 3));
    expect(other.getBoardState().changedTaskIds.size).toBe(0);
    expect(other.store.snapshot.repositoryId).toBe("two");
    const reload = createStore(snapshot("one", 2));
    expect(reload.store.changedTaskIds).toEqual(new Set(["t"]));
    reload.syncState({ screen: "epics" });
    reload.applySnapshotDelta(snapshot("one", 1));
    reload.replaceSnapshot(snapshot("one", 2));
    expect(reload.syncState({ screen: "tasks" }).changedTaskIds.size).toBe(0);
    Reflect.deleteProperty(globalThis, "localStorage");
    const unavailable = createStore(snapshot("one", 2));
    unavailable.applySnapshotDelta(snapshot("one", 3));
    expect(unavailable.store.changedTaskIds).toEqual(new Set(["t"]));
    unavailable.syncState({ screen: "epics" });
    expect(unavailable.syncState({ screen: "tasks" }).changedTaskIds.size).toBe(0);
  });

  test("orders epic switcher options newest-first with deterministic ties", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-z", title: "Older epic", createdAt: 100 },
        { id: "epic-b", title: "Newest beta epic", createdAt: 300 },
        { id: "epic-a", title: "Newest alpha epic", createdAt: 300 },
        { id: "epic-c", title: "Middle epic", createdAt: 200 },
      ],
      tasks: [],
      subtasks: [],
      dependencies: [],
    });

    expect(orderEpicsNewestFirst(store.store.snapshot.epics).map((epic: { id: string }) => epic.id)).toEqual([
      "epic-a",
      "epic-b",
      "epic-c",
      "epic-z",
    ]);
  });

  test("fresh visits choose the newest current epic by creation time and break ties by ID", () => {
    globalThis.localStorage = createMockStorage({
      "trekoon-board-state": JSON.stringify({ lastCurrentEpicId: "old", selectedEpicId: "old", view: "list" }),
    }) as Storage;
    const epics = [
      { id: "old", createdAt: 1, updatedAt: 100, progress: { phase: "current" } },
      { id: "b", createdAt: 5, progress: { phase: "current" } },
      { id: "a", createdAt: 5, progress: { phase: "current" } },
      { id: "future", createdAt: 8, progress: { phase: "planned" } },
      { id: "past", createdAt: 9, progress: { phase: "completed" } },
    ];
    const model = createStore({ epics });
    expect(model.store).toMatchObject({ screen: "tasks", selectedEpicId: "a", pane: "tools", view: "kanban" });
    model.applySnapshotDelta({ epics: [{ ...epics[0], id: "new", createdAt: 10 }] });
    expect(model.store.selectedEpicId).toBe("a");
    model.replaceSnapshot({ epics: [{ ...epics[0], createdAt: 11 }, ...epics.slice(1)] });
    expect(model.store.selectedEpicId).toBe("a");
    for (const remaining of [epics.slice(3), []]) {
      const chooser = createStore({ epics: remaining });
      expect(chooser.store).toMatchObject({ screen: "epics", selectedEpicId: null });
      const container = { innerHTML: "" };
      createEpicsOverview().mount(container).update({ store: chooser.store });
      expect(container.innerHTML).toContain(remaining.length ? 'data-open-epic="future"' : "No epics yet.");
    }
  });

  test("overview search matches epic, task, and subtask content", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-title-uuid", title: "Payments roadmap", description: "Quarterly planning", progress: {phase: "planned"} },
        { id: "epic-task", title: "Operations", description: "Backoffice work", progress: {phase: "planned"} },
        { id: "epic-subtask", title: "Support", description: "Inbox cleanup", progress: {phase: "planned"} },
      ],
      tasks: [
        {
          id: "task-1",
          epicId: "epic-task",
          title: "Refine runbook",
          description: "Document the red button rollback flow",
          status: "todo",
        },
        {
          id: "task-2",
          epicId: "epic-subtask",
          title: "Triage requests",
          description: "Handle routine intake",
          status: "todo",
        },
      ],
      subtasks: [
        {
          id: "subtask-1",
          taskId: "task-2",
          title: "Capture screenshot evidence",
          description: "Attach the customer repro to the ticket",
          status: "todo",
        },
      ],
      dependencies: [],
    });

    const container = { innerHTML: "" };
    const overview = createEpicsOverview().mount(container);
    for (const [query, id] of [
      ["payments", "epic-title-uuid"], ["epic-title-uuid", "epic-title-uuid"],
      ["red button rollback", "epic-task"], ["customer repro", "epic-subtask"],
    ]) {
      store.syncState({ search: query });
      overview.update({ store: store.store });
      expect(container.innerHTML.match(/data-open-epic=/g)).toHaveLength(1);
      expect(container.innerHTML).toContain(`data-open-epic="${id}"`);
    }
  });

  test("epic detail search matches task, subtask, blocker, and UUID content in scope", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-alpha", title: "Alpha", description: "First workspace" },
        { id: "epic-beta", title: "Beta", description: "Second workspace" },
      ],
      tasks: [
        { id: "task-active-uuid", epicId: "epic-alpha", title: "Ship importer", description: "Parse invoices", status: "todo" },
        { id: "task-blocker-uuid", epicId: "epic-alpha", title: "Contract review", description: "Legal approval gate", status: "blocked" },
        { id: "task-outside", epicId: "epic-beta", title: "Outside match", description: "Should not appear", status: "todo" },
      ],
      subtasks: [
        { id: "subtask-active-uuid", taskId: "task-active-uuid", title: "Map vendor fields", description: "Connect invoice columns", status: "todo" },
      ],
      dependencies: [
        {
          id: "dep-blocker",
          sourceId: "task-active-uuid",
          sourceKind: "task",
          dependsOnId: "task-blocker-uuid",
          dependsOnKind: "task",
        },
      ],
    });

    store.syncState({ screen: "tasks", selectedEpicId: "epic-alpha" });

    expect(store.syncState({ search: "invoice columns" }).visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-active-uuid"]);
    expect(store.syncState({ search: "task-active-uuid" }).visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-active-uuid"]);
    expect(store.syncState({ search: "legal approval gate" }).visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-active-uuid", "task-blocker-uuid"]);
    expect(store.syncState({ search: "outside match" }).visibleTasks.map((task: { id: string }) => task.id)).toEqual([]);
  });

  test("clears stale selectedSubtaskId when selectedTaskId is reconciled away", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1" },
        { id: "epic-2", title: "Epic 2" },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" },
      ],
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Subtask 1", status: "todo" },
      ],
      dependencies: [],
    });

    store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
      selectedSubtaskId: "subtask-1",
    });

    const reconciled = store.syncState({ selectedTaskId: "missing-task" });

    expect(reconciled.selectedTaskId).toBeNull();
    expect(reconciled.selectedSubtaskId).toBeNull();
    expect(reconciled.selectedSubtask).toBeNull();
    expect(store.store.selectedTaskId).toBeNull();
    expect(store.store.selectedSubtaskId).toBeNull();
  });

  test("retains an explicit epic and explains an unrelated task", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1" },
        { id: "epic-2", title: "Epic 2" },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" },
      ],
      subtasks: [],
      dependencies: [],
    });

    const reconciled = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-2",
      selectedTaskId: "task-1",
    });

    expect(reconciled).toMatchObject({ selectedEpicId: "epic-2", selectedTaskId: null, taskModalOpen: false });
    expect(store.store.notice).toMatchObject({ code: "invalid_link", message: expect.stringContaining("another epic") });
  });

  test("notifies on invalid links and recovery even when the visible selection stays the same", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    const model = createStore({ epics: [{ id: "current", progress: { phase: "current" } }] });
    const notices: (string | null)[] = [];
    model.subscribe(() => notices.push(model.store.notice?.code ?? null));
    model.syncState({ selectedTaskId: "gone", taskModalOpen: true });
    model.syncState({ selectedEpicId: "current" });
    expect(notices).toEqual(["invalid_link", null]);
    expect(model.store).toMatchObject({ selectedEpicId: "current", selectedTaskId: null, taskModalOpen: false });
  });

  test("keeps recently done task selection when done filter is off", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [
        { id: "task-done", epicId: "epic-1", title: "Done task", status: "done", updatedAt: 200 },
        { id: "task-active", epicId: "epic-1", title: "Active task", status: "todo", updatedAt: 100 },
      ],
      subtasks: [],
      dependencies: [],
    });

    store.syncState({ screen: "tasks", selectedEpicId: "epic-1" });
    const reconciled = store.syncState({
      boardOptions: { ...store.store.boardOptions, hideAccepted: true },
      selectedTaskId: "task-done",
      taskModalOpen: true,
    });

    expect(reconciled.visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-active"]);
    expect(reconciled.selectedTaskId).toBe("task-done");
    expect(reconciled.selectedTask).toMatchObject({ id: "task-done", status: "done" });
    expect(reconciled.taskModalOpen).toBe(true);
  });

  test("storage read and persist failures degrade safely", () => {
    const setItem = mock(() => {
      throw new Error("quota exceeded");
    });
    globalThis.localStorage = ({
      clear() {},
      getItem() {
        throw new Error("storage unavailable");
      },
      key() {
        return null;
      },
      get length() {
        return 0;
      },
      removeItem() {},
      setItem,
    } as unknown) as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [],
      subtasks: [],
      dependencies: [],
    });

    expect(() => store.persist()).not.toThrow();
    expect(store.store.theme).toBe("dark");
    expect(setItem).toHaveBeenCalled();
  });

  test("invalid timestamps fall back safely for sorting and derived state", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-invalid", title: "Broken", createdAt: Number.NaN, updatedAt: Number.NaN },
        { id: "epic-valid", title: "Healthy", createdAt: 200, updatedAt: 300 },
      ],
      tasks: [
        { id: "task-invalid", epicId: "epic-invalid", title: "Task", createdAt: Number.POSITIVE_INFINITY, updatedAt: -1, status: "todo" },
      ],
      subtasks: [],
      dependencies: [],
    });

    expect(store.store.snapshot.epics).toHaveLength(2);
    expect(Number.isFinite(store.store.snapshot.epics[0]?.createdAt)).toBeTrue();
    expect(Number.isFinite(store.store.snapshot.tasks[0]?.updatedAt)).toBeTrue();
  });

  test("applySnapshotDelta recomputes derived snapshot state for optimistic-style canonical records", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1", description: "Planning", status: "todo", createdAt: 100, updatedAt: 100 },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", description: "Original", status: "todo", createdAt: 100, updatedAt: 100 },
      ],
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Old title", description: "Notes", status: "todo", createdAt: 100, updatedAt: 100 },
      ],
      dependencies: [
        { id: "dep-1", sourceId: "subtask-1", sourceKind: "subtask", dependsOnId: "task-1", dependsOnKind: "task" },
      ],
    });

    store.applySnapshotDelta({
      subtasks: [
        {
          id: "subtask-1",
          taskId: "task-1",
          title: "Fresh title",
          description: "Updated notes",
          status: "in_progress",
          createdAt: 100,
          updatedAt: 200,
          blockedBy: [],
          blocks: [],
          dependentIds: [],
          searchText: "stale search text",
        },
      ],
      deletedDependencyIds: ["dep-1"],
    });

    const snapshot = store.store.snapshot;
    expect(snapshot.subtasks[0]).toEqual(expect.objectContaining({
      id: "subtask-1",
      title: "Fresh title",
      blockedBy: [],
      searchText: expect.stringContaining("fresh title updated notes in_progress"),
    }));
    expect(snapshot.tasks[0]).toEqual(expect.objectContaining({
      id: "task-1",
      subtasks: [expect.objectContaining({ id: "subtask-1", title: "Fresh title" })],
      searchText: expect.stringContaining("fresh title updated notes in_progress"),
    }));
    expect(snapshot.epics[0]).toEqual(expect.objectContaining({
      id: "epic-1",
      counts: expect.objectContaining({ todo: 1, in_progress: 0 }),
      searchText: expect.stringContaining("fresh title updated notes in_progress"),
    }));
    expect(snapshot.dependencies).toEqual([]);
  });

  test("preserves owner fields and ignores malformed ids during snapshot normalization", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1" },
        { title: "Missing id epic" },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo", owner: "alice" },
        { epicId: "epic-1", title: "Missing id task", status: "todo", owner: "bob" },
      ],
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Subtask 1", status: "todo", owner: "carol" },
        { taskId: "task-1", title: "Missing id subtask", status: "todo", owner: "dave" },
      ],
      dependencies: [
        { id: "dep-1", sourceId: "subtask-1", sourceKind: "subtask", dependsOnId: "task-1", dependsOnKind: "task" },
        { sourceId: "subtask-1", sourceKind: "subtask", dependsOnId: "task-1", dependsOnKind: "task" },
      ],
    });

    const snapshot = store.store.snapshot;

    expect(snapshot.epics.map((epic: { id: string }) => epic.id)).toEqual(["epic-1"]);
    expect(snapshot.tasks).toEqual([
      expect.objectContaining({ id: "task-1", owner: "alice" }),
    ]);
    expect(snapshot.subtasks).toEqual([
      expect.objectContaining({ id: "subtask-1", owner: "carol" }),
    ]);
    expect(snapshot.dependencies).toEqual([
      expect.objectContaining({ id: "dep-1" }),
    ]);
  });

  test("createStore initializes taskModalOpen to false even when localStorage seeds it", () => {
    globalThis.localStorage = createMockStorage({
      "trekoon-board-state": JSON.stringify({
        screen: "tasks",
        selectedEpicId: "epic-1",
        selectedTaskId: "task-1",
        taskModalOpen: true,
      }),
    }) as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [{ id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" }],
      subtasks: [],
      dependencies: [],
    });

    expect(store.store.taskModalOpen).toBe(false);
    expect(store.getBoardState().taskModalOpen).toBe(false);
  });

  test("persist excludes taskModalOpen from the localStorage payload", () => {
    const storage = createMockStorage();
    globalThis.localStorage = storage as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [{ id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" }],
      subtasks: [],
      dependencies: [],
    });

    store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
      taskModalOpen: true,
    });
    store.persist();

    const written = JSON.parse(storage.getItem("trekoon-board-state") ?? "{}");
    expect(written).not.toHaveProperty("taskModalOpen");
    expect(written).not.toHaveProperty("selectedTaskId");
  });

  test("syncState({ taskModalOpen: true }) flips the flag and notifies subscribers", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [{ id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" }],
      subtasks: [],
      dependencies: [],
    });

    store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
    });

    const listener = mock(() => {});
    store.subscribe(listener);

    const result = store.syncState({ taskModalOpen: true });

    expect(result.taskModalOpen).toBe(true);
    expect(store.store.taskModalOpen).toBe(true);
    expect(listener).toHaveBeenCalled();
  });

  test("getBoardState returns same reference until state changes", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [{ id: "epic-1", title: "Epic 1" }],
      tasks: [{ id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" }],
      subtasks: [],
      dependencies: [],
    });

    const first = store.getBoardState();
    const second = store.getBoardState();
    const third = store.getBoardState();

    expect(second).toBe(first);
    expect(third).toBe(first);

    store.syncState({ search: "epic" });
    const afterChange = store.getBoardState();
    expect(afterChange).not.toBe(first);

    const fifth = store.getBoardState();
    expect(fifth).toBe(afterChange);
  });

  test("includes all completed matches in the selected epic, newest first, with empty drop targets", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    const store = createStore({
      epics: [{ id: "one", title: "One" }, { id: "two", title: "Two" }],
      tasks: Array.from({ length: 6 }, (_, index) => ({
        id: "t" + index, epicId: index ? "one" : "two", title: "Archived release " + index, status: "done", updatedAt: 100 + index,
      })),
    });
    const first = store.syncState({ screen: "tasks", selectedEpicId: "one" });
    expect(first.taskGroups.map((group: { status: string }) => group.status)).toEqual(["todo", "in_progress", "blocked", "done"]);
    expect(first.visibleTasks.map((task: { id: string }) => task.id)).toEqual(["t5", "t4", "t3", "t2", "t1"]);
    expect(store.syncState({ search: "archived release" }).visibleTasks).toEqual(first.visibleTasks);
    expect(store.syncState({ selectedEpicId: "two" }).visibleTasks.map((task: { id: string }) => task.id)).toEqual(["t0"]);
  });

  test("ignores malformed delta records without creating persistent synthetic ids", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1" },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo", owner: "alice" },
      ],
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Subtask 1", status: "todo", owner: "bob" },
      ],
      dependencies: [],
    });

    store.applySnapshotDelta({
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Task 1", status: "in_progress", owner: "zoe" },
        { epicId: "epic-1", title: "Broken task", status: "todo", owner: "mallory" },
      ],
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Subtask 1", status: "done", owner: null },
        { taskId: "task-1", title: "Broken subtask", status: "todo", owner: "mallory" },
      ],
      dependencies: [
        { sourceId: "subtask-1", sourceKind: "subtask", dependsOnId: "task-1", dependsOnKind: "task" },
      ],
    });

    const snapshot = store.store.snapshot;

    expect(snapshot.tasks).toEqual([
      expect.objectContaining({ id: "task-1", owner: "zoe", status: "in_progress" }),
    ]);
    expect(snapshot.subtasks).toEqual([
      expect.objectContaining({ id: "subtask-1", owner: null, status: "done" }),
    ]);
    expect(snapshot.dependencies).toEqual([]);
  });
});
