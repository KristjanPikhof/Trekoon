import { expect, test } from "bun:test";

import { readConversationActivity } from "../../src/board/conversation-activity";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { listConversation } from "../../src/domain/conversation";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openWorksheetFixture } from "./worksheet-fixture";

// @ts-expect-error Browser modules are plain JavaScript.
import { renderConversationFeed } from "../../src/board/assets/components/ConversationFeed.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { composerSubmitLabel, restoreEntryFocus, threadKey, watchDraftSize } from "../../src/board/assets/components/ConversationThread.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { renderTaskReadingSummary } from "../../src/board/assets/components/ReadingWorkspace.js";

const scope = { epic: { id: "e", title: "Door trial", progress: { tasks: {} } }, snapshot: { tasks: [] } };
const original = {
  id: "hold", sourceId: "hold", kind: "instruction", text: "Pause for the door trial", recipientKind: "lead",
  taskId: "t", recipient: "lead", author: "board user", createdAt: 100,
};
const reply = {
  ...original, id: "hold/answer", kind: "reply", replyTo: "hold", author: "Mira", text: "Trial finished", createdAt: 200,
};

test("a waiting task names its own owner separately from the prerequisite in the task summary", () => {
  const mobile = { id: "mobile", title: "Restore on mobile", description: "Restore the saved position.", subtasks: [] };
  const matching = { ...mobile, id: "matching", title: "Match paragraphs" };
  const active = { state: "in_progress", owner: "Mira", unfinishedPrerequisiteIds: [], holds: [] };
  const waiting = { ...active, state: "blocked", owner: "Leo", unfinishedPrerequisiteIds: [matching.id] };
  const epic = { taskIds: [mobile.id, matching.id], progress: { tasks: { mobile: waiting, matching: active } } };
  const nodes = new Map([[mobile.id, mobile], [matching.id, matching]]);

  const summary = renderTaskReadingSummary(epic, mobile, nodes);
  expect(summary).toContain("Waiting · Owned by Leo");
  expect(summary).toContain('<p class="reader-reason">Waiting on Match paragraphs</p>');
});

test("drafts and retries are scoped by repository, epic and task across reloads", () => {
  const first = { ...scope, snapshot: { repositoryId: "first" } };
  const other = { ...scope, snapshot: { repositoryId: "other" } };
  const task = { id: "same-task" };
  expect(threadKey(first)).toBe(threadKey(structuredClone(first)));
  expect(threadKey(first)).not.toBe(threadKey(other));
  expect(threadKey(first)).not.toBe(threadKey({ ...first, task }));
  expect(threadKey({ ...first, task })).not.toBe(threadKey({ ...other, task }));
});

test("idea, task and epic drafts share the same growing field and half-pane limit", async () => {
  const css = await Bun.file(new URL("../../src/board/assets/styles/conversation.css", import.meta.url)).text();
  const form = css.match(/^\.thread-compose \{([^}]+)\}/m)?.[1];
  const field = css.match(/^\.reader-shell \.thread-compose textarea \{([^}]+)\}/m)?.[1];
  expect(form).toContain("flex-direction: column");
  expect(form).toContain("max-height: max(50%,");
  expect(field).toContain("field-sizing: content");
  expect(field).toContain("overflow-y: auto");
  expect(field).toContain("resize: none");
  expect(css).toMatch(/^\.thread-route \{[^}]*-webkit-line-clamp: 2;/m);
});

test("a growing draft follows the latest comment only when already reading at the bottom", () => {
  const original = globalThis.ResizeObserver;
  let resize: () => void;
  globalThis.ResizeObserver = class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
  } as unknown as typeof ResizeObserver;
  try {
    const feed = { clientHeight: 300, scrollHeight: 800, scrollTop: 500 };
    const editor = { matches: () => true };
    let task = true;
    watchDraftSize(editor, feed, () => task);
    resize!();
    feed.clientHeight = 280;
    resize!();
    expect(feed.scrollTop).toBe(800);
    feed.scrollTop = 320;
    feed.clientHeight = 260;
    resize!();
    expect(feed.scrollTop).toBe(320);
    task = false;
    feed.scrollTop = 540;
    feed.clientHeight = 240;
    resize!();
    expect(feed.scrollTop).toBe(540);
  } finally {
    if (original) globalThis.ResizeObserver = original;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  }
});

test("the composer names the action and recipient and preserves delivery and retry feedback", () => {
  expect(composerSubmitLabel({ mode: "comment" }, null)).toBe("Post comment");
  expect(composerSubmitLabel({ mode: "question" }, "Leo")).toBe("Ask Leo");
  expect(composerSubmitLabel({ mode: "question" }, "the epic lead")).toBe("Ask the epic lead");
  expect(composerSubmitLabel({ mode: "question", attempt: {}, sending: true }, "Leo")).toBe("Sending…");
  expect(composerSubmitLabel({ mode: "question", attempt: {} }, "Leo")).toBe("Retry");
});

test("a projected instruction and answer share a source and each render once", () => {
  const html = renderConversationFeed(scope, { messages: [original, original, reply], activity: [
    { id: original.sourceId, status: "blocked", createdAt: 100, taskId: "t" },
  ] });
  expect(html.match(/Pause for the door trial/g)).toHaveLength(1);
  expect(html.match(/Trial finished/g)).toHaveLength(1);
  expect(html).toContain("Pause instruction to the epic lead · Answered");
  expect(html).toContain('<strong>Mira</strong>');
  expect(html).not.toContain("moved to");
});

test("Activity searches reply text literally and leaves the task conversation unfiltered", () => {
  const data = { activity: [], messages: [original, { ...reply, text: "Q&A: [yes]?" }] };
  const filter = { activitySearch: "&a: [YES]?" };
  const html = renderConversationFeed(scope, data, filter);
  expect(html).toContain("Q&amp;A: [yes]?");
  expect(html).not.toContain(original.text);
  const none = renderConversationFeed(scope, data, { activitySearch: "unknown" });
  expect(none).toMatch(/No matching activity[^]*data-clear-activity-search>Clear search/u);
  expect(none).not.toContain("<article");
  expect(renderConversationFeed({ ...scope, task: { id: "t" } }, data, filter)).toContain(original.text);
});

test("a foreign message and another epic’s task events cannot enter search results", () => {
  const snapshot = { tasks: [{ id: "elsewhere", epicId: "other", title: "Test a different door" }] };
  const data = {
    messages: [{ ...original, epicId: "other", taskId: null }],
    activity: [{ id: "foreign", status: "paused", taskId: "elsewhere", createdAt: 200 }],
  };
  expect(renderConversationFeed({ ...scope, snapshot }, data, { activitySearch: "pause" })).toContain("No matching activity");
});

test("Activity matches displayed links, revision labels and progress without indexing hidden fields", () => {
  const task = { id: "t", epicId: "e", title: "Test door", description: "Private brief" };
  const epic = { ...scope.epic, pilot: { tasks: [{ id: "t", submissionNumber: 2 }] } };
  const activity = [
    { id: "pause", status: "paused", taskId: "t", relatedTaskId: "dep", createdAt: 3, reason: "Hidden instruction" },
    { id: "first", status: "accept", taskId: "t", submissionNumber: 1, createdAt: 2,
      progress: { before: 3, previousTotal: 6, after: 4, total: 7 }, checks: { print: "Fits A4." }, reason: "Flattened text" },
    { id: "gone", status: "return", taskId: "removed-id", submissionNumber: 9, createdAt: 1 },
  ];
  const snapshot = { tasks: [task, { ...task, id: "dep", title: "Fit lock" }] };
  const find = (activitySearch: string): string =>
    renderConversationFeed({ epic, snapshot }, { messages: [], activity }, { activitySearch });
  expect(find("Prerequisite")).toContain('data-event-id="pause"');
  expect(find("Revision 1")).toMatch(/class="board-inline-action"[^>]*data-revision="1"/);
  for (const query of ["Earlier revision", "Revision 1", "3/6 → 4/7 accepted", "print Passed", "fits a4"]) {
    expect(find(query)).toContain('data-event-id="first"');
  }
  for (const query of ["Task unavailable", "No return instruction"]) expect(find(query)).toContain('data-event-id="gone"');
  for (const query of ["removed-id", "Revision 9", "Hidden instruction", "Private brief", "Flattened text"]) {
    expect(find(query)).toContain("No matching activity");
  }
});

test("a question on a removed task preserves its original address and explains lead fallback", () => {
  const question = { ...original, kind: "question", recipientKind: "owner", recipient: "Tom" };
  const html = renderConversationFeed(scope, { messages: [question], activity: [] });
  expect(html).toContain("Question to Tom · Awaiting the epic lead at check-in");
});

test("the task keeps replies and ordinary transitions in time order, even across intervening comments", () => {
  const question = { ...original, kind: "question" };
  const comment = { ...original, kind: "comment", id: "next", sourceId: "next", createdAt: 150, text: "Later comment" };
  const activity = [
    { id: "start", createdAt: 60, taskId: "t", status: "in_progress" },
    { id: "finish", createdAt: 250, taskId: "t", status: "done" },
  ];
  const html = renderConversationFeed({ ...scope, task: { id: "t" } }, { messages: [comment, question, reply], activity });
  expect(html).toMatch(/In progress[^]*Question to the epic lead[^]*Later comment[^]*Reply to board user[^]*Trial finished[^]*Done/u);
  expect(html).not.toContain("<details");
});

test("activity retains the setback, its dependency and the recovery even with no net progress", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("six");
    const visit = { visitSince: readConversationActivity(f.db, f.id).at(-1)!.createdAt, visitCompleted: 6,
      visitTotal: 13, changedTaskIds: new Set([f.ids.preview, f.ids.export]) };
    f.advanceTo("reopened");
    const paused = buildBoardSnapshot(new TrackerDomain(f.db));
    const interrupted = renderConversationFeed({
      epic: paused.epics.find(epic => epic.id === f.id), snapshot: paused, task: { id: f.ids.export },
    }, { activity: readConversationActivity(f.db, f.id), messages: [] });
    expect(interrupted).toMatch(/Accepted[^]*Earlier revision[^]*Reopened/u);

    f.advanceTo("recovered");
    const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
    const epic = snapshot.epics.find(epic => epic.id === f.id)!;
    const data = { activity: readConversationActivity(f.db, f.id), messages: listConversation(f.db, f.id) };
    const html = renderConversationFeed({ epic, snapshot }, data, visit);
    expect(html).toContain("6/13 → 5/13 → 6/13 accepted");
    expect(html).toContain("Reopened → Accepted");
    expect(html).toContain("Paused → Resumed");
    expect(html).toMatch(/Resumed[^]*5\/13 → 6\/13 accepted[^]*Resized the diagram[^]*6\/13 → 5\/13 accepted[^]*Landscape printing/u);
    const pause = html.match(/data-kind="paused"[^]*?<\/article>/u)?.[0];
    expect(pause).toContain(`data-task-id="${f.ids.preview}"`);
    expect(pause).toContain(`data-task-id="${f.ids.export}"`);
    expect(pause).toContain("“Export a printable worksheet” was reopened.");
    expect(pause?.match(/export a printable worksheet/giu)).toHaveLength(1);
    const thread = renderConversationFeed({ epic, snapshot, task: { id: f.ids.export } }, data);
    expect(thread).toMatch(/<details[^]*?Started work[^]*?<\/details>[^]*Question to Luna[^]*Reply to board user[^]*<details[^]*?Assigned reviewer[^]*?<\/details>/u);
    const visible = thread.replace(/<details[^]*?<\/details>/gu, "");
    expect(visible).toMatch(/Changes requested[^]*Returned[^]*Earlier revision[^]*Approved[^]*Accepted[^]*Reopened[^]*Submitted[^]*Approved[^]*Accepted/u);
    expect(visible).toMatch(/Rae[^]*Reviewer[^]*Changes requested[^]*data-revision="1"[^]*Lead[^]*Returned[^]*data-revision="1"/u);
    expect(visible).toMatch(/Reopened[^]*data-revision="2"[^]*Submitted[^]*data-revision="3"[^]*Resized the diagram/u);
    expect(visible).not.toContain("Match preview to print");
  } finally { f.close(); }
});

test("a resolved prerequisite links once, while an unlinked pause keeps the original instruction", () => {
  const task = { id: "p", title: "Test <door>", epicId: "e" };
  const context = { ...scope, snapshot: { tasks: [task] } };
  const event = { id: "pause", status: "paused", createdAt: 1, reason: "Wait for <paint>." };
  const render = (relatedTaskId?: string) =>
    renderConversationFeed(context, { messages: [], activity: [{ ...event, relatedTaskId }] });
  expect(render(task.id)).toMatch(/data-thread-link="pause-related">“Test &lt;door&gt;” was reopened\./u);
  expect(render(task.id)).not.toContain("paint");
  expect(render("missing")).toContain("Wait for &lt;paint&gt;.");
  expect(render()).toContain("Wait for &lt;paint&gt;.");
});

test("a return keeps its own instruction and proof link before and after resubmission", () => {
  const pilot = { tasks: [{ id: "t", submissionNumber: 1, submissionVerdict: { decision: "return" } }] };
  const task = { id: "t", title: "Test door", epicId: scope.epic.id };
  const context = { epic: { ...scope.epic, pilot }, snapshot: { tasks: [task] } };
  const lead = { id: "return", taskId: task.id, status: "return", submissionNumber: 1,
    actor: "Sam", createdAt: 100, reason: "Replace the handle." };
  const reviewer = { ...lead, id: "review", actor: "Rae", status: "review", decision: "request-changes" };
  const data = { messages: [], activity: [reviewer, lead] };
  const render = () => renderConversationFeed({ ...context, task }, data);
  expect(renderConversationFeed(context, data)).toMatch(/Test door[^]*Sam[^]*Lead[^]*Returned[^]*Replace the handle/u);
  const verdict = /Sam[^]*Lead[^]*Returned[^]*data-task-id="t" data-revision="1"[^]*Replace the handle/u;
  expect(render()).toMatch(verdict);
  pilot.tasks[0]!.submissionNumber++;
  expect(render()).toMatch(verdict);
  expect(render()).toMatch(/Rae[^]*Reviewer[^]*Changes requested[^]*Replace the handle[^]*Earlier revision/u);
  expect(render().match(/Replace the handle/g)).toHaveLength(2);
  lead.reason = "";
  expect(render()).toContain("No return instruction was recorded.");
  expect(render().match(/Replace the handle/g)).toHaveLength(1);
});

test("empty checks leave the return instruction or fallback visible and searchable", () => {
  for (const reason of ["Retry with the door closed.", ""]) {
    const expected = reason || "No return instruction was recorded.";
    const activity = [{ id: "return", status: "return", createdAt: 100, checks: {}, reason }];
    for (const activitySearch of ["", expected]) {
      const html = renderConversationFeed(scope, { messages: [], activity }, { activitySearch });
      expect(html).toContain(expected);
      expect(html).not.toContain("thread-checks");
    }
  }
});

test("only recorded checks get labels, and pasted markup stays text in prose and code", () => {
  const checks = { print: "See proofs/page.pdf at 123abcde.", warning: "No <script> tags.\nbun test print.ts" };
  const reason = "print: " + checks.print + "\nwarning: " + checks.warning;
  const event = { id: "a", status: "accept", createdAt: 100, reason };
  const activity = [{ ...event, checks }];
  const html = renderConversationFeed(scope, { messages: [], activity }, { activitySearch: "warning" });
  expect(renderConversationFeed(scope, { messages: [], activity }, { activitySearch: "passed" })).toContain("1 matching update");
  expect(html).toMatch(/<dt>print [^]*Passed[^]*<code>proofs\/page.pdf<\/code> at <code>123abcde<\/code>/u);
  expect(html).toMatch(/<dt>warning [^]*Passed[^]*No &lt;script&gt; tags.\n<code>bun test print.ts<\/code>/u);
  expect(html.match(/tags\./gu)).toHaveLength(1);
  const plain = renderConversationFeed(scope, { messages: [], activity: [event] });
  expect(plain).not.toContain("<dt>");
  expect(plain).toContain("\nwarning: No &lt;script&gt; tags.");
});

test("a comment-free archive keeps the two newest acceptances, closure and every available decision", () => {
  const f = openWorksheetFixture({ discussion: false });
  try {
    f.advanceTo("closed");
    const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
    const epic = snapshot.epics.find(epic => epic.id === f.id)!;
    const data = { activity: readConversationActivity(f.db, f.id), messages: listConversation(f.db, f.id) };
    const html = renderConversationFeed({ epic, snapshot }, data);
    expect(html).toMatch(/Closed the epic[^]*Publish the teacher guide[^]*12\/13 → 13\/13 accepted[^]*Share a read-only copy[^]*11\/13 → 12\/13 accepted/u);
    expect(html).toContain("No board messages are available");
    expect(html).toContain("Physical printers were not tested.");
    expect(html).toContain('data-pane="plan"');
    expect(renderConversationFeed({ epic, snapshot }, { ...data, activity: data.activity.slice(-1) }))
      .toContain("Some earlier history is unavailable");
    expect(html).not.toContain("No conversation");
    expect(html.match(/data-event-id=/gu)).toHaveLength(data.activity.length);
    const tasks = snapshot.tasks.map(task => task.id === f.ids.source ? { ...task, description: "Draft reopened" } : task);
    const find = (activitySearch: string): string => renderConversationFeed({ epic, snapshot: { tasks } }, data, { activitySearch });
    const results = find(" ReOpEnEd ");
    expect(results).toContain("2 matching updates");
    expect(results).toMatch(/data-kind="reopen"[^]*data-revision="2"[^]*Landscape printing/u);
    expect(results).toMatch(/data-kind="paused"[^]*Prerequisite/u);
    expect(results).toContain(`data-task-id="${f.ids.preview}"`);
    expect(results).not.toContain(f.ids.source);
    expect(find("Luna")).toContain("Started work");
    expect(find("EXERCISE NUMBERS match.")).toContain("Verified subtask");
    expect(find("EXERCISE NUMBERS match.")).not.toContain("<details");
    expect(find("Fit the phone preview")).toContain("Accepted");
    expect(find("Landscape PRINTING")).toContain("Reopened");
    expect(find("Changes requested")).toContain("Rae");
    expect(find(f.ids.export)).toContain("No matching activity");
    expect(html).toMatch(/Resumed[^]*Reopened[^]*Paused[^]*Returned/u);
  } finally { f.close(); }
});

test("total changes include both denominators and missing evidence never produces an invented revision or unsafe markup", () => {
  const html = renderConversationFeed(scope, { messages: [], activity: [
    { id: "accept", createdAt: 100, status: "accept", reason: "<script>", actor: "<actor>" },
    { id: "amend", createdAt: 200, status: "amend", progress: { previousTotal: 13, total: 12, before: 6, after: 6 } },
  ] });
  expect(html).toContain("6/13 → 6/12 accepted");
  expect(html).toContain("Some earlier history is unavailable");
  expect(html).not.toContain("data-revision=");
  expect(html).toContain("&lt;actor&gt;");
  expect(html).toContain("&lt;script&gt;");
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
