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
  readonly pilot?: PilotPlanInput;
  readonly title: string;
  readonly description: string;
  readonly tasks: readonly CompactTaskSpec[];
  readonly subtasks: readonly CompactSubtaskSpec[];
}

interface SectionRule {
  readonly label: string;
  readonly pattern: RegExp;
  readonly severity: PlanQualitySeverity;
  readonly remediation: string;
}

const EPIC_CONTRACT_RULES: readonly SectionRule[] = [
  {
    label: "Goal",
    pattern: /(?:^|\n)[ \t]*Goal:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Goal:` with the concrete user or system outcome.",
  },
  {
    label: "In scope",
    pattern: /(?:^|\n)[ \t]*In scope:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `In scope:` with the bounded behavior and artifacts this epic owns.",
  },
  {
    label: "Out of scope",
    pattern: /(?:^|\n)[ \t]*Out of scope:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Out of scope:` with the nearest excluded work or an explicit justified `None`.",
  },
  {
    label: "Success",
    pattern: /(?:^|\n)[ \t]*Success:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Success:` with observable end-state behavior.",
  },
  {
    label: "Verification gates",
    pattern: /(?:^|\n)[ \t]*Verification gates:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Verification gates:` naming the checks that must pass before handoff.",
  },
] as const;

const TASK_CONTRACT_RULES: readonly SectionRule[] = [
  {
    label: "Target files",
    pattern: /(?:^|\n)[ \t]*Target (?:files(?:\/logs)?|scope|surfaces|artifacts|commands|tests|inputs):[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Target files:` or another explicit `Target ...:` section with concrete artifacts.",
  },
  {
    label: "Read first",
    pattern: /(?:^|\n)[ \t]*Read first:[ \t]*\S/iu,
    severity: "warning",
    remediation: "Add `Read first:` with the existing symbol, test, or pattern the owner must follow.",
  },
  {
    label: "Do not touch",
    pattern: /(?:^|\n)[ \t]*(?:Do not touch|Out of scope):[ \t]*\S/iu,
    severity: "warning",
    remediation: "Add `Do not touch:` or task-local `Out of scope:` with the nearest risky adjacent work.",
  },
  {
    label: "Acceptance",
    pattern: /(?:^|\n)[ \t]*(?:Acceptance|Success(?: criteria)?):[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Acceptance:` with observable behavior and failure boundaries.",
  },
  {
    label: "Evidence",
    pattern: /(?:^|\n)[ \t]*Evidence:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Evidence:` describing the command output, test count, log, or artifact to submit.",
  },
  {
    label: "Parallelism",
    pattern: /(?:^|\n)[ \t]*Parallelism:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Parallelism:` naming safe peers and disjoint paths, or the blocking task references.",
  },
] as const;

const SUBTASK_CLOSE_RULES: readonly SectionRule[] = [
  {
    label: "Artifact",
    pattern: /(?:^|\n)[ \t]*Artifact:[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Artifact:` with the file, symbol, fixture, document, or output this step owns.",
  },
  {
    label: "Completion",
    pattern: /(?:^|\n)[ \t]*(?:Completion|Done when):[ \t]*\S/iu,
    severity: "error",
    remediation: "Add `Completion:` with an observable done condition.",
  },
] as const;

const DECISION_TASK_PATTERN = /^\[(?:Decision|Research|Spike)\]/iu;
const DECOMPOSITION_EXEMPT_TASK_PATTERN = /^\[(?:Docs?|Documentation|Review|Fixes|Decision|Research|Spike)\]/iu;
const TEMPORARY_SOURCE_PATTERN = /(?:\/(?:private\/)?tmp\/|\/\.codex\/attachments\/)/iu;
const EXPLICIT_COMMAND_PATTERN = /(?:^|[;\n])[ \t]*(?:`[^`\n]+`|\$[ \t]+\S[^;\n]*|run[ \t]+(?:`[^`\n]+`|\$[ \t]+\S[^;\n]*|[A-Za-z0-9_./:-]+(?:[ \t]+[^;\n]+)?))/imu;
const EXPECTED_RESULT_PATTERN = /(?:^|[;.\n])[ \t]*(?:expect(?:ed)?(?: result)?|assert(?:ion)?):?[ \t]+\S/imu;
const MANUAL_PROOF_PATTERN = /\bManual(?: steps)?:[\s\S]*\bExpected:/iu;
const PARENT_VERIFICATION_PATTERN = /\b(?:parent task|task verification|acceptance\s+[A-Z]+\d+)\b/iu;

const UNRESOLVED_DECISION_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: "decide whether", pattern: /\bdecide whether\b/iu },
  { label: "choose between", pattern: /\bchoose between\b/iu },
  { label: "decision pending", pattern: /\bdecision pending\b/iu },
  { label: "to be decided", pattern: /\bto be decided\b/iu },
  { label: "TBD", pattern: /\bTBD\b/iu },
  { label: "if needed", pattern: /\bif needed\b/iu },
  { label: "where practical", pattern: /\bwhere practical\b/iu },
  { label: "where useful", pattern: /\bwhere useful\b/iu },
  { label: "when feasible", pattern: /\bwhen feasible\b/iu },
  { label: "if the team prefers", pattern: /\bif (?:the )?team prefers\b/iu },
] as const;

function hasAllSections(description: string, rules: readonly SectionRule[]): boolean {
  return rules.every((rule) => rule.pattern.test(description));
}

function appendMissingSectionIssues(
  issues: PlanQualityIssue[],
  description: string,
  path: string,
  rules: readonly SectionRule[],
  code: ErrorCode,
): void {
  for (const rule of rules) {
    if (rule.pattern.test(description)) {
      continue;
    }
    issues.push({
      code,
      severity: rule.severity,
      path,
      message: `Missing ${rule.label} section.`,
      evidence: `No '${rule.label}:' marker was found.`,
      remediation: rule.remediation,
    });
  }
}

function extractVerification(description: string): string | null {
  const marker = /(?:^|\n)[ \t]*Verify:[ \t]*/iu.exec(description);
  if (marker === null) {
    return null;
  }

  const tail = description.slice(marker.index + marker[0].length);
  const boundary = /(?:\n|\.\s+|\|\s*)(?:Evidence|Owner|Can run in parallel with|Blocked by|Blocks|Findings):/iu.exec(tail);
  return (boundary === null ? tail : tail.slice(0, boundary.index)).trim();
}

function isRunnableVerification(value: string | null, allowParentReference: boolean): boolean {
  if (value === null || value.length === 0) {
    return false;
  }
  if (MANUAL_PROOF_PATTERN.test(value)) {
    return true;
  }
  if (allowParentReference && PARENT_VERIFICATION_PATTERN.test(value)) {
    return true;
  }
  return EXPLICIT_COMMAND_PATTERN.test(value) && EXPECTED_RESULT_PATTERN.test(value);
}

function findUnresolvedDecision(description: string): string | null {
  for (const candidate of UNRESOLVED_DECISION_PATTERNS) {
    if (candidate.pattern.test(description)) {
      return candidate.label;
    }
  }
  return null;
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
  if (input.pilot) {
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
        subtasksWithVerification: input.subtasks.filter(t => isRunnableVerification(extractVerification(t.description), true)).length,
      },
    };
  }

  appendMissingSectionIssues(
    issues,
    input.description,
    "$.description",
    EPIC_CONTRACT_RULES,
    "plan_epic_contract_missing",
  );
  appendTemporarySourceIssue(issues, input.description, "$.description");

  if (input.tasks.length === 0) {
    issues.push({
      code: "plan_task_contract_missing",
      severity: "error",
      path: "$.tasks",
      message: "Execution-ready plans require at least one task.",
      evidence: "The tasks array is empty.",
      remediation: "Define a task and its expected result, or omit --quality to save a reviewed draft.",
    });
  }

  let tasksWithOwner = 0;
  let tasksWithRequiredSections = 0;
  let tasksWithSubtasks = 0;
  for (const [index, task] of input.tasks.entries()) {
    const basePath = `$.tasks[${index}]`;
    const taskHasSubtask = hasDirectSubtask(task, input.subtasks);
    if (taskHasSubtask) {
      tasksWithSubtasks += 1;
    } else if (!DECOMPOSITION_EXEMPT_TASK_PATTERN.test(task.title)) {
      issues.push({
        code: "plan_task_not_decomposed",
        severity: "error",
        path: basePath,
        message: "Behavior-changing task has no atomic subtask.",
        evidence: "No subtask references this task's temp key as its parent.",
        remediation: "Add at least one artifact/completion/verification subtask, or split/reclassify the task as an atomic docs, review, fixes, decision, research, or spike task.",
      });
    }

    if (task.owner !== undefined && task.owner.trim().length > 0) {
      tasksWithOwner += 1;
    } else {
      issues.push({
        code: "plan_task_contract_missing",
        severity: "error",
        path: `${basePath}.owner`,
        message: "Task has no planned owner or lane.",
        evidence: "The owner field is absent or blank.",
        remediation: "Set a lane-style owner such as `api-lane`, `ui-lane`, or `review-lane`.",
      });
    }

    const verification = extractVerification(task.description);
    const hasRunnableVerification = isRunnableVerification(verification, false);
    const contractComplete = hasAllSections(task.description, TASK_CONTRACT_RULES)
      && hasRunnableVerification;
    if (contractComplete) {
      tasksWithRequiredSections += 1;
    }
    appendMissingSectionIssues(
      issues,
      task.description,
      `${basePath}.description`,
      TASK_CONTRACT_RULES,
      "plan_task_contract_missing",
    );

    if (!hasRunnableVerification) {
      issues.push({
        code: "plan_verification_not_runnable",
        severity: "error",
        path: `${basePath}.description`,
        message: "Task verification is not copy-pasteable and has no explicit manual proof.",
        evidence: verification === null
          ? "No 'Verify:' marker was found."
          : "The Verify section has no recognized command or Manual steps plus Expected result.",
        remediation: "Use `Verify: run COMMAND; expect RESULT.` with COMMAND wrapped in backticks, a `$ COMMAND` form, or `Manual steps:` plus `Expected:`.",
      });
    }

    if (!DECISION_TASK_PATTERN.test(task.title)) {
      const unresolved = findUnresolvedDecision(task.description);
      if (unresolved !== null) {
        issues.push({
          code: "plan_decision_unresolved",
          severity: "error",
          path: `${basePath}.description`,
          message: `Implementation task contains unresolved decision language: ${unresolved}.`,
          evidence: `Detected unresolved phrase '${unresolved}'.`,
          remediation: "Resolve the choice during planning or create a blocking `[Decision]`, `[Research]`, or `[Spike]` task.",
        });
      }
    }

    appendTemporarySourceIssue(issues, task.description, `${basePath}.description`);
  }

  let subtasksWithCompletion = 0;
  let subtasksWithVerification = 0;
  for (const [index, subtask] of input.subtasks.entries()) {
    const path = `$.subtasks[${index}].description`;
    if (/(?:^|\n)[ \t]*(?:Completion|Done when):[ \t]*\S/iu.test(subtask.description)) {
      subtasksWithCompletion += 1;
    }
    appendMissingSectionIssues(
      issues,
      subtask.description,
      path,
      SUBTASK_CLOSE_RULES,
      "plan_subtask_not_closeable",
    );
    const verification = extractVerification(subtask.description);
    const hasRunnableVerification = isRunnableVerification(verification, true);
    if (hasRunnableVerification) {
      subtasksWithVerification += 1;
    } else {
      issues.push({
        code: "plan_verification_not_runnable",
        severity: "error",
        path,
        message: "Subtask verification is neither runnable nor linked to parent proof.",
        evidence: verification === null
          ? "No 'Verify:' marker was found."
          : "The Verify section has no recognized command, manual proof, or parent verification reference.",
        remediation: "Add an explicit `run`, backtick, or `$` command with its expected result, manual proof, or `Verify: parent task verification`.",
      });
    }
    appendTemporarySourceIssue(issues, subtask.description, path);
  }

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.length - errors;

  return {
    mode,
    handoffReady: errors === 0,
    summary: {
      errors,
      warnings,
      total: issues.length,
    },
    coverage: {
      taskCount: input.tasks.length,
      subtaskCount: input.subtasks.length,
      tasksWithOwner,
      tasksWithRequiredSections,
      tasksWithSubtasks,
      subtasksWithCompletion,
      subtasksWithVerification,
    },
    issues,
  };
}
