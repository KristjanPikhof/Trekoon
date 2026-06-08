import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createEpicsOverview } from "../../src/board/assets/components/EpicsOverview.js";

function createMockContainer() {
  let html = "";

  const container = {} as HTMLElement & { innerHTML: string };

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

describe("epics overview copy affordance", () => {
  test("renders copied row state with inline svg icon", () => {
    const { container, getHtml } = createMockContainer();
    const overview = createEpicsOverview().mount(container);

    overview.update({
      visibleEpics: [
        {
          id: "epic-1",
          title: "Ship copy flow",
          description: "Refine copied state",
          status: "todo",
          updatedAt: 123,
          taskIds: [],
          counts: { blocked: 0, done: 0, in_progress: 0 },
        },
      ],
      selectedEpicId: null,
      activeEpicGroups: [
        {
          status: "todo",
          count: 1,
          items: [
            {
              id: "epic-1",
              title: "Ship copy flow",
              description: "Refine copied state",
              status: "todo",
              updatedAt: 123,
              taskIds: [],
              counts: { blocked: 0, done: 0, in_progress: 0 },
            },
          ],
        },
      ],
      recentlyDoneEpics: {
        items: [],
        totalCount: 0,
        visibleCount: 0,
        hiddenCount: 0,
        limit: 4,
        hasMore: false,
      },
      searchScope: { kind: "overview", detail: "1 epic total" },
      store: {
        snapshot: { epics: [], tasks: [] },
        isMutating: false,
        copyFeedback: { epicId: "epic-1" },
      },
    });

    const html = getHtml();
    expect(html).toContain('data-copy-epic-id="epic-1"');
    expect(html).toContain("board-copy-btn--icon");
    expect(html).toContain("board-copy-btn--epic-row");
    expect(html).toContain("board-copy-btn--active");
    expect(html).toContain("board-inline-icon board-inline-icon--sm");
    expect(html).not.toContain("content_copy");
    expect(html).not.toContain('inline-flex items-center gap-1 rounded-full border border-[var(--board-border)] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[var(--board-text-muted)]">epic-1');
  });

  test("renders active sections in human review order before recently done", () => {
    const { container, getHtml } = createMockContainer();
    const overview = createEpicsOverview().mount(container);

    overview.update({
      visibleEpics: [],
      selectedEpicId: null,
      activeEpicGroups: [
        { status: "blocked", count: 1, items: [epic("epic-blocked", "Blocked release", "blocked", 300)] },
        { status: "todo", count: 1, items: [epic("epic-todo", "Plan release", "todo", 100)] },
        { status: "in_progress", count: 1, items: [epic("epic-progress", "Build release", "in_progress", 200)] },
      ],
      recentlyDoneEpics: {
        items: [
          epic("epic-done-5", "Done 5", "done", 500),
          epic("epic-done-4", "Done 4", "done", 400),
          epic("epic-done-3", "Done 3", "done", 300),
          epic("epic-done-2", "Done 2", "done", 200),
        ],
        totalCount: 46,
        visibleCount: 4,
        hiddenCount: 42,
        limit: 4,
        hasMore: true,
      },
      searchScope: { kind: "overview", detail: "6 epics total" },
      store: {
        snapshot: { epics: [], tasks: [] },
        isMutating: false,
        copyFeedback: null,
      },
    });

    const html = getHtml();
    expect(html.indexOf("overview-section-todo")).toBeLessThan(html.indexOf("overview-section-in_progress"));
    expect(html.indexOf("overview-section-in_progress")).toBeLessThan(html.indexOf("overview-section-blocked"));
    expect(html.indexOf("overview-section-blocked")).toBeLessThan(html.indexOf("overview-section-recently-done"));
    expect(html).toContain('data-load-more-done-epics');
    expect(html).toContain("Load more");
    expect(html).toContain("42 more");
    expect(html).not.toContain("42 mores");
  });

  test("disables recently done load more while the board is mutating", () => {
    const { container, getHtml } = createMockContainer();
    const overview = createEpicsOverview().mount(container);

    overview.update({
      visibleEpics: [],
      selectedEpicId: null,
      activeEpicGroups: [],
      recentlyDoneEpics: {
        items: [epic("epic-done", "Done", "done", 400)],
        totalCount: 2,
        visibleCount: 1,
        hiddenCount: 1,
        limit: 1,
        hasMore: true,
      },
      searchScope: { kind: "overview", detail: "2 epics total" },
      store: {
        snapshot: { epics: [], tasks: [] },
        isMutating: true,
        copyFeedback: null,
      },
    });

    expect(getHtml()).toContain("data-load-more-done-epics disabled");
  });

  test("renders compact empty active sections without all-data empty copy", () => {
    const { container, getHtml } = createMockContainer();
    const overview = createEpicsOverview().mount(container);

    overview.update({
      visibleEpics: [],
      selectedEpicId: null,
      activeEpicGroups: [
        { status: "todo", count: 0, items: [] },
        { status: "in_progress", count: 0, items: [] },
        { status: "blocked", count: 0, items: [] },
      ],
      recentlyDoneEpics: {
        items: [epic("epic-done", "Completed migration", "done", 400)],
        totalCount: 1,
        visibleCount: 1,
        hiddenCount: 0,
        limit: 4,
        hasMore: false,
      },
      searchScope: {
        kind: "overview_search",
        detail: "No active epic matches. 1 completed match shown below.",
      },
      store: {
        snapshot: { epics: [], tasks: [] },
        isMutating: false,
        copyFeedback: null,
      },
    });

    const html = getHtml();
    expect(html).toContain("Other active sections and recently done work may still have matches.");
    expect(html).toContain("No active epic matches. 1 completed match shown below.");
    expect(html).toContain("Completed migration");
    expect(html).not.toContain("No matching epics");
    expect(html).not.toContain("publish more work to the board");
  });

  test("styles row open action as a compact rounded control", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");
    const actionRule = cssSource.match(/\.board-epic-row__action\s*\{[^}]+\}/)?.[0] ?? "";

    expect(actionRule).toContain("min-height: 32px;");
    expect(actionRule).toContain("padding: 0 11px;");
    expect(actionRule).toContain("border-radius: 9px;");
    expect(actionRule).toContain("background: color-mix");
    expect(actionRule).not.toContain("border: 0;");
    expect(actionRule).not.toContain("background: transparent;");
  });

  test("keeps overview copy buttons large enough for touch", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");
    const copyRule = cssSource.match(/\.board-copy-btn--epic-row\s*\{[^}]+\}/)?.[0] ?? "";

    expect(copyRule).toContain("min-height: 32px;");
    expect(copyRule).toContain("width: 32px;");
    expect(copyRule).toContain("background: color-mix");
    expect(copyRule).not.toContain("background: transparent;");
    expect(cssSource).toContain("min-height: 34px;\n    width: 34px;");
  });
});

function epic(id: string, title: string, status: string, updatedAt: number) {
  return {
    id,
    title,
    description: "",
    status,
    updatedAt,
    taskIds: [],
    counts: { blocked: 0, done: 0, in_progress: 0 },
  };
}
