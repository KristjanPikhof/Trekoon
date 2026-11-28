import { expect, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { renderConversationFeed } from "../../src/board/assets/components/ConversationFeed.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { composerSubmitLabel, restoreEntryFocus } from "../../src/board/assets/components/ConversationThread.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { renderPlan, renderTaskReadingSummary } from "../../src/board/assets/components/ReadingWorkspace.js";

const scope = { epic: { id: "e", title: "Door trial", progress: { tasks: {} } }, snapshot: { tasks: [] } };
const original = {
  id: "hold", sourceId: "hold", kind: "instruction", text: "Pause for the door trial", recipientKind: "lead",
  taskId: "t", recipient: "lead", author: "board user", createdAt: 100,
};
const reply = {
  ...original, id: "hold/answer", kind: "reply", replyTo: "hold", author: "Mira", text: "Trial finished", createdAt: 200,
};

test("a waiting task names its own owner separately from the prerequisite in both reading views", () => {
  const mobile = { id: "mobile", title: "Restore on mobile", description: "Restore the saved position.", subtasks: [] };
  const matching = { ...mobile, id: "matching", title: "Match paragraphs" };
  const active = { state: "in_progress", owner: "Mira", unfinishedPrerequisiteIds: [], holds: [] };
  const waiting = { ...active, state: "blocked", owner: "Leo", unfinishedPrerequisiteIds: [matching.id] };
  const epic = { taskIds: [mobile.id, matching.id], progress: { tasks: { mobile: waiting, matching: active } } };
  const nodes = new Map([[mobile.id, mobile], [matching.id, matching]]);

  const plan = renderPlan(epic, mobile, nodes);
  const mobileRow = plan.match(/data-scope-task="mobile"[^]*?<\/button>/)?.[0];
  expect(mobileRow).toContain("<small>Owned by Leo</small><small>Waiting on Match paragraphs</small>");
  expect(mobileRow).not.toContain("Mira");
  const summary = renderTaskReadingSummary(epic, mobile, nodes);
  expect(summary).toContain("Waiting · Owned by Leo");
  expect(summary).toContain('<p class="reader-reason">Waiting on Match paragraphs</p>');
});

test("the composer names the action and recipient and preserves delivery and retry feedback", () => {
  expect(composerSubmitLabel({ mode: "comment" }, null)).toBe("Post comment");
  expect(composerSubmitLabel({ mode: "question" }, "Leo")).toBe("Ask Leo");
  expect(composerSubmitLabel({ mode: "question" }, "the epic lead")).toBe("Ask the epic lead");
  expect(composerSubmitLabel({ mode: "question", attempt: {}, sending: true }, "Leo")).toBe("Sending…");
  expect(composerSubmitLabel({ mode: "question", attempt: {} }, "Leo")).toBe("Retry");
});

test("a projected instruction and answer share a source and render together once", () => {
  const html = renderConversationFeed(scope, { messages: [original, original, reply], activity: [
    { id: original.sourceId, status: "blocked", createdAt: 100, taskId: "t" },
  ] });
  expect(html.match(/Pause for the door trial/g)).toHaveLength(1);
  expect(html.match(/Trial finished/g)).toHaveLength(1);
  expect(html).toContain("Pause instruction to the epic lead · Answered");
  expect(html).toContain('<strong>Mira</strong>');
  expect(html).not.toContain("moved to");
});

test("a question on a removed task preserves its original address and explains lead fallback", () => {
  const question = { ...original, kind: "question", recipientKind: "owner", recipient: "Tom" };
  const html = renderConversationFeed(scope, { messages: [question], activity: [] });
  expect(html).toContain("Question to Tom · Awaiting the epic lead at check-in");
});

test("answers stay inside their questions and earlier status changes stay collapsed", () => {
  const question = { ...original, kind: "question" };
  const comment = { ...original, kind: "comment", id: "next", sourceId: "next", createdAt: 150, text: "Later comment" };
  const activity = [
    { id: "start", createdAt: 60, status: "in_progress" },
    { id: "finish", createdAt: 250, status: "done" },
  ];
  const html = renderConversationFeed(scope, { messages: [comment, question, reply], activity });
  expect(html.indexOf('data-message-id="hold"')).toBeLessThan(html.indexOf('data-message-id="hold/answer"'));
  expect(html.indexOf('data-message-id="hold/answer"')).toBeLessThan(html.indexOf('data-message-id="next"'));
  expect(html).toContain("<summary>Earlier status changes (1)</summary>");
  expect(html).toContain("moved to Completed.");
});

test("a live status update reveals the focused task link when its event moves into history", () => {
  const history = { open: false };
  let focused = false;
  const link = {
    closest(selector: string) { return selector === "details" ? history : null; },
    focus(options: FocusOptions) {
      expect(history.open).toBe(true);
      expect(options.preventScroll).toBe(true);
      focused = true;
    },
  };
  restoreEntryFocus(link);
  expect(focused).toBe(true);
});
