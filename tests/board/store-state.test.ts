import { afterEach, describe, expect, mock, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createStore } from "../../src/board/assets/state/store.js";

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
  test("orders visible epics newest-first with deterministic ties", () => {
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

    expect(store.getBoardState().visibleEpics.map((epic: { id: string }) => epic.id)).toEqual([
      "epic-a",
      "epic-b",
      "epic-c",
      "epic-z",
    ]);

    const searched = store.syncState({ search: "newest" });

    expect(searched.visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-a", "epic-b"]);
  });

  test("overview search matches epic, task, and subtask content", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-title-uuid", title: "Payments roadmap", description: "Quarterly planning" },
        { id: "epic-task", title: "Operations", description: "Backoffice work" },
        { id: "epic-subtask", title: "Support", description: "Inbox cleanup" },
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

    expect(store.syncState({ search: "payments" }).visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-title-uuid"]);
    expect(store.syncState({ search: "epic-title-uuid" }).visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-title-uuid"]);
    expect(store.syncState({ search: "red button rollback" }).visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-task"]);
    expect(store.syncState({ search: "customer repro" }).visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-subtask"]);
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
    expect(store.getState().selectedTaskId).toBeNull();
    expect(store.getState().selectedSubtaskId).toBeNull();
  });

  test("canonicalizes conflicting selectedEpicId to the selected task owner", () => {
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

    expect(reconciled.selectedEpicId).toBe("epic-1");
    expect(reconciled.selectedTaskId).toBe("task-1");
    expect(reconciled.selectedTask).toMatchObject({
      id: "task-1",
      epicId: "epic-1",
    });
    expect(store.getState()).toMatchObject({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
    });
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
    expect(store.getState().theme).toBe("dark");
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

    const boardState = store.getBoardState();

    expect(boardState.visibleEpics).toHaveLength(2);
    expect(Number.isFinite(store.getSnapshot().epics[0]?.createdAt)).toBeTrue();
    expect(Number.isFinite(store.getSnapshot().tasks[0]?.updatedAt)).toBeTrue();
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
          dependencyIds: [],
          dependentIds: [],
          searchText: "stale search text",
        },
      ],
      deletedDependencyIds: ["dep-1"],
    });

    const snapshot = store.getSnapshot();
    expect(snapshot.subtasks[0]).toEqual(expect.objectContaining({
      id: "subtask-1",
      title: "Fresh title",
      blockedBy: [],
      dependencyIds: [],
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

    const snapshot = store.getSnapshot();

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

    expect(store.getState().taskModalOpen).toBe(false);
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
    expect(written.selectedTaskId).toBe("task-1");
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
    expect(store.getState().taskModalOpen).toBe(true);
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

  test("getBoardState reflects an epic-status-filter toggle without waiting for the hour bucket", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-todo", title: "Pending epic", status: "todo", createdAt: 100, updatedAt: 100 },
        { id: "epic-blocked", title: "Blocked epic", status: "blocked", createdAt: 200, updatedAt: 200 },
      ],
      tasks: [],
      subtasks: [],
      dependencies: [],
    });

    // Default filter shows todo + blocked + in_progress.
    const initial = store.getBoardState();
    expect(initial.visibleEpics.map((epic: { id: string }) => epic.id).sort()).toEqual([
      "epic-blocked",
      "epic-todo",
    ]);

    // Direct mutation of store.epicStatusFilter (simulating a filter toggle)
    // followed by a memo invalidation must take effect immediately, even
    // though Date.now()'s hour bucket has not advanced.
    store.store.epicStatusFilter = {
      ...store.store.epicStatusFilter,
      blocked: false,
    };
    store.invalidateBoardStateMemo();

    const filtered = store.getBoardState();
    expect(filtered).not.toBe(initial);
    expect(filtered.visibleEpics.map((epic: { id: string }) => epic.id)).toEqual(["epic-todo"]);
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

    expect(store.getState().epicStatusFilter.done).toBe(false);
    expect(store.getState().taskStatusFilter.done).toBe(false);
    expect(boardState.activeEpicGroups.map((group: { status: string; count: number }) => [group.status, group.count])).toEqual([
      ["todo", 1],
      ["blocked", 1],
      ["in_progress", 1],
    ]);
    expect(boardState.activeTaskGroups.map((group: { status: string; count: number }) => [group.status, group.count])).toEqual([
      ["todo", 1],
      ["blocked", 1],
      ["in_progress", 1],
    ]);
    expect(boardState.recentlyDoneEpics).toMatchObject({
      totalCount: 5,
      visibleCount: 4,
      hiddenCount: 1,
      limit: 4,
      hasMore: true,
    });
    expect(boardState.recentlyDoneEpics.items.map((epic: { id: string }) => epic.id)).toEqual([
      "epic-done-5",
      "epic-done-4",
      "epic-done-3",
      "epic-done-2",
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

  test("load more limits persist and reveal additional completed epics", () => {
    const storage = createMockStorage();
    globalThis.localStorage = storage as Storage;

    const snapshot = {
      epics: Array.from({ length: 6 }, (_, index) => ({
        id: `epic-done-${index + 1}`,
        title: `Done epic ${index + 1}`,
        status: "done",
        createdAt: index + 1,
        updatedAt: index + 1,
      })),
      tasks: [],
      subtasks: [],
      dependencies: [],
    };
    const store = createStore(snapshot);

    expect(store.getBoardState().recentlyDoneEpics).toMatchObject({
      totalCount: 6,
      visibleCount: 4,
      hiddenCount: 2,
      limit: 4,
      hasMore: true,
    });

    const expanded = store.syncState({ doneEpicLimit: 8 });

    expect(expanded.recentlyDoneEpics).toMatchObject({
      totalCount: 6,
      visibleCount: 6,
      hiddenCount: 0,
      limit: 8,
      hasMore: false,
    });

    store.persist();
    const restored = createStore(snapshot);

    expect(restored.getBoardState().recentlyDoneEpics).toMatchObject({
      totalCount: 6,
      visibleCount: 6,
      hiddenCount: 0,
      limit: 8,
      hasMore: false,
    });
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

    const overview = store.syncState({
      search: "archived release",
      doneEpicLimit: 1,
      doneTaskLimit: 1,
    });

    expect(overview.visibleEpics.map((epic: { id: string }) => epic.id)).toEqual([
      "epic-done-3",
      "epic-done-2",
      "epic-done-1",
    ]);
    expect(overview.recentlyDoneEpics).toMatchObject({
      totalCount: 3,
      visibleCount: 3,
      hiddenCount: 0,
      limit: 1,
      hasMore: false,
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

  test("search scope copy distinguishes no active matches from completed matches", () => {
    globalThis.localStorage = createMockStorage() as Storage;

    const store = createStore({
      epics: [
        { id: "epic-done", title: "Archived migration", status: "done", createdAt: 100, updatedAt: 100 },
      ],
      tasks: [
        { id: "task-done", epicId: "epic-done", title: "Archived migration task", status: "done", createdAt: 100, updatedAt: 100 },
      ],
      subtasks: [],
      dependencies: [],
    });

    const overview = store.syncState({ search: "archived migration" });

    expect(overview.searchScope).toMatchObject({
      kind: "overview_search",
      placeholder: "Search epics, tasks, subtasks, descriptions, UUIDs\u2026",
      detail: "No active epic matches. 1 completed match shown below.",
    });

    const detail = store.syncState({
      screen: "tasks",
      selectedEpicId: "epic-done",
      search: "archived migration task",
    });

    expect(detail.searchScope).toMatchObject({
      kind: "epic_search",
      placeholder: "Search tasks in Archived migration\u2026",
      detail: "No active task matches. 1 completed match shown below.",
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

    const snapshot = store.getSnapshot();

    expect(snapshot.tasks).toEqual([
      expect.objectContaining({ id: "task-1", owner: "zoe", status: "in_progress" }),
    ]);
    expect(snapshot.subtasks).toEqual([
      expect.objectContaining({ id: "subtask-1", owner: null, status: "done" }),
    ]);
    expect(snapshot.dependencies).toEqual([]);
  });
});
