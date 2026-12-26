import { parsePilotPlan, planFieldPath, type IdeaSelection, type IdeaSource, type PilotPlanInput } from "../planning/pilot-plan";
import { isValidCompactTempKey, parseCompactEntityRef } from "./arg-parser";

import {
  VALID_STATUSES,
  type CompactDependencySpec,
  type CompactSubtaskSpec,
  type CompactTaskSpec,
} from "../domain/types";
import { isObjectRecord } from "../domain/validation";

/**
 * Structured (JSON) input for `epic create --from-file`. Field values are
 * passed through verbatim — no pipe-splitting — so descriptions may contain
 * `|`, regex characters, and newlines without any escaping.
 *
 * Reference convention matches compact specs: `@key` resolves a temp key
 * declared in the same plan; any other string is treated as an existing UUID.
 */
export interface EpicFilePlan {
  readonly title: string;
  readonly description: string;
  readonly status?: string;
  readonly pilot: PilotPlanInput;
  readonly taskSpecs: CompactTaskSpec[];
  readonly subtaskSpecs: CompactSubtaskSpec[];
  readonly dependencySpecs: CompactDependencySpec[];
}

export interface EpicFilePlanIssue {
  readonly path: string;
  readonly message: string;
}

export type EpicFilePlanResult =
  | { readonly ok: true; readonly plan: EpicFilePlan }
  | { readonly ok: false; readonly issues: EpicFilePlanIssue[] };

const TOP_LEVEL_KEYS = new Set(["title", "description", "status", "tasks", "subtasks", "deps", "pilot", "ideas"]);
const IDEA_KEYS = new Set(["selectedIds", "sources"]);
const SOURCE_KEYS = new Set(["ideaId", "revision", "taskKeys"]);
const TASK_KEYS = new Set(["key", "title", "description", "status", "owner"]);
const SUBTASK_KEYS = new Set(["parent", "key", "title", "description", "status"]);
const DEP_KEYS = new Set(["source", "dependsOn"]);

function unknownKeyIssues(record: Record<string, unknown>, allowed: ReadonlySet<string>, path: string): EpicFilePlanIssue[] {
  return Object.keys(record)
    .filter((key) => !allowed.has(key))
    .map((key) => ({
      path: planFieldPath(path, key),
      message: `Unknown key '${key}'. Allowed keys: ${[...allowed].join(", ")}.`,
    }));
}

function readRequiredString(record: Record<string, unknown>, key: string, path: string, issues: EpicFilePlanIssue[]): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push({ path: `${path}.${key}`, message: `'${key}' must be a non-empty string.` });
    return "";
  }
  return value;
}

function readOptionalStatus(record: Record<string, unknown>, path: string, issues: EpicFilePlanIssue[]): string | undefined {
  const value = record["status"];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || !(VALID_STATUSES as readonly string[]).includes(value)) {
    issues.push({ path: `${path}.status`, message: `'status' must be one of ${VALID_STATUSES.join(", ")}.` });
    return undefined;
  }
  return value;
}

function readOptionalOwner(record: Record<string, unknown>, path: string, issues: EpicFilePlanIssue[]): string | undefined {
  const value = record["owner"];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim().length === 0) {
    issues.push({ path: `${path}.owner`, message: "'owner' must be a non-empty string when present." });
    return undefined;
  }
  return value.trim();
}

function readTempKey(record: Record<string, unknown>, key: string, path: string, issues: EpicFilePlanIssue[]): string {
  const value = readRequiredString(record, key, path, issues);
  if (value.length > 0 && !isValidCompactTempKey(value)) {
    issues.push({
      path: `${path}.${key}`,
      message: `'${key}' must use letters, numbers, dot, dash, or underscore (got '${value}').`,
    });
  }
  return value;
}

function readIdeas(value: unknown, issues: EpicFilePlanIssue[]): IdeaSelection | undefined {
  if (value === undefined) return undefined;
  if (!isObjectRecord(value)) {
    issues.push({ path: "$.ideas", message: "Supply an object with selectedIds and sources." });
    return undefined;
  }
  issues.push(...unknownKeyIssues(value, IDEA_KEYS, "$.ideas"));
  function strings(items: unknown, path: string): string[] {
    if (!Array.isArray(items) || !items.length || items.some(item => typeof item !== "string" || !item.trim())) {
      issues.push({ path, message: "Supply a non-empty array of non-blank strings." });
      return [];
    }
    if (new Set(items).size !== items.length) issues.push({ path, message: "Remove duplicate entries." });
    return items;
  }
  const selectedIds = strings(value.selectedIds, "$.ideas.selectedIds");
  if (!Array.isArray(value.sources) || !value.sources.length) {
    issues.push({ path: "$.ideas.sources", message: "Supply one source per selected idea." });
    return undefined;
  }
  const sources: IdeaSource[] = [];
  for (const [index, raw] of value.sources.entries()) {
    const path = `$.ideas.sources[${index}]`;
    if (!isObjectRecord(raw)) {
      issues.push({ path, message: "Each source must be an object." });
      continue;
    }
    issues.push(...unknownKeyIssues(raw, SOURCE_KEYS, path));
    const ideaId = readRequiredString(raw, "ideaId", path, issues);
    const taskKeys = strings(raw.taskKeys, `${path}.taskKeys`);
    const revision = raw.revision;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
      issues.push({ path: `${path}.revision`, message: "Supply the positive integer revision read with the discussion." });
      continue;
    }
    sources.push({ ideaId, revision, taskKeys });
  }
  return { selectedIds, sources };
}

export function parseEpicFilePlan(content: string): EpicFilePlanResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    // Parser diagnostics can quote arbitrary fragments of the input.
    return { ok: false, issues: [{ path: "$", message: "Invalid JSON. Check quotes, commas and matching brackets." }] };
  }

  if (!isObjectRecord(parsed)) {
    return { ok: false, issues: [{ path: "$", message: "Plan must be a JSON object." }] };
  }

  const issues: EpicFilePlanIssue[] = [];
  issues.push(...unknownKeyIssues(parsed, TOP_LEVEL_KEYS, "$"));

  const title = readRequiredString(parsed, "title", "$", issues);
  const description = readRequiredString(parsed, "description", "$", issues);
  const status = readOptionalStatus(parsed, "$", issues);

  const taskSpecs: CompactTaskSpec[] = [];
  const subtaskSpecs: CompactSubtaskSpec[] = [];
  const dependencySpecs: CompactDependencySpec[] = [];
  const seenTempKeys = new Set<string>();

  const rawTasks = parsed["tasks"] ?? [];
  if (!Array.isArray(rawTasks)) {
    issues.push({ path: "$.tasks", message: "'tasks' must be an array." });
  } else {
    for (const [index, rawTask] of rawTasks.entries()) {
      const path = `$.tasks[${index}]`;
      if (!isObjectRecord(rawTask)) {
        issues.push({ path, message: "Task entries must be objects." });
        continue;
      }
      issues.push(...unknownKeyIssues(rawTask, TASK_KEYS, path));
      const tempKey = readTempKey(rawTask, "key", path, issues);
      const taskTitle = readRequiredString(rawTask, "title", path, issues);
      const taskDescription = readRequiredString(rawTask, "description", path, issues);
      const taskStatus = readOptionalStatus(rawTask, path, issues);
      const taskOwner = readOptionalOwner(rawTask, path, issues);
      if (tempKey.length > 0 && seenTempKeys.has(tempKey)) {
        issues.push({ path: `${path}.key`, message: `Duplicate temp key '${tempKey}'.` });
      }
      seenTempKeys.add(tempKey);
      taskSpecs.push({
        tempKey,
        title: taskTitle,
        description: taskDescription,
        ...(taskStatus !== undefined ? { status: taskStatus } : {}),
        ...(taskOwner !== undefined ? { owner: taskOwner } : {}),
      });
    }
  }

  const rawSubtasks = parsed["subtasks"] ?? [];
  if (!Array.isArray(rawSubtasks)) {
    issues.push({ path: "$.subtasks", message: "'subtasks' must be an array." });
  } else {
    for (const [index, rawSubtask] of rawSubtasks.entries()) {
      const path = `$.subtasks[${index}]`;
      if (!isObjectRecord(rawSubtask)) {
        issues.push({ path, message: "Subtask entries must be objects." });
        continue;
      }
      issues.push(...unknownKeyIssues(rawSubtask, SUBTASK_KEYS, path));
      const parentRef = readRequiredString(rawSubtask, "parent", path, issues);
      const tempKey = readTempKey(rawSubtask, "key", path, issues);
      const subtaskTitle = readRequiredString(rawSubtask, "title", path, issues);
      const subtaskDescription = readRequiredString(rawSubtask, "description", path, issues);
      const subtaskStatus = readOptionalStatus(rawSubtask, path, issues);
      if (tempKey.length > 0 && seenTempKeys.has(tempKey)) {
        issues.push({ path: `${path}.key`, message: `Duplicate temp key '${tempKey}'.` });
      }
      seenTempKeys.add(tempKey);
      subtaskSpecs.push({
        parent: parseCompactEntityRef(parentRef),
        tempKey,
        title: subtaskTitle,
        description: subtaskDescription,
        ...(subtaskStatus !== undefined ? { status: subtaskStatus } : {}),
      });
    }
  }

  const rawDeps = parsed["deps"] ?? [];
  if (!Array.isArray(rawDeps)) {
    issues.push({ path: "$.deps", message: "'deps' must be an array." });
  } else {
    for (const [index, rawDep] of rawDeps.entries()) {
      const path = `$.deps[${index}]`;
      if (!isObjectRecord(rawDep)) {
        issues.push({ path, message: "Dependency entries must be objects." });
        continue;
      }
      issues.push(...unknownKeyIssues(rawDep, DEP_KEYS, path));
      const source = readRequiredString(rawDep, "source", path, issues);
      const dependsOn = readRequiredString(rawDep, "dependsOn", path, issues);
      dependencySpecs.push({
        source: parseCompactEntityRef(source),
        dependsOn: parseCompactEntityRef(dependsOn),
      });
    }
  }

  if (parsed.pilot === undefined) {
    issues.push({ path: "$.pilot", message: "Include a top-level pilot object with the reviewed plan. Use an empty object to save a draft." });
    return { ok: false, issues };
  }
  const pilot = parsePilotPlan(parsed.pilot, {
    description, status, taskSpecs, subtaskSpecs, dependencySpecs,
  }, issues);
  const ideas = readIdeas(parsed.ideas, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    plan: {
      title,
      description,
      pilot: ideas ? { ...pilot, ideas } : pilot,
      ...(status !== undefined ? { status } : {}),
      taskSpecs,
      subtaskSpecs,
      dependencySpecs,
    },
  };
}
