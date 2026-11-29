import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createWorkspace } from "../../src/board/assets/components/Workspace.js";

function createMockContainer() {
  let html = "";

  const container = {
    querySelectorAll() {
      return [];
    },
  } as unknown as HTMLElement & { innerHTML: string };

  Object.defineProperty(container, "innerHTML", {
    get() {
      return html;
    },
    set(value: string) {
      html = value;
    },
  });

  return {
    container,
    getHtml() {
      return html;
    },
  };
}

describe("workspace epic selector", () => {
  test("renders epic options newest-first", () => {
    const { container, getHtml } = createMockContainer();
    const workspace = createWorkspace().mount(container);

    workspace.update({
      selectedEpic: {
        id: "epic-middle",
        title: "Middle epic",
        description: "",
        status: "todo",
      },
      selectedTask: null,
      snapshotEpics: [
        { id: "epic-older", title: "Older epic", createdAt: 100 },
        { id: "epic-newest", title: "Newest epic", createdAt: 300 },
        { id: "epic-middle", title: "Middle epic", createdAt: 200 },
      ],
      store: {
        copyFeedback: null,
        notesPanelOpen: false,
        isMutating: false,
        selectedEpicId: "epic-middle",
        view: "kanban",
      },
      activeTaskGroups: [],
      activeTasks: [],
      recentlyDoneTasks: { totalCount: 0 },
    });

    const html = getHtml();
    const epicSelectMarkup = html.match(/<select[^>]*id="board-epic-select"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? "";
    const optionValues = [...epicSelectMarkup.matchAll(/<option value="([^"]+)"/g)].map((match) => match[1]);

    expect(optionValues).toEqual([
      "epic-newest",
      "epic-older",
    ]);
  });

  test("shows copied state in the workspace header without ligature text", () => {
    const { container, getHtml } = createMockContainer();
    const workspace = createWorkspace().mount(container);

    workspace.update({
      selectedEpic: {
        id: "epic-middle",
        title: "Middle epic",
        description: "Some notes",
        status: "todo",
      },
      selectedTask: null,
      snapshotEpics: [
        { id: "epic-middle", title: "Middle epic", createdAt: 200 },
      ],
      store: {
        copyFeedback: { epicId: "epic-middle" },
        notesPanelOpen: false,
        isMutating: false,
        selectedEpicId: "epic-middle",
        view: "kanban",
      },
      activeTaskGroups: [],
      activeTasks: [],
      recentlyDoneTasks: { totalCount: 0 },
    });

    const html = getHtml();
    expect(html).toContain("board-copy-btn board-copy-btn--active");
    expect(html).toContain("<span class=\"board-copy-btn__label\">Copied</span>");
    expect(html).not.toContain("content_copy");
    expect(html).toContain("<svg class=\"board-inline-icon");
  });
});

describe("workspace active lanes and recently done tasks", () => {
  const baseStore = {
    copyFeedback: null,
    notesPanelOpen: false,
    isMutating: false,
    selectedEpicId: "epic-1",
    view: "kanban",
    taskStatusFilter: { todo: true, blocked: true, in_progress: true, done: false },
    dragFeedback: null,
  };

  const activeTasks = [
    { id: "task-todo", title: "Todo task", status: "todo", description: "", subtasks: [], blockedBy: [], updatedAt: 1000 },
    { id: "task-progress", title: "Progress task", status: "in_progress", description: "", subtasks: [], blockedBy: [], updatedAt: 1000 },
    { id: "task-blocked", title: "Blocked task", status: "blocked", description: "", subtasks: [], blockedBy: [], updatedAt: 1000 },
  ];

  const doneTasks = Array.from({ length: 5 }, (_, index) => ({
    id: `task-done-${index + 1}`,
    title: `Done task ${index + 1}`,
    status: "done",
    description: "",
    subtasks: [],
    blockedBy: [],
    updatedAt: 5000 - index,
  }));

  function renderWorkspace(overrides = {}) {
    const { container, getHtml } = createMockContainer();
    const workspace = createWorkspace().mount(container);
    workspace.update({
      selectedEpic: {
        id: "epic-1",
        title: "Workspace epic",
        description: "",
        status: "in_progress",
        counts: { todo: 1, in_progress: 1, blocked: 1, done: 5 },
      },
      selectedTask: null,
      snapshotEpics: [{ id: "epic-1", title: "Workspace epic", createdAt: 100 }],
      store: baseStore,
      activeTasks,
      activeTaskGroups: [
        { status: "todo", items: [activeTasks[0]], count: 1 },
        { status: "in_progress", items: [activeTasks[1]], count: 1 },
        { status: "blocked", items: [activeTasks[2]], count: 1 },
      ],
      recentlyDoneTasks: {
        items: doneTasks.slice(0, 4),
        totalCount: 5,
        visibleCount: 4,
        hiddenCount: 1,
        limit: 4,
        hasMore: true,
      },
      ...overrides,
    });
    return getHtml();
  }

  test("renders active kanban lanes in human review order before recently done", () => {
    const html = renderWorkspace();

    const todoIndex = html.indexOf('aria-labelledby="column-todo"');
    const progressIndex = html.indexOf('aria-labelledby="column-in_progress"');
    const blockedIndex = html.indexOf('aria-labelledby="column-blocked"');
    const doneIndex = html.indexOf("Recently Done");

    expect(todoIndex).toBeGreaterThan(-1);
    expect(progressIndex).toBeGreaterThan(todoIndex);
    expect(blockedIndex).toBeGreaterThan(progressIndex);
    expect(doneIndex).toBeGreaterThan(blockedIndex);
    expect(html).not.toContain('aria-labelledby="column-done"');
  });

  test("shows four recently done tasks with load more despite default done filter", () => {
    const html = renderWorkspace();

    expect(html).toContain("4 of 5 completed tasks shown");
    expect(html).toContain("Done task 1");
    expect(html).toContain("Done task 4");
    expect(html).not.toContain("Done task 5");
    expect(html).toContain("data-load-more-done-tasks");
    expect(html).not.toContain("data-toggle-task-status-filter=\"done\"");
  });

  test("keeps copy ID visible without truncated UUID or unclear actions menu", () => {
    const html = renderWorkspace();

    expect(html).toContain("Copy ID");
    expect(html).toContain('data-copy-epic-id="epic-1"');
    expect(html).not.toContain("ID epic-1");
    expect(html).not.toContain("active /");
    expect(html).not.toContain("board-wh__actions-menu");
    expect(html).not.toContain(">Actions<");
    expect(html).not.toContain("data-bulk-status-form");
  });

  test("keeps rows view load-more in an explicit third row", () => {
    const html = renderWorkspace({
      store: { ...baseStore, view: "list" },
    });
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");

    expect(html).toContain("board-list board-list--dense");
    expect(html).toContain("data-load-more-done-tasks");
    expect(cssSource).toContain(".board-list--dense");
    expect(cssSource).toContain("grid-template-rows: auto auto auto;");
  });

  test("applies active status filters in rows view", () => {
    const html = renderWorkspace({
      store: {
        ...baseStore,
        view: "list",
        taskStatusFilter: { todo: false, blocked: true, in_progress: false, done: false },
      },
    });

    expect(html).not.toContain('data-task-id="task-todo"');
    expect(html).not.toContain('data-task-id="task-progress"');
    expect(html).toContain('data-task-id="task-blocked"');
  });

  test("shows an in-content reset when all active lanes are hidden", () => {
    const html = renderWorkspace({
      store: {
        ...baseStore,
        taskStatusFilter: { todo: false, blocked: false, in_progress: false, done: false },
      },
    });

    expect(html).toContain("board-kanban-empty");
    expect(html).toContain("No lanes selected");
    expect(html).toContain("data-reset-task-filter");
    expect(html).toContain("Reset filters");
  });

  test("keeps desktop workspace view tabs aligned with adjacent controls", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");
    const tabRule = cssSource.match(/\.board-view-switch__tab\s*\{[^}]+\}/)?.[0] ?? "";

    expect(tabRule).toContain("min-height: 34px;");
    expect(tabRule).toContain("border-radius: 8px;");
  });

  test("keeps mobile workspace controls before content with larger hit targets", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");

    expect(cssSource).toContain(".board-wh__row-2 {\n    order: 2;");
    expect(cssSource).toContain(".board-layout--workspace .board-content {\n    order: 4;");
    expect(cssSource).toContain(".board-view-switch__tab {\n    min-height: 40px;");
    expect(cssSource).toContain(".board-wh__row-2 .board-copy-btn");
    expect(cssSource).toContain("min-height: 40px;");
  });
});
