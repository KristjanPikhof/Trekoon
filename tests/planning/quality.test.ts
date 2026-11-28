import { describe, expect, test } from "bun:test";

import {
  analyzePlanQuality,
  type PlanQualityInput,
  type PlanQualityIssue,
} from "../../src/planning/quality";

const COMPLIANT_EPIC_DESCRIPTION = [
  "Goal: Make parser behavior predictable for callers.",
  "In scope: Parser normalization, focused tests, docs, review, and fixes.",
  "Out of scope: Network and billing behavior.",
  "Success: Valid input is normalized and malformed input is rejected.",
  "Verification gates: Parser tests and TypeScript compile pass before handoff.",
].join("\n");

const COMPLIANT_TASK_DESCRIPTION = [
  "Target files: src/parser.ts, tests/parser.test.ts",
  "Read first: src/parser.ts parseInput implementation",
  "Do not touch: src/network/*",
  "Acceptance: Valid input succeeds and malformed input is rejected.",
  "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and parser cases pass.",
  "Evidence: Append the passing test count to the task.",
  "Parallelism: This lane owns parser paths and is safe with docs work.",
].join("\n");

const COMPLIANT_SUBTASK_DESCRIPTION = [
  "Artifact: tests/parser.test.ts table-driven request cases",
  "Completion: Valid and malformed rows have named assertions.",
  "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and parser rows pass.",
].join("\n");

interface InputOverrides {
  readonly epicDescription?: string;
  readonly omitSubtasks?: boolean;
  readonly omitTaskOwner?: boolean;
  readonly taskDescription?: string;
  readonly taskTitle?: string;
  readonly subtaskDescription?: string;
}

function buildInput(overrides: InputOverrides = {}): PlanQualityInput {
  return {
    title: "Parser quality gate",
    description: overrides.epicDescription ?? COMPLIANT_EPIC_DESCRIPTION,
    tasks: [
      {
        tempKey: "parser",
        title: overrides.taskTitle ?? "[Parser] validate request input",
        description: overrides.taskDescription ?? COMPLIANT_TASK_DESCRIPTION,
        ...(overrides.omitTaskOwner === true ? {} : { owner: "parser-lane" }),
      },
    ],
    subtasks: overrides.omitSubtasks === true
      ? []
      : [
        {
          parent: { kind: "temp_key", tempKey: "parser" },
          tempKey: "parser-matrix",
          title: "Add parser request matrix",
          description: overrides.subtaskDescription ?? COMPLIANT_SUBTASK_DESCRIPTION,
        },
      ],
  };
}

function omitSection(description: string, label: string): string {
  return description
    .split("\n")
    .filter((line) => !line.startsWith(`${label}:`))
    .join("\n");
}

function replaceSection(description: string, label: string, replacement: string): string {
  return description
    .split("\n")
    .map((line) => (line.startsWith(`${label}:`) ? replacement : line))
    .join("\n");
}

function requiredErrors(issues: readonly PlanQualityIssue[]): readonly PlanQualityIssue[] {
  return issues.filter((issue) => issue.severity === "error");
}

describe("plan quality analyzer", (): void => {
  test("accepts a fully specified task and closeable subtask", (): void => {
    const report = analyzePlanQuality(buildInput(), "strict");

    expect(report).toMatchObject({
      mode: "strict",
      handoffReady: true,
      summary: { errors: 0, warnings: 0, total: 0 },
      coverage: {
        taskCount: 1,
        subtaskCount: 1,
        tasksWithOwner: 1,
        tasksWithRequiredSections: 1,
        tasksWithSubtasks: 1,
        subtasksWithCompletion: 1,
        subtasksWithVerification: 1,
      },
    });
    expect(report.issues).toEqual([]);
  });

  describe("required contracts", (): void => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly input: PlanQualityInput;
      readonly code: string;
      readonly path: string;
    }> = [
      {
        name: "requires an epic goal",
        input: buildInput({ epicDescription: omitSection(COMPLIANT_EPIC_DESCRIPTION, "Goal") }),
        code: "plan_epic_contract_missing",
        path: "$.description",
      },
      {
        name: "requires decomposition for a behavior task",
        input: buildInput({ omitSubtasks: true }),
        code: "plan_task_not_decomposed",
        path: "$.tasks[0]",
      },
      {
        name: "requires a task owner",
        input: buildInput({ omitTaskOwner: true }),
        code: "plan_task_contract_missing",
        path: "$.tasks[0].owner",
      },
      {
        name: "requires task targets",
        input: buildInput({ taskDescription: omitSection(COMPLIANT_TASK_DESCRIPTION, "Target files") }),
        code: "plan_task_contract_missing",
        path: "$.tasks[0].description",
      },
      {
        name: "requires task acceptance",
        input: buildInput({ taskDescription: omitSection(COMPLIANT_TASK_DESCRIPTION, "Acceptance") }),
        code: "plan_task_contract_missing",
        path: "$.tasks[0].description",
      },
      {
        name: "requires task evidence",
        input: buildInput({ taskDescription: omitSection(COMPLIANT_TASK_DESCRIPTION, "Evidence") }),
        code: "plan_task_contract_missing",
        path: "$.tasks[0].description",
      },
      {
        name: "requires a task parallelism contract",
        input: buildInput({ taskDescription: omitSection(COMPLIANT_TASK_DESCRIPTION, "Parallelism") }),
        code: "plan_task_contract_missing",
        path: "$.tasks[0].description",
      },
      {
        name: "requires runnable task verification",
        input: buildInput({ taskDescription: omitSection(COMPLIANT_TASK_DESCRIPTION, "Verify") }),
        code: "plan_verification_not_runnable",
        path: "$.tasks[0].description",
      },
      {
        name: "requires a subtask completion signal",
        input: buildInput({ subtaskDescription: omitSection(COMPLIANT_SUBTASK_DESCRIPTION, "Completion") }),
        code: "plan_subtask_not_closeable",
        path: "$.subtasks[0].description",
      },
      {
        name: "requires a subtask artifact",
        input: buildInput({ subtaskDescription: omitSection(COMPLIANT_SUBTASK_DESCRIPTION, "Artifact") }),
        code: "plan_subtask_not_closeable",
        path: "$.subtasks[0].description",
      },
      {
        name: "requires runnable subtask verification",
        input: buildInput({ subtaskDescription: omitSection(COMPLIANT_SUBTASK_DESCRIPTION, "Verify") }),
        code: "plan_verification_not_runnable",
        path: "$.subtasks[0].description",
      },
    ];

    for (const testCase of cases) {
      test(testCase.name, (): void => {
        const report = analyzePlanQuality(testCase.input, "strict");
        const errors = requiredErrors(report.issues);

        expect(report.handoffReady).toBeFalse();
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({
          code: testCase.code,
          severity: "error",
          path: testCase.path,
        });
      });
    }
  });

  test("treats missing optional context as warnings only", (): void => {
    const report = analyzePlanQuality(
      buildInput({
        taskDescription: [
          "Target files: src/parser.ts",
          "Acceptance: Malformed input is rejected.",
          "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and parser cases pass.",
          "Evidence: Append the command exit code and passing test count.",
          "Parallelism: This lane owns parser paths and is safe with docs work.",
        ].join("\n"),
        subtaskDescription: [
          "Artifact: tests/parser.test.ts malformed-input case",
          "Completion: Malformed input has a named assertion.",
          "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and malformed-input coverage passes.",
        ].join("\n"),
      }),
      "strict",
    );

    expect(report.handoffReady).toBeTrue();
    expect(report.summary).toEqual({ errors: 0, warnings: 2, total: 2 });
    expect(report.issues.map(({ code, severity, path }) => ({ code, severity, path }))).toEqual([
      { code: "plan_task_contract_missing", severity: "warning", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "warning", path: "$.tasks[0].description" },
    ]);
  });

  test("exempts explicit decision tasks from unresolved-choice errors", (): void => {
    const description = `${COMPLIANT_TASK_DESCRIPTION}\nDecision context: Decide whether retention is 7 or 30 days.`;
    const implementationReport = analyzePlanQuality(buildInput({ taskDescription: description }), "strict");
    const decisionReport = analyzePlanQuality(
      buildInput({ taskTitle: "[Decision] choose parser retention", taskDescription: description }),
      "strict",
    );

    expect(implementationReport.issues).toContainEqual(
      expect.objectContaining({
        code: "plan_decision_unresolved",
        severity: "error",
        path: "$.tasks[0].description",
      }),
    );
    expect(decisionReport.issues.some((issue) => issue.code === "plan_decision_unresolved")).toBeFalse();
    expect(decisionReport.handoffReady).toBeTrue();
  });

  test("allows atomic closure and decision tasks without subtasks", (): void => {
    for (const title of ["[Docs] update usage", "[Review] inspect diff", "[Fixes] resolve findings", "[Decision] select schema"]) {
      const report = analyzePlanQuality(buildInput({ omitSubtasks: true, taskTitle: title }), "strict");

      expect(report.issues.some((issue) => issue.code === "plan_task_not_decomposed"), title).toBeFalse();
    }
  });

  test("warns when an epic relies on a temporary source", (): void => {
    const report = analyzePlanQuality(
      buildInput({
        epicDescription: `${COMPLIANT_EPIC_DESCRIPTION}\nResearch: Use /tmp/parser-research.md as the planning source.`,
      }),
      "strict",
    );

    expect(report.handoffReady).toBeTrue();
    expect(report.summary).toEqual({ errors: 0, warnings: 1, total: 1 });
    expect(report.issues[0]).toMatchObject({
      code: "plan_source_not_durable",
      severity: "warning",
      path: "$.description",
    });
  });

  test("accepts runnable Verify sections and rejects blank, prose-only, or mid-line markers", (): void => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly description: string;
      readonly hasVerificationError: boolean;
    }> = [
      {
        name: "runnable",
        description: COMPLIANT_TASK_DESCRIPTION,
        hasVerificationError: false,
      },
      {
        name: "python command",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: run `python -m unittest tests.test_parser`; expect exit 0 and parser cases pass.",
        ),
        hasVerificationError: false,
      },
      {
        name: "npx command",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: $ npx vitest run tests/parser.test.ts; expect exit 0 and parser cases pass.",
        ),
        hasVerificationError: false,
      },
      {
        name: "dotnet command",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: run dotnet test Tests.csproj; expect exit 0 and all tests pass.",
        ),
        hasVerificationError: false,
      },
      {
        name: "maven command",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: run `mvn test`; expect exit 0 and all tests pass.",
        ),
        hasVerificationError: false,
      },
      {
        name: "gradle command",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: $ gradle test; expect exit 0 and all tests pass.",
        ),
        hasVerificationError: false,
      },
      {
        name: "command without expected result",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: run `bun test tests/parser.test.ts`",
        ),
        hasVerificationError: true,
      },
      {
        name: "blank",
        description: replaceSection(COMPLIANT_TASK_DESCRIPTION, "Verify", "Verify:"),
        hasVerificationError: true,
      },
      {
        name: "prose-only",
        description: replaceSection(COMPLIANT_TASK_DESCRIPTION, "Verify", "Verify: Run focused parser tests."),
        hasVerificationError: true,
      },
      {
        name: "tool name inside prose",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: Review bun test coverage for the parser.",
        ),
        hasVerificationError: true,
      },
      {
        name: "command-like prose",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verify: make sure tests pass; expect exit 0.",
        ),
        hasVerificationError: true,
      },
      {
        name: "mid-line",
        description: replaceSection(
          COMPLIANT_TASK_DESCRIPTION,
          "Verify",
          "Verification note: Verify: bun test tests/parser.test.ts",
        ),
        hasVerificationError: true,
      },
    ];

    for (const testCase of cases) {
      const report = analyzePlanQuality(buildInput({ taskDescription: testCase.description }), "strict");
      const hasVerificationError = report.issues.some(
        (issue) => issue.code === "plan_verification_not_runnable" && issue.path === "$.tasks[0].description",
      );

      expect(hasVerificationError, testCase.name).toBe(testCase.hasVerificationError);
    }
  });

  test("does not let blank markers consume the following section", (): void => {
    const report = analyzePlanQuality(
      buildInput({
        epicDescription: replaceSection(COMPLIANT_EPIC_DESCRIPTION, "Goal", "Goal:"),
        taskDescription: replaceSection(
          replaceSection(COMPLIANT_TASK_DESCRIPTION, "Target files", "Target files:"),
          "Acceptance",
          "Acceptance:",
        ),
        subtaskDescription: replaceSection(
          replaceSection(COMPLIANT_SUBTASK_DESCRIPTION, "Artifact", "Artifact:"),
          "Completion",
          "Completion:",
        ),
      }),
      "strict",
    );

    const missingMessages = report.issues.map((issue) => issue.message);
    expect(missingMessages).toContain("Missing Goal section.");
    expect(missingMessages).toContain("Missing Target files section.");
    expect(missingMessages).toContain("Missing Acceptance section.");
    expect(missingMessages).toContain("Missing Artifact section.");
    expect(missingMessages).toContain("Missing Completion section.");
  });

  test("allows resolved alternatives and illustrative examples", (): void => {
    const description = replaceSection(
      COMPLIANT_TASK_DESCRIPTION,
      "Acceptance",
      "Acceptance: Requests with either an expired token or revoked token return 401; malformed values such as blanks return invalid_input.",
    );
    const report = analyzePlanQuality(buildInput({ taskDescription: description }), "strict");

    expect(report.issues.some((issue) => issue.code === "plan_decision_unresolved")).toBeFalse();
  });

  test("counts only runnable or parent-linked subtask verification", (): void => {
    const report = analyzePlanQuality(
      buildInput({
        subtaskDescription: [
          "Artifact: tests/parser.test.ts malformed-input case",
          "Completion: Malformed input has a named assertion.",
          "Verify: Review bun test coverage for the parser.",
        ].join("\n"),
      }),
      "strict",
    );

    expect(report.coverage.subtasksWithVerification).toBe(0);
    expect(report.issues).toContainEqual(expect.objectContaining({
      code: "plan_verification_not_runnable",
      path: "$.subtasks[0].description",
      severity: "error",
    }));
  });

  test("returns issues in deterministic entity and rule order", (): void => {
    const input = buildInput({
      epicDescription: `${COMPLIANT_EPIC_DESCRIPTION}\nResearch: /tmp/epic-source.md`,
      omitTaskOwner: true,
      taskDescription: "Decide whether to load /tmp/task-source.md.",
      subtaskDescription: "Use /tmp/subtask-source.md.",
    });
    const first = analyzePlanQuality(input, "strict");
    const second = analyzePlanQuality(input, "strict");
    const selectStableFields = (issues: readonly PlanQualityIssue[]): ReadonlyArray<{
      code: string;
      severity: string;
      path: string;
    }> => issues.map(({ code, severity, path }) => ({ code, severity, path }));
    const expected = [
      { code: "plan_source_not_durable", severity: "warning", path: "$.description" },
      { code: "plan_task_contract_missing", severity: "error", path: "$.tasks[0].owner" },
      { code: "plan_task_contract_missing", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "warning", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "warning", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_task_contract_missing", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_verification_not_runnable", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_decision_unresolved", severity: "error", path: "$.tasks[0].description" },
      { code: "plan_source_not_durable", severity: "warning", path: "$.tasks[0].description" },
      { code: "plan_subtask_not_closeable", severity: "error", path: "$.subtasks[0].description" },
      { code: "plan_subtask_not_closeable", severity: "error", path: "$.subtasks[0].description" },
      { code: "plan_verification_not_runnable", severity: "error", path: "$.subtasks[0].description" },
      { code: "plan_source_not_durable", severity: "warning", path: "$.subtasks[0].description" },
    ];

    expect(selectStableFields(first.issues)).toEqual(expected);
    expect(selectStableFields(second.issues)).toEqual(expected);
  });

  test("does not copy secret-bearing source details into issue evidence", (): void => {
    const secret = "sk-live-do-not-leak";
    const report = analyzePlanQuality(
      buildInput({
        epicDescription: `${COMPLIANT_EPIC_DESCRIPTION}\nResearch: /tmp/${secret}.json?token=${secret}`,
      }),
      "strict",
    );
    const issue = report.issues.find((candidate) => candidate.code === "plan_source_not_durable");

    expect(issue).toBeDefined();
    expect(issue?.evidence).toBeString();
    expect(issue?.evidence).not.toContain(secret);
    expect(issue?.evidence).not.toContain(`token=${secret}`);
  });
});
