import { expect, test } from "bun:test";

import { parseEpicFilePlan } from "../../src/commands/epic-from-file";
import { analyzePlanQuality } from "../../src/planning/quality";

const criteria = [{ id: "count", outcome: "One row is saved.", proof: "Count rows after saving twice." }];

function input(description = "Save once.", verification = "See parent task.", draft = false) {
  const result = parseEpicFilePlan(JSON.stringify({
    title: "Save rows", description,
    tasks: [{ key: "save", title: "Save a row", description }],
    subtasks: [{ key: "retry", parent: "@save", title: "Retry", description: `Completion: One row.\nVerify: ${verification}` }],
    pilot: { outcome: "Retries preserve the row count.", criteria, tasks: { save: { criteria: draft ? [] : criteria } } },
  }));
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  const { pilot, taskSpecs, subtaskSpecs } = result.plan;
  return { pilot, description, tasks: taskSpecs, subtasks: subtaskSpecs };
}

test("structured criteria work without owner or section headings", () => {
  expect(analyzePlanQuality(input(), "strict")).toMatchObject({
    handoffReady: true, issues: [],
    coverage: {
      taskCount: 1, tasksWithOwner: 0, tasksWithRequiredSections: 1, tasksWithSubtasks: 1,
      subtaskCount: 1, subtasksWithCompletion: 1, subtasksWithVerification: 1,
    },
  });
});

test("missing criteria identify the affected task before temporary path warnings", () => {
  const plan = input("/tmp/private-source.json", "/tmp/input.txt", true);
  const report = analyzePlanQuality(plan, "warn");
  expect(report).toEqual(analyzePlanQuality(plan, "warn"));
  expect(report.handoffReady).toBeFalse();
  expect(report.summary).toEqual({ errors: 1, warnings: 3, total: 4 });
  expect(report.coverage.tasksWithRequiredSections).toBe(0);
  expect(report.issues.map(i => i.path)).toEqual([
    "$.pilot.tasks.save.criteria", "$.description", "$.tasks[0].description", "$.subtasks[0].description",
  ]);
  expect(JSON.stringify(report)).not.toContain("private-source");
});

test("temporary sources alone warn without blocking a strict preview", () => {
  const report = analyzePlanQuality(input("/private/tmp/report.md"), "strict");
  expect(report.handoffReady).toBeTrue();
  expect(report.issues.map(i => i.code)).toEqual(["plan_source_not_durable", "plan_source_not_durable"]);
});

test.each([
  ["$ bun test; expect one row.", 1],
  ["Manual steps: click Save twice. Expected: one row.", 1],
  ["See parent task.", 1],
  ["Check the parser.", 0],
  ["$ bun test", 0],
  ["", 0],
] as const)("counts runnable subtask verification for '%s'", (verification, count) => {
  const report = analyzePlanQuality(input("Save once.", verification), "strict");
  expect(report.coverage.subtasksWithVerification).toBe(count);
  expect(report.handoffReady).toBeTrue();
});
