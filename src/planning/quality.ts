import type { CompactSubtaskSpec, CompactTaskSpec, ErrorCode } from "../domain/types";

import { pilotIssues, type PilotPlanInput } from "./pilot-plan";

export const PLAN_QUALITY_MODES = ["warn", "strict"] as const;

export type PlanQualityMode = (typeof PLAN_QUALITY_MODES)[number];
export type PlanQualitySeverity = "error" | "warning";

export interface PlanQualityIssue {
  readonly code: ErrorCode;
  readonly severity: PlanQualitySeverity;
  readonly path: string;
  readonly message: string;
  readonly evidence: string;
  readonly remediation: string;
}

export interface PlanQualitySummary {
  readonly errors: number;
  readonly warnings: number;
  readonly total: number;
}

export interface PlanQualityCoverage {
  readonly taskCount: number;
  readonly subtaskCount: number;
  readonly tasksWithOwner: number;
  readonly tasksWithRequiredSections: number;
  readonly tasksWithSubtasks: number;
  readonly subtasksWithCompletion: number;
  readonly subtasksWithVerification: number;
}

export interface PlanQualityReport {
  readonly mode: PlanQualityMode;
  readonly handoffReady: boolean;
  readonly summary: PlanQualitySummary;
  readonly coverage: PlanQualityCoverage;
  readonly issues: readonly PlanQualityIssue[];
}

export interface PlanQualityInput {
  readonly pilot: PilotPlanInput;
  readonly description: string;
  readonly tasks: readonly CompactTaskSpec[];
  readonly subtasks: readonly CompactSubtaskSpec[];
}

const TEMPORARY_SOURCE_PATTERN = /(?:\/(?:private\/)?tmp\/|\/\.codex\/attachments\/)/iu;
const EXPLICIT_COMMAND_PATTERN = /(?:^|[;\n])[ \t]*(?:`[^`\n]+`|\$[ \t]+\S[^;\n]*|run[ \t]+(?:`[^`\n]+`|\$[ \t]+\S[^;\n]*|[A-Za-z0-9_./:-]+(?:[ \t]+[^;\n]+)?))/imu;
const EXPECTED_RESULT_PATTERN = /(?:^|[;.\n])[ \t]*(?:expect(?:ed)?(?: result)?|assert(?:ion)?):?[ \t]+\S/imu;
const MANUAL_PROOF_PATTERN = /\bManual(?: steps)?:[\s\S]*\bExpected:/iu;
const PARENT_VERIFICATION_PATTERN = /\b(?:parent task|task verification|acceptance\s+[A-Z]+\d+)\b/iu;

function extractVerification(description: string): string | null {
  const marker = /(?:^|\n)[ \t]*Verify:[ \t]*/iu.exec(description);
  if (marker === null) {
    return null;
  }

  const tail = description.slice(marker.index + marker[0].length);
  const boundary = /(?:\n|\.\s+|\|\s*)(?:Evidence|Owner|Can run in parallel with|Blocked by|Blocks|Findings):/iu.exec(tail);
  return (boundary === null ? tail : tail.slice(0, boundary.index)).trim();
}

function isRunnableVerification(value: string | null): boolean {
  if (value === null || value.length === 0) {
    return false;
  }
  if (MANUAL_PROOF_PATTERN.test(value)) {
    return true;
  }
  if (PARENT_VERIFICATION_PATTERN.test(value)) {
    return true;
  }
  return EXPLICIT_COMMAND_PATTERN.test(value) && EXPECTED_RESULT_PATTERN.test(value);
}

function hasDirectSubtask(task: CompactTaskSpec, subtasks: readonly CompactSubtaskSpec[]): boolean {
  return subtasks.some(
    (subtask) => subtask.parent.kind === "temp_key" && subtask.parent.tempKey === task.tempKey,
  );
}

function appendTemporarySourceIssue(issues: PlanQualityIssue[], description: string, path: string): void {
  if (!TEMPORARY_SOURCE_PATTERN.test(description)) {
    return;
  }
  issues.push({
    code: "plan_source_not_durable",
    severity: "warning",
    path,
    message: "Plan relies on a temporary or machine-local source path.",
    evidence: "Detected a /tmp or .codex attachment path.",
    remediation: "Copy or summarize the required evidence in a durable repo-relative artifact and record its provenance.",
  });
}

export function analyzePlanQuality(input: PlanQualityInput, mode: PlanQualityMode): PlanQualityReport {
  const issues: PlanQualityIssue[] = [];
  const invalid = new Set<string>();
  for (const issue of pilotIssues(input.pilot)) {
    if (issue.task) invalid.add(issue.task);
    issues.push({
      code: issue.task ? "plan_task_contract_missing" : "plan_epic_contract_missing",
      severity: "error", path: issue.path, message: issue.message, evidence: issue.message,
      remediation: issue.path.includes(".criteria")
        ? "Name an observable result and its proof. For example, two callbacks send one request. Attach the request count."
        : issue.message,
    });
  }
  appendTemporarySourceIssue(issues, input.description, "$.description");
  input.tasks.forEach((task, i) => appendTemporarySourceIssue(issues, task.description, `$.tasks[${i}].description`));
  input.subtasks.forEach((task, i) => appendTemporarySourceIssue(issues, task.description, `$.subtasks[${i}].description`));
  const errors = issues.filter(i => i.severity === "error").length;
  return {
    mode, handoffReady: !errors, issues,
    summary: { errors, warnings: issues.length - errors, total: issues.length },
    coverage: {
      taskCount: input.tasks.length, subtaskCount: input.subtasks.length,
      tasksWithOwner: input.tasks.filter(t => t.owner?.trim()).length,
      tasksWithRequiredSections: input.tasks.length - invalid.size,
      tasksWithSubtasks: input.tasks.filter(t => hasDirectSubtask(t, input.subtasks)).length,
      subtasksWithCompletion: input.subtasks.filter(t => /(?:Completion|Done when):\s*\S/i.test(t.description)).length,
      subtasksWithVerification: input.subtasks.filter(t => isRunnableVerification(extractVerification(t.description))).length,
    },
  };
}
