import { expect, test } from "bun:test";

// @ts-expect-error Board components are plain JavaScript.
import { renderConversationFeed } from "../../src/board/assets/components/ConversationFeed.js";
// @ts-expect-error Board components are plain JavaScript.
import { updateDetailToolbar } from "../../src/board/assets/components/DetailToolbar.js";
// @ts-expect-error Board components are plain JavaScript.
import { renderTaskCard } from "../../src/board/assets/components/TaskCard.js";
// @ts-expect-error Board components are plain JavaScript.
import { createTaskStatus, statusCommand, statusOptions } from "../../src/board/assets/components/TaskStatus.js";

const task = { id: "t", title: "Check answers", epicId: "e", status: "in_progress" };
const epic = { id: "e", pilot: { tasks: [{ id: "t", state: "returned", submissionVerdict: { decision: "return" } }] } };

test("the shared Activity editor dismisses /status on history navigation to a different task", () => {
  const state = { selectedEpic: epic, selectedTaskId: null, focusTaskId: task.id };
  const menu = { isConnected: true, style: {}, setAttribute() {}, remove() { this.isConnected = false; } };
  const editor = {
    attributes: [], isConnected: true, hasAttribute: () => false, dataset: {}, setAttribute() {},
    closest: (selector: string) => selector === "[inert]" ? null : { append() {} },
    getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 20, bottom: 60, left: 30 }),
  };
  const { document, innerHeight, innerWidth } = globalThis;
  try {
    Object.assign(globalThis, { document: { createElement: () => menu }, innerHeight: 700, innerWidth: 500 });
    const picker = createTaskStatus({ model: { getBoardState: () => state, getTaskById: () => task } });
    picker.command(editor, task, "", () => {});
    expect(menu.isConnected).toBe(true);
    state.focusTaskId = "other";
    picker.update();
    expect(menu.isConnected).toBe(false);
  } finally {
    Object.assign(globalThis, { document, innerHeight, innerWidth });
  }
});

test("a live rename updates the toolbar status button's accessible name", () => {
  const heading = { textContent: task.title };
  const button = { dataset: { taskStatus: task.id }, firstElementChild: { dataset: { state: task.status } } };
  const status = { firstElementChild: button, innerHTML: "" };
  const host = { querySelector(selector: string) {
    if (selector.endsWith(".detail-title")) return heading;
    if (selector.endsWith("[role=status]")) return status;
    return { dataset: {} };
  } };
  const renamed = { ...task, title: "Proof & answers" };
  updateDetailToolbar(host, "task", {}, { task: renamed, title: renamed.title, state: task.status });
  expect(heading.textContent).toBe(renamed.title);
  expect(status.innerHTML).toContain('aria-label="Change status of Proof &amp; answers.');
});

test("only a standalone status command filters the shared choices", () => {
  for (const text of ["Please use /status", "/statuses", "Note\n/status", "/status\ncomment"]) {
    expect(statusCommand(text)).toBeNull();
  }
  expect(statusCommand(" /status ")).toBe("");
  const options = statusOptions(task, epic, statusCommand("/status acceptance"));
  expect(options).toContain("Checks are outstanding");
  expect(options).toContain('data-status-choice="accepted"');
  expect(options.match(/data-status-choice/g)).toHaveLength(1);
  expect(statusOptions(task, epic)).toContain('data-status-choice="reopened"');
});

test("an ordinary board warns without blocking completion and offers a way back", () => {
  const options = statusOptions({ ...task, subtasks: [{ status: "todo" }] }, {});
  expect(options).toContain("Unfinished subtasks or prerequisites");
  expect(options).toContain('data-status-choice="done"');
  expect(options).not.toContain("accepted");
  expect(statusOptions({ ...task, status: "done" }, {})).toContain("Reopen · In progress");
  for (const list of [false, true]) {
    const html = renderTaskCard({ task, list });
    expect(html).toMatch(/data-task-id="t"[^]*?<\/button>[^]*?<button type="button" data-task-status="t"/);
    expect(html.match(/data-task-id=/g)).toHaveLength(1);
  }
});

test("changing to In review never attributes the board action to a reviewer", () => {
  const activity = [{ id: "event", taskId: task.id, createdAt: 123, manual: true,
    actor: "board user", previousStatus: "returned", status: "review" }];
  const html = renderConversationFeed({ task, epic, snapshot: { tasks: [task] } }, { activity, messages: [] });
  expect(html).toContain("board user");
  expect(html).toContain("Manual change");
  expect(html).toContain("Returned → In review");
  expect(html).not.toContain("Reviewer");
  expect(html).not.toContain("history is unavailable");
});

test("reviewed options reflect a real reopening and warn about pending rechecks", () => {
  const view = {
    pilot: { tasks: [{ id: "t", state: "returned", submissionVerdict: { decision: "accept" } }] },
    progress: { tasks: { t: { state: "reopened", recheckIds: ["prior"] } } },
  };
  const options = statusOptions(task, view);
  expect(options).toContain('data-status-choice="reopened" disabled');
  expect(options).toContain("1 prerequisite recheck pending");
  expect(options).toContain('data-status-choice="accepted"');
});
