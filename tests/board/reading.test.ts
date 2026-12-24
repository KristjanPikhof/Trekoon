import { expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderConversationFeed } from "../../src/board/assets/components/ConversationFeed.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { newestUnseenEntry } from "../../src/board/assets/components/ConversationThread.js";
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
