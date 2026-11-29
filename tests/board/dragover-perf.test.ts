import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createStore } from "../../src/board/assets/state/store.js";

function createSnapshot() {
  return {
    epics: [
      {
        id: "epic-1",
        title: "Test epic",
        description: "",
        status: "in_progress",
        createdAt: 100,
        updatedAt: 100,
      },
    ],
    tasks: [
      {
        id: "task-1",
        epicId: "epic-1",
        title: "Task A",
        description: "",
        status: "todo",
        createdAt: 200,
        updatedAt: 200,
      },
    ],
    subtasks: [],
    dependencies: [],
  };
}

function makeActions(model: ReturnType<typeof createStore>, rerender: () => void) {
  return createBoardActions({
    model,
    api: {
      addDependency() {},
      cascadeEpicStatus() {},
      createSubtask() {},
      deleteSubtask() {},
      patchEpic() {},
      patchSubtask() {},
      patchTask() {},
      removeDependency() {},
    },
    rerender,
    normalizeSnapshot(snapshot: unknown) {
      return snapshot;
    },
    normalizeStatus(status: string) {
      return status;
    },
    applyTheme() {},
    closeTopmostDisclosure() {
      return false;
    },
    dismissSearch() {
      return false;
    },
    hasOpenOverlay() {
      return false;
    },
    closeActiveOverlay() {},
    focusSearch() {},
    focusTaskDetail() {},
    searchFocusKeys: new Set(["/"]),
  });
}

describe("drag feedback", () => {
  test("changing lanes preserves the browser drag source and caches the hint for later renders", () => {
    const model = createStore(createSnapshot());
    let renderCount = 0;
    const actions = makeActions(model, () => { renderCount++; });

    actions.setDragFeedback({ targetStatus: "in_progress", kind: "valid" });
    const first = model.getBoardState();
    for (let i = 0; i < 25; i++) {
      actions.setDragFeedback({ targetStatus: "in_progress", kind: "valid" });
    }
    expect(model.getBoardState()).toBe(first);
    actions.setDragFeedback({ targetStatus: "todo", kind: "invalid" });
    expect(model.getBoardState()).not.toBe(first);
    expect(model.store.dragFeedback).toEqual({ targetStatus: "todo", kind: "invalid" });
    actions.setDragFeedback(null);
    expect(model.store.dragFeedback).toBeNull();
    expect(renderCount).toBe(0);
  });
});
