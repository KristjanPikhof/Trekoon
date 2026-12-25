import { expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderConversationFeed } from "../../src/board/assets/components/ConversationFeed.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { newestUnseenEntry } from "../../src/board/assets/components/ConversationThread.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createTaskModal } from "../../src/board/assets/components/TaskModal.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { rememberParagraph } from "../../src/board/assets/runtime/reading.js";

test("losing the instruction form preserves a paragraph beyond the new scroll limit", () => {
  let top = 300;
  let height = 973;
  const style = { paddingBottom: "" };
  const paragraph = {
    closest: () => paragraph,
    matches: () => true,
    hasAttribute: () => true,
    getAttribute: () => "1-result",
    getBoundingClientRect: () => ({ top: 540 - top, bottom: 560 - top, height: 20 }),
  };
  const view = {
    style, clientHeight: 500,
    contains: (node: unknown) => node === paragraph,
    get scrollHeight() { return height + (parseFloat(style.paddingBottom) || 0); },
    get scrollTop() { return top; },
    set scrollTop(value: number) { top = Math.min(value, this.scrollHeight - this.clientHeight); },
    getBoundingClientRect: () => ({ top: 0, bottom: 500, height: 500, left: 0, width: 400 }),
    querySelectorAll: () => [paragraph],
    querySelector: () => paragraph,
  };
  const globals = {
    window: { getSelection: () => null }, document: { elementFromPoint: () => paragraph },
    CSS: { escape: String }, getComputedStyle: () => ({ paddingBottom: "0px" }),
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globalThis, globals);
    const restore = rememberParagraph(view);
    height -= 191;
    view.scrollTop = top;
    expect(top).toBe(282);
    restore();
    expect(top).toBe(300);
    expect(style.paddingBottom).toBe("18px");

    view.scrollTop = 100;
    rememberParagraph(view)();
    expect(style.paddingBottom).toBe("");
    expect(top).toBe(100);
  } finally {
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("matching checks keep distinct reading anchors and Clear search keeps its focus key", () => {
  const scope = { epic: { id: "epic" }, snapshot: { tasks: [] } };
  const checks = { print: "Same evidence", layout: "Same evidence" };
  const activity = ["first", "second"].map((id, createdAt) => ({
    id, createdAt, checks, status: "accept", reason: "Same evidence",
  }));
  const html = renderConversationFeed(scope, { activity, messages: [] }, { activitySearch: "passed" });
  expect(html).toContain('data-thread-link="clear-search" data-clear-activity-search');
  const keys = [...html.matchAll(/<dd [^>]*data-reading-key="([^"]+)"/gu)].map(match => match[1]);
  expect(new Set(keys)).toEqual(new Set(["first:print", "first:layout", "second:print", "second:layout"]));
});

test("New updates follows the newest unseen result in either feed order", () => {
  const seen = new Set(["old"]);
  const old = { dataset: { eventId: "old" } };
  const comment = { dataset: { messageId: "comment" } };
  const accepted = { dataset: { eventId: "accepted" } };
  expect(newestUnseenEntry([old, accepted, comment], seen, null)).toBe(accepted);
  expect(newestUnseenEntry([old, comment, accepted], seen, { id: "task" })).toBe(accepted);
  expect(newestUnseenEntry([comment, old], seen, null)).toBe(comment);
  expect(newestUnseenEntry([old], seen, null)).toBeUndefined();
});

test.each(["gap", "overlay"])("a surviving paragraph anchors a long feed under a midpoint %s", (mode) => {
  let measurements = 0;
  let shift = 0;
  const items = Array.from({ length: 5000 }, (_, i) => ({
    closest() { return this; },
    matches: () => true,
    hasAttribute: () => true,
    getAttribute: () => String(i),
    getBoundingClientRect() {
      measurements++;
      const top = 40 * (i - 4900) + 65 + shift;
      return { top, bottom: top + 32, height: 32 };
    },
  }));
  const view = {
    style: {}, clientHeight: 200, scrollTop: 196000, scrollHeight: 200000,
    contains: (node: typeof items[number]) => items.includes(node),
    getBoundingClientRect: () => ({ top: 0, bottom: 200, height: 200, left: 0, width: 400 }),
    querySelectorAll: () => items,
    // The closest paragraph disappeared. Its neighbor is still visible.
    querySelector: (key: string) => key.includes('"4901"') ? items[4901] : null,
  };
  const overlay = { closest() { return this; } };
  const globals = {
    window: { getSelection: () => null }, CSS: { escape: String },
    document: { elementFromPoint: (_x: number, y: number) => mode === "overlay" ? overlay : y < 97 ? items[4900] : y > 105 ? items[4901] : null },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globalThis, globals);
    const restore = rememberParagraph(view);
    shift = 27;
    restore();
    expect(view.scrollTop).toBe(196027);
    expect(measurements).toBeLessThan(mode === "overlay" ? 25 : 12);
  } finally {
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test.each([200, 80])("rotation restores a hidden paragraph in a %ipx pane without replacing selection", (height) => {
  let resize: (height: number) => void;
  let top = 90;
  let selections = 0;
  const paragraph = {
    closest() { return this; },
    matches: () => true,
    hasAttribute: () => true,
    getAttribute: () => "brief",
    getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20 }),
  };
  const text = { nodeType: 3, data: "Brief", parentElement: paragraph };
  const story = {
    style: {}, clientHeight: 200, scrollTop: 0, scrollHeight: 800, contains: () => true,
    getBoundingClientRect() { return { top: 0, bottom: this.clientHeight, height: this.clientHeight, left: 0, width: 400 }; },
    querySelectorAll: () => [paragraph], querySelector: () => paragraph,
  };
  const parts: Record<string, object> = {
    "#task-previous": { dataset: {} }, "#task-next": { dataset: {} },
    ".task-story": story, ".task-split": { dataset: {}, querySelector: () => null }, ".task-content": { querySelector: () => null },
  };
  const globals = {
    CSS: { escape: String }, Node: { TEXT_NODE: 3 }, NodeFilter: { SHOW_TEXT: 4 },
    window: { getSelection: () => ({
      anchorNode: text, focusNode: text, anchorOffset: 0, focusOffset: 5, setBaseAndExtent() { selections++; },
    }) },
    document: {
      elementFromPoint: () => paragraph,
      createTreeWalker: () => ({ nextNode: () => true, currentNode: text }),
    },
    ResizeObserver: class {
      constructor(callback: (entries: object[]) => void) {
        resize = height => callback([{ contentRect: { height }, target: story }]);
      }
      observe(view: unknown) { expect(view).toBe(story); }
      disconnect() {}
    },
  };
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  try {
    Object.assign(globalThis, globals);
    const modal = createTaskModal().mount({
      querySelector: (key: string) => parts[key] ?? {}, querySelectorAll: () => [],
    });
    const task = { id: "task", title: "Test", status: "todo", updatedAt: 1, blockedBy: [], blocks: [], subtasks: [] };
    modal.update({ task, epic: { id: "e", title: "Epic" }, visibleTasks: [task], snapshot: { tasks: [task], subtasks: [] } });
    story.scrollTop = 300;
    modal.pane("activity");
    top += 45;
    resize!(0);
    expect(story.scrollTop).toBe(300);
    story.clientHeight = height;
    resize!(height);
    expect(story.scrollTop).toBe(345 + (200 - height) / 2);
    expect(selections).toBe(0);
  } finally {
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
