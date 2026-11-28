import { expect, test } from "bun:test";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { renderTaskSurface } from "../../src/board/assets/components/Inspector.js";

test("task review pairs each criterion with expected and actual proof and shows remaining gaps", () => {
  const task = { id: "ui", epicId: "epic", title: "Renew the session", subtasks: [], blockedBy: [] };
  const review = {
    ...task, state: "review", revision: 4, feedback: ["Still missing the failure case"], blockers: [],
    criteria: [{ id: "success", outcome: "Resume once", proof: "Recording" },
      { id: "failure", outcome: "Show sign-in", proof: "Failed renewal fixture" }],
    submission: { id: "s1", summary: "Added success path", artifact: "revision-a", commits: ["abc123"],
      evidence: { success: "https://example.test/recording" }, gaps: ["Failure fixture missing <script>"] },
  };
  const html = renderTaskSurface({ task, epics: [{ id: "epic", pilot: { tasks: [review] } }] });
  for (const text of ["Resume once", "Recording", 'href="https://example.test/recording"', "Show sign-in",
    "No evidence submitted", "Failed renewal fixture", "abc123", "Still missing the failure case",
    "Failure fixture missing &lt;script&gt;", "revision-a", "Revision 4"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("Edit task");
});
