import { expect, test } from "bun:test";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { renderPilotTask } from "../../src/board/assets/components/PilotReview.js";

test("task review pairs each criterion with expected and actual proof and shows remaining gaps", () => {
  const task = { id: "ui", epicId: "epic", title: "Renew the session", subtasks: [], blockedBy: [] };
  const review = {
    ...task, state: "review", revision: 4, feedback: ["Still missing the failure case"], blockers: [],
    criteria: [{ id: "success", outcome: "Resume once", proof: "Recording" },
      { id: "failure", outcome: "Show sign-in", proof: "Failed renewal fixture" }],
    submission: { id: "s1", summary: "Added success path", artifact: "revision-a", commits: ["abc123"],
      evidence: { success: "https://example.test/recording" }, gaps: ["Failure fixture missing <script>"] },
  };
  const html = renderPilotTask(review, task.epicId);
  for (const text of ["Resume once", "Recording", 'href="https://example.test/recording"', "Show sign-in",
    "No evidence submitted", "Failed renewal fixture", "abc123", "Still missing the failure case",
    "Failure fixture missing &lt;script&gt;", "revision-a", "Revision 4"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("Edit task");
  expect(html).toContain("Awaiting lead review");
  const pending = renderPilotTask({ ...review, review: { required: true, reviewer: "Sam" } }, task.epicId);
  expect(pending).toContain("Next · Sam");
  expect(pending).toContain("Awaiting independent review");
  expect(pending).not.toContain("Awaiting lead review");
});

test("the user must acknowledge a changed submission before sending a preserved draft", () => {
  const task = { id: "ui", epicId: "epic", title: "Renewal", subtasks: [], blockedBy: [] };
  const review = { ...task, state: "review", revision: 5, submission: null, criteria: [], blockers: [], feedback: [] };
  const changed = renderPilotTask(review, task.epicId, undefined, 4);
  expect(changed).toContain("Your draft refers to revision 4");
  expect(changed).toContain("Use revision 5");
  expect(changed).toContain('data-pilot-focus="send" disabled');
  const current = renderPilotTask(review, task.epicId, undefined, 5);
  expect(current).not.toContain("Use revision");
  expect(current).not.toContain('data-pilot-focus="send" disabled');
});

test("superseded evidence remains separate from the current criteria and links only trusted web protocols", () => {
  const task = { id: "docs", epicId: "epic", title: "Publish the guide", subtasks: [], blockedBy: [] };
  const historical = {
    summary: "Old guide", author: "Leo", criteriaRevision: 1, artifact: "javascript:alert(1)",
    commits: [], gaps: [], evidence: { guide: "https://user:pass@example.test/guide" },
  };
  const review = {
    ...task, state: "returned", revision: 5, worker: "Leo", criteriaRevision: 2,
    criteria: [{ id: "guide", outcome: "Revised guide", proof: "Recording" }],
    submission: null, previousSubmission: historical, submissionNumber: 1, blockers: [], feedback: [],
    feedbackHistory: [{ submissionNumber: null, actor: "Alex", criterion: "guide", reason: "Missing screenshot." }],
  };
  const html = renderPilotTask(review, task.epicId);
  for (const text of ["Previous submission", "Submission 1", "Leo", "Criteria revision 1",
    "Missing screenshot.", "Unlinked feedback", "No evidence submitted", "No subtasks"]) expect(html).toContain(text);
  expect(html).not.toContain('href="javascript:');
  expect(html).not.toContain('href="https://user:pass');
  expect(html).not.toContain("Submitted proof ·");
});

test("the current independent finding belongs to its criterion, separate from lead acceptance", () => {
  const task = { id: "ui", title: "Resume", state: "review", revision: 3, feedback: [], blockers: [],
    criteria: [{ id: "resume", outcome: "One request", proof: "Trace" }],
    review: { required: true, reviewer: "Sam", decision: "request-changes", actor: "Sam",
      criterion: "resume", reason: "Two requests <observed>" } };
  const html = renderPilotTask(task, "epic");
  expect(html).toContain("Next · Lead");
  expect(html).toContain("Independent review · changes requested");
  expect(html).toContain("Reviewer · Two requests &lt;observed&gt;");
  expect(html).not.toContain("Accepted by");
});
