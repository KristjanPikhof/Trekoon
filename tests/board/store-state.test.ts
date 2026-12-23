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
      away();
      f.advanceTo("recovered");
      replyToConversation(f.db, f.cwd, { epicId: f.id, replyTo: question.id, text: "PUBLIC ANSWER", requestId: "r" },
        { kind: "owner", name: "Aya" });
      refresh();
      expect(model.store.changedTaskIds.size).toBe(0);
      const changes = f.db.query("SELECT total_changes()").get();
      const visit = back();
      expect(visit.visitCompleted).toBe(6);
      expect(visit.selectedEpic.progress.completed).toBe(6);
      expect(visit.changedTaskIds).toEqual(new Set([f.ids.preview, f.ids.export, f.ids.save]));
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

    const reconciled = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-done",
      taskModalOpen: true,
    });

    expect(reconciled.visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-active"]);
    expect(reconciled.recentlyDoneTasks.items.map((task: { id: string }) => task.id)).toEqual(["task-done"]);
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

  test("derives active and recently done review state without exposing done as hidden-only", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-todo", title: "Todo epic", status: "todo", createdAt: 100, updatedAt: 100 },
        { id: "epic-blocked", title: "Blocked epic", status: "blocked", createdAt: 200, updatedAt: 200 },
        { id: "epic-progress", title: "Progress epic", status: "in_progress", createdAt: 300, updatedAt: 300 },
        { id: "epic-done-1", title: "Done epic 1", status: "done", createdAt: 400, updatedAt: 1_000 },
        { id: "epic-done-2", title: "Done epic 2", status: "done", createdAt: 500, updatedAt: 2_000 },
        { id: "epic-done-3", title: "Done epic 3", status: "done", createdAt: 600, updatedAt: 3_000 },
        { id: "epic-done-4", title: "Done epic 4", status: "done", createdAt: 700, updatedAt: 4_000 },
        { id: "epic-done-5", title: "Done epic 5", status: "done", createdAt: 800, updatedAt: 5_000 },
      ],
      tasks: [
        { id: "task-todo", epicId: "epic-todo", title: "Todo task", status: "todo", createdAt: 100, updatedAt: 100 },
        { id: "task-blocked", epicId: "epic-todo", title: "Blocked task", status: "blocked", createdAt: 200, updatedAt: 200 },
        { id: "task-progress", epicId: "epic-todo", title: "Progress task", status: "in_progress", createdAt: 300, updatedAt: 300 },
        { id: "task-done-1", epicId: "epic-todo", title: "Done task 1", status: "done", createdAt: 400, updatedAt: 1_000 },
        { id: "task-done-2", epicId: "epic-todo", title: "Done task 2", status: "done", createdAt: 500, updatedAt: 2_000 },
        { id: "task-done-3", epicId: "epic-todo", title: "Done task 3", status: "done", createdAt: 600, updatedAt: 3_000 },
        { id: "task-done-4", epicId: "epic-todo", title: "Done task 4", status: "done", createdAt: 700, updatedAt: 4_000 },
        { id: "task-done-5", epicId: "epic-todo", title: "Done task 5", status: "done", createdAt: 800, updatedAt: 5_000 },
      ],
      subtasks: [],
      dependencies: [],
    });

    const boardState = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-todo",
    });

    expect(store.store.taskStatusFilter.done).toBe(false);
    expect(boardState.activeTaskGroups.map((group: { status: string; count: number }) => [group.status, group.count])).toEqual([
      ["todo", 1],
      ["in_progress", 1],
      ["blocked", 1],
    ]);
    expect(boardState.recentlyDoneTasks).toMatchObject({
      totalCount: 5,
      visibleCount: 4,
      hiddenCount: 1,
      limit: 4,
      hasMore: true,
    });
    expect(boardState.recentlyDoneTasks.items.map((task: { id: string }) => task.id)).toEqual([
      "task-done-5",
      "task-done-4",
      "task-done-3",
      "task-done-2",
    ]);
  });

  test("recently done task review state respects selected epic scope and load-more limits", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1", status: "todo" },
        { id: "epic-2", title: "Epic 2", status: "todo" },
      ],
      tasks: [
        { id: "task-1", epicId: "epic-1", title: "Done task 1", status: "done", createdAt: 100, updatedAt: 100 },
        { id: "task-2", epicId: "epic-1", title: "Done task 2", status: "done", createdAt: 200, updatedAt: 200 },
        { id: "task-3", epicId: "epic-2", title: "Done task 3", status: "done", createdAt: 300, updatedAt: 300 },
      ],
      subtasks: [],
      dependencies: [],
    });

    const firstEpicState = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      doneTaskLimit: 1,
    });

    expect(firstEpicState.recentlyDoneTasks).toMatchObject({
      totalCount: 2,
      visibleCount: 1,
      hiddenCount: 1,
      limit: 1,
      hasMore: true,
    });
    expect(firstEpicState.recentlyDoneTasks.items.map((task: { id: string }) => task.id)).toEqual(["task-2"]);

    const secondEpicState = store.syncState({
      selectedEpicId: "epic-2",
      doneTaskLimit: 4,
    });

    expect(secondEpicState.recentlyDoneTasks).toMatchObject({
      totalCount: 1,
      visibleCount: 1,
      hiddenCount: 0,
      limit: 4,
      hasMore: false,
    });
    expect(secondEpicState.recentlyDoneTasks.items.map((task: { id: string }) => task.id)).toEqual(["task-3"]);
  });

  test("search reveals completed matches beyond recently done review caps", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-done-1", title: "Archived release match 1", status: "done", createdAt: 100, updatedAt: 100 },
        { id: "epic-done-2", title: "Archived release match 2", status: "done", createdAt: 200, updatedAt: 200 },
        { id: "epic-done-3", title: "Archived release match 3", status: "done", createdAt: 300, updatedAt: 300 },
      ],
      tasks: [
        { id: "task-done-1", epicId: "epic-done-1", title: "Archived release task 1", status: "done", createdAt: 100, updatedAt: 100 },
        { id: "task-done-2", epicId: "epic-done-1", title: "Archived release task 2", status: "done", createdAt: 200, updatedAt: 200 },
        { id: "task-done-3", epicId: "epic-done-1", title: "Archived release task 3", status: "done", createdAt: 300, updatedAt: 300 },
      ],
      subtasks: [],
      dependencies: [],
    });

    const detail = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-done-1",
      search: "archived release task",
      doneTaskLimit: 1,
    });

    expect(detail.visibleTasks.map((task: { id: string }) => task.id)).toEqual([
      "task-done-1",
      "task-done-2",
      "task-done-3",
    ]);
    expect(detail.recentlyDoneTasks).toMatchObject({
      totalCount: 3,
      visibleCount: 3,
      hiddenCount: 0,
      limit: 1,
      hasMore: false,
    });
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
