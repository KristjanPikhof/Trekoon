import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createWorkspace } from "../../src/board/assets/components/Workspace.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { taskNavigation } from "../../src/board/assets/components/TaskModal.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createTaskFollow } from "../../src/board/assets/runtime/task-follow.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createStore } from "../../src/board/assets/state/store.js";

function sample(review = { required: true, decision: "approve", reviewer: "Quinn" }) {
  const cases = [
    ["reopened", "Save pupil work, offline", "Two checks failed", "Ari"],
    ["paused", "Grade the work", "Fix pupil work first", "Bea"],
    ["returned", "Restore notes, comments", "Include earlier notes", "Cam"],
    ["review", "Print results", null, "Dee"],
    ["assigned", "Compare results", null, "Eli"],
    ["accepted", "Deliver forms", null, "Ari"],
    ["accepted", "Add forms", null, "Ari"],
    ...Array.from({ length: 5 }, (_, i) => ["blocked", "Wait " + i, null, null]),
  ];
  const tasks = cases.map(([, title], i) => ({ id: "t" + i, title, epicId: "e", status: "todo" }));
  const progress = { phase: "current", total: tasks.length, completed: 2, tasks: Object.fromEntries(
    cases.map(([state, , reason, owner], i) => ["t" + i, {
      state, reason, owner, updatedAt: 100 + i, unfinishedPrerequisiteIds: state === "blocked" ? ["t0", "t2"] : [],
    }]),
  ) };
  const pilot = { tasks: tasks.map(task => ({ id: task.id, review })) };
  const model = createStore({ epics: [{ id: "e", title: "School", pilot, progress }], tasks });
  model.syncState({ screen: "tasks", selectedEpicId: "e" });
  model.store.changedTaskIds.add("t4");
  model.invalidateBoardStateMemo();
  const actions = createBoardActions({ model, rerender() {} });
  const container = { innerHTML: "", querySelectorAll: () => [] };
  const workspace = createWorkspace().mount(container);
  function html(view: string) {
    actions.setView(view);
    workspace.update({ ...model.getBoardState(), store: model.store });
    return container.innerHTML;
  }
  function compare() {
    const ids = (view: string) => Array.from(html(view).matchAll(/data-task-id="([^"]+)"/g), match => match[1]);
    const board = ids("kanban");
    expect(ids("list")).toEqual(board);
    const { visibleTasks } = model.getBoardState();
    expect(visibleTasks.map((task: { id: string }) => task.id)).toEqual(board);
    for (const [index, id] of board.entries()) {
      expect(taskNavigation({ id }, visibleTasks)).toEqual({
        previous: board[index - 1], next: board[index + 1], position: `Task ${index + 1} of ${board.length}`,
      });
    }
    expect(model.getBoardState().selectedEpic.progress).toMatchObject({ completed: 2, total: 12 });
    return board;
  }
  return { model, actions, html, compare };
}

describe("shared Board and List", () => {
  test("orders tasks by workflow and keeps Ready and Assigned visible within To do", () => {
    const { model, actions, html, compare } = sample();
    const epic = model.getBoardState().selectedEpic;
    const { tasks } = epic.progress;
    model.applySnapshotDelta({ epics: [{ ...epic, progress: { ...epic.progress, tasks: {
      ...tasks, t7: { state: "ready", updatedAt: 107 }, t8: { state: "active", updatedAt: 108 },
    } } }] });
    expect(compare()).toHaveLength(12);
    expect(model.getBoardState().taskGroups.map((group: { label: string }) => group.label)).toEqual([
      "To do", "In progress", "In review", "Needs attention", "Waiting", "Accepted",
    ]);
    for (const view of ["kanban", "list"]) {
      const text = html(view);
      expect(text).toContain('aria-label="To do"');
      expect(text).not.toContain('value="draft"');
      for (const label of ["Ready", "Assigned"]) expect(text).toContain(`class="task-tag">${label}<`);
    }
    actions.setBoardOption("filter", "todo");
    expect(compare()).toEqual(["t7", "t4"]);
    actions.setBoardOption("group", "detailed");
    expect(html("kanban")).toContain('aria-label="Ready"');
    expect(html("list")).toContain('aria-label="Assigned"');
    actions.setBoardOption("filter", "assigned");
    expect(compare()).toEqual(["t4"]);
  });

  test("shows distinct stopped states, reasons and each prerequisite as a separate unit", () => {
    const { html, compare } = sample();
    expect(compare()).toHaveLength(12);
    for (const view of ["kanban", "list"]) {
      const text = html(view);
      expect(text).toContain('aria-label="Needs attention"');
      expect(text).toContain('class="task-count">3<');
      expect(text).toContain('class="task-count">5<');
      for (const label of ["Reopened", "Paused", "Returned", "Two checks failed", "Fix pupil work first",
        "Include earlier notes", "Reviewer approved · Lead decides", "Changed", "Unassigned"]) expect(text).toContain(">" + label + "<");
      expect(text.match(/class="task-dependency"/g)).toHaveLength(10);
      expect(text).toContain("<span>Save pupil work, offline</span>");
      expect(text).toContain("<span>Restore notes, comments</span>");
      for (const forbidden of ["data-draggable-task", "data-drop-status", "data-epic-status-form", "data-view="]) expect(text).not.toContain(forbidden);
    }
    expect(sample({ required: false, decision: "", reviewer: "Quinn" }).html("list")).toContain("Reviewer · Quinn");
    expect(sample({ required: true, decision: "", reviewer: "" }).html("kanban")).toContain("Lead assigns reviewer");
  });

  test("shares sorting, search, filters, visibility and collapsed groups with keyboard navigation", () => {
    const { actions, model, compare, html } = sample();
    expect(compare().filter(id => id === "t5" || id === "t6")).toEqual(["t6", "t5"]);
    actions.setBoardOption("sort", "plan");
    expect(compare().filter(id => id === "t5" || id === "t6")).toEqual(["t5", "t6"]);
    actions.setBoardOption("sort", "title");
    actions.setBoardOption("group", "assignee");
    expect(compare().slice(0, 3)).toEqual(["t6", "t5", "t0"]);
    actions.toggleBoardGroup("assignee:Ari");
    expect(compare()).toHaveLength(9);
    actions.toggleBoardGroup("assignee:Ari");
    actions.setBoardOption("hideAccepted", true);
    expect(compare()).toHaveLength(10);
    actions.setBoardOption("hideAccepted", false);
    expect(compare()).toHaveLength(12);
    actions.setBoardOption("filter", "changed");
    expect(compare()).toEqual(["t4"]);
    model.syncState({ search: "missing" });
    expect(compare()).toEqual([]);
    expect(html("kanban")).toContain("Show all tasks");
    actions.resetTaskFilter();
    model.syncState({ search: "ari" });
    expect(compare()).toEqual(["t6", "t5", "t0"]);
    actions.setBoardOption("filter", "needs");
    expect(compare()).toEqual(["t0"]);
  });

  test("counts only matching interruptions, including collapsed cards, across groupings", () => {
    const { actions, html, model } = sample();
    actions.toggleBoardGroup("status:needs");
    for (const group of ["status", "detailed", "assignee"]) {
      actions.setBoardOption("group", group);
      expect(html("kanban")).toContain("Needs attention (3)");
      expect(html("list")).not.toContain("data-jump-attention");
    }
    actions.setBoardOption("filter", "paused");
    expect(html("kanban")).toContain("Needs attention (1)");
    model.syncState({ search: "no match" });
    expect(html("kanban")).not.toContain("data-jump-attention");
  });

  test("Needs attention expands and focuses only groups matching the pending search", () => {
    const { actions, model } = sample();
    actions.setBoardOption("group", "detailed");
    actions.toggleBoardGroup("detailed:reopened");
    actions.toggleBoardGroup("detailed:paused");
    const focused: string[] = [];
    const workspace = createWorkspace().mount({
      querySelector: (selector: string) => ({ focus() { focused.push(selector); }, scrollIntoView() {} }),
    });
    const css = Object.getOwnPropertyDescriptor(globalThis, "CSS");
    try {
      Object.assign(globalThis, { CSS: { escape: String } });
      actions.updateSearch("Grade the work");
      workspace.jumpToAttention(model, actions);
      expect(model.store.boardOptions.collapsed).toEqual(["detailed:reopened"]);
      const missingCard = createWorkspace().mount({ querySelector: () => null });
      expect(() => missingCard.jumpToAttention(model, actions)).not.toThrow();
      actions.updateSearch("missing");
      workspace.jumpToAttention(model, actions);
      expect(focused).toEqual(['[data-task-id="t1"]']);
    } finally {
      if (css) Object.defineProperty(globalThis, "CSS", css);
      else Reflect.deleteProperty(globalThis, "CSS");
    }
  });

  test("explains only finished tasks that would otherwise match", () => {
    const { actions, html, model } = sample();
    actions.setBoardOption("hideAccepted", true);
    for (const view of ["kanban", "list"]) {
      model.syncState({ search: "forms" });
      expect(html(view)).toContain("2 accepted tasks are hidden.");
      expect(html(view)).toContain("Show Accepted tasks</button>");
      model.syncState({ search: "deliver forms" });
      expect(html(view)).toContain("1 accepted task is hidden.");
      model.syncState({ search: "absent" });
      expect(html(view)).toContain("No tasks match your search.");
    }
    model.syncState({ search: "" });
    actions.setBoardOption("filter", "ready");
    expect(html("list")).toContain("No tasks match this filter.");
  });

  test("distinguishes hidden Done tasks from an empty ordinary epic", () => {
    const model = createStore({ epics: [{ id: "e", title: "Notes" }],
      tasks: [{ id: "a", epicId: "e", title: "Write notes", status: "done" }] });
    model.syncState({ screen: "tasks", selectedEpicId: "e" });
    createBoardActions({ model, rerender() {} }).setBoardOption("hideAccepted", true);
    const container = { innerHTML: "", querySelectorAll: () => [] };
    const workspace = createWorkspace().mount(container);
    workspace.update({ ...model.getBoardState(), store: model.store });
    expect(container.innerHTML).toContain("Show Done tasks</button>");
    model.applySnapshotDelta({ deletedTaskIds: ["a"] });
    workspace.update({ ...model.getBoardState(), store: model.store });
    expect(container.innerHTML).toContain("No tasks in this epic.");
  });

  test("can reveal moved work without losing compatible search, sorting and group settings", () => {
    const { actions, model, compare } = sample();
    actions.setBoardOption("group", "assignee");
    actions.setBoardOption("sort", "title");
    actions.toggleBoardGroup("assignee:Ari");
    actions.toggleBoardGroup("assignee:Cam");
    actions.setBoardOption("hideAccepted", true);
    actions.setBoardOption("filter", "needs");
    model.syncState({ search: "forms" });
    expect(compare()).toEqual([]);
    actions.revealTask("t6");
    expect(compare()).toEqual(["t6", "t5"]);
    expect(model.store).toMatchObject({ search: "forms", boardOptions: {
      group: "assignee", sort: "title", collapsed: ["assignee:Cam"], hideAccepted: false, filter: "all",
    } });
    actions.revealTask("t0");
    expect(model.store.search).toBe("");
  });

  for (const view of ["kanban", "list"]) {
    test(`${view} follows only the task being read and restores its exact filters`, () => {
      const { model, actions } = sample();
      const follow = createTaskFollow(model);
      const options = { ...model.store.boardOptions, collapsed: ["status:accepted", "status:waiting"],
        filter: "needs", hideAccepted: true, sort: "title" };
      model.syncState({ view, search: "reopened", boardOptions: options });
      actions.selectTask("t0");
      follow.track(null, actions);
      for (const state of ["review", "returned", "accepted"]) {
        const epic = model.getBoardState().selectedEpic;
        const tasks = epic.progress.tasks;
        model.applySnapshotDelta({ epics: [{ ...epic, progress: { ...epic.progress,
          tasks: { ...tasks, t0: { ...tasks.t0, state } },
        } }] });
        expect(follow.track(null, actions)).toBeUndefined();
        expect(model.store).toMatchObject({ taskModalOpen: true, selectedTaskId: "t0", boardOptions: options });
      }
      actions.closeTask();
      expect(follow.track(null, actions)).toBe("t0");
      expect(model.store).toMatchObject({ search: "", view, taskModalOpen: false, selectedTaskId: null,
        boardOptions: { ...options, filter: "all", collapsed: ["status:waiting"], hideAccepted: false } });
      expect(model.getBoardState().visibleTasks).toContainEqual(model.getTaskById("t0"));
      actions.finishMove(true);
      expect(model.store).toMatchObject({ search: "reopened", view, boardOptions: options, move: null });
    });
  }

  test("removing the open task closes it without selecting a neighbor", () => {
    const { model, actions } = sample();
    actions.selectTask("t0");
    const { snapshot } = model.store;
    model.replaceSnapshot({ ...snapshot, tasks: snapshot.tasks.slice(1) });
    expect(model.getBoardState()).toMatchObject({ taskModalOpen: false, selectedTaskId: null });
  });

  test("a move cannot redirect focus from an unrelated task or open a dialog", () => {
    const { model, actions } = sample();
    const follow = createTaskFollow(model);
    const focused = { matches: () => true, dataset: { taskId: "t0" } };
    follow.track(focused, actions);
    for (const id of ["t1", "t0"]) {
      const epic = model.getBoardState().selectedEpic;
      const tasks = epic.progress.tasks;
      model.applySnapshotDelta({ epics: [{ ...epic, progress: { ...epic.progress,
        tasks: { ...tasks, [id]: { ...tasks[id], state: "accepted" } },
      } }] });
      expect(follow.track(focused, actions)).toBe(id === "t0" ? "t0" : undefined);
      expect(model.store).toMatchObject({ taskModalOpen: false, selectedTaskId: null });
    }
  });

  test("ordinary work retains its status edit, copy and drag permissions including empty targets", () => {
    const progress = { tasks: { b: { state: "blocked", unfinishedPrerequisiteIds: ["a"] } } };
    const model = createStore({ epics: [{ id: "e", title: "Notes", status: "in_progress", progress }],
      tasks: [{ id: "a", epicId: "e", title: "Write notes", status: "todo" },
        { id: "b", epicId: "e", title: "Share notes", status: "todo" }] });
    const state = model.syncState({ screen: "tasks", selectedEpicId: "e" });
    const container = { innerHTML: "" };
    model.store.copyFeedback = { epicId: "e" };
    createWorkspace().mount(container).update({ ...state, store: model.store });
    expect(state.taskGroups.map((group: { status: string }) => group.status)).toEqual(["todo", "in_progress", "blocked", "waiting", "done"]);
    expect(container.innerHTML).not.toContain('data-drop-status="waiting"');
    for (const control of ["data-epic-status-form", "data-copy-epic-id", "Copied", "data-draggable-task",
      'data-drop-status="in_progress"', "No tasks", 'data-pane="plan"', "Customize"]) expect(container.innerHTML).toContain(control);
  });
});
