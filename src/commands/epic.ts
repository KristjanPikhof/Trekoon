import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import {
  SEARCH_REPLACE_FIELDS,
  describeCompactPipeIssue,
  endsWithBareCompactPipe,
  findUnknownOption,
  hasFlag,
  isValidCompactTempKey,
  normalizeOptionAliases,
  type OptionAliasConflict,
  parseArgs,
  parseCompactEntityRef,
  parseCompactFields,
  parseCsvEnumOption,
  parseStrictNonNegativeInt,
  parseStrictPositiveInt,
  readEnumOption,
  readMissingOptionValue,
  readOption,
  readOptions,
  readUnexpectedPositionals,
  resolvePreviewApplyMode,
  suggestOptions,
} from "./arg-parser";
import { pilotReadiness, type PilotPlanInput } from "../planning/pilot-plan";
import { formatPilotOverview } from "../pilot/presentation";
import { readPilotPlan } from "../storage/pilot-plan";
import { replyFromCheckIn } from "./board-inbox";
import { parseEpicFilePlan } from "./epic-from-file";
import { unexpectedFailureResult } from "./error-utils";
import { buildTaskReadiness } from "./task-readiness";

import { MutationService } from "../domain/mutation-service";
import { TrackerDomain } from "../domain/tracker-domain";
import {
  COMPACT_TEMP_KEY_PREFIX,
  VALID_STATUSES,
  type CompactBatchResultContract,
  type CompactDependencySpec,
  type CompactEntityRef,
  type CompactSubtaskSpec,
  type CompactTaskSpec,
  type EpicRecord,
  type SearchEntityMatch,
  type StatusCascadePlan,
} from "../domain/types";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import {
  analyzePlanQuality,
  PLAN_QUALITY_MODES,
  type PlanQualityMode,
  type PlanQualityReport,
} from "../planning/quality";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { buildEpicExportBundle } from "../export/build-epic-export-bundle";
import { resolveExportPath } from "../export/path";
import { renderMarkdown } from "../export/render-markdown";
import { atomicWrite, ExportWriteError } from "../export/write";
import { openTrekoonDatabase, writeTransaction, type TrekoonDatabase } from "../storage/database";
import { resolveStoragePaths } from "../storage/path";

function formatEpic(epic: EpicRecord): string {
  return `${epic.id} | ${epic.title} | ${epic.status}`;
}

function isValidTaskSpecStatus(status: string): boolean {
  return (VALID_STATUSES as readonly string[]).includes(status);
}

const VIEW_MODES = ["table", "compact", "tree", "detail"] as const;
const LIST_VIEW_MODES = ["table", "compact"] as const;
const DEFAULT_LIST_LIMIT = 10;
const DEFAULT_OPEN_STATUSES = ["in_progress", "todo"] as const;
export const EPIC_PLAN_MAX_BYTES = 1024 * 1024;
const CREATE_OPTIONS = ["title", "t", "description", "d", "status", "s", "task", "subtask", "dep", "from-file", "dry-run", "quality"] as const;
const LIST_OPTIONS = ["status", "s", "limit", "l", "cursor", "all", "view"] as const;
const REPLY_OPTIONS = ["ref", "text", "request-id", "owner", "lead"] as const;
const SHOW_OPTIONS = ["view", "all"] as const;
const SEARCH_OPTIONS = ["fields", "preview"] as const;
const REPLACE_OPTIONS = ["search", "replace", "fields", "preview", "apply"] as const;
const EXPAND_OPTIONS = ["task", "subtask", "dep"] as const;
const UPDATE_OPTIONS = ["all", "ids", "append", "description", "d", "status", "s", "title", "t"] as const;
const EXPORT_OPTIONS = ["path", "overwrite"] as const;
const STATUS_CASCADE_UPDATE_STATUSES = ["done", "todo"] as const;
const DESCRIPTION_OPTION_ALIASES = [{ canonical: "description", aliases: ["desc"] }] as const;
const DEPENDENCY_OPTION_ALIASES = [{
  canonical: "dep",
  aliases: ["deps", "dependency", "dependencies", "dependancy", "dependancies"],
  multiple: true,
}] as const;
const CREATE_OPTION_ALIASES = [...DESCRIPTION_OPTION_ALIASES, ...DEPENDENCY_OPTION_ALIASES] as const;
const EXPAND_OPTION_ALIASES = DEPENDENCY_OPTION_ALIASES;
const UPDATE_OPTION_ALIASES = DESCRIPTION_OPTION_ALIASES;

function parseStatusCsv(rawStatuses: string | undefined): string[] | undefined {
  if (rawStatuses === undefined) {
    return undefined;
  }

  return rawStatuses
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function prefixedOptions(options: readonly string[]): string[] {
  return options.map((option) => `--${option}`);
}

function unknownOption(command: string, option: string, allowedOptions: readonly string[]): CliResult {
  const suggestions = suggestOptions(option, allowedOptions).map((suggestion) => `--${suggestion}`);
  const suggestionMessage = suggestions.length > 0 ? ` Did you mean ${suggestions.join(" or ")}?` : "";
  return failResult({
    command,
    human: `Unknown option --${option}.${suggestionMessage}`,
    data: {
      option: `--${option}`,
      allowedOptions: prefixedOptions(allowedOptions),
      suggestions,
    },
    error: {
      code: "unknown_option",
      message: `Unknown option --${option}`,
    },
  });
}

function optionAliasConflict(command: string, conflict: OptionAliasConflict): CliResult {
  const options = conflict.keys.map((key) => `--${key}`);
  return failResult({
    command,
    human: `Conflicting values for --${conflict.canonical}: ${options.join(" and ")}. Use only --${conflict.canonical}.`,
    data: {
      code: "invalid_input",
      canonicalOption: `--${conflict.canonical}`,
      conflictingOptions: options,
    },
    error: {
      code: "invalid_input",
      message: `Conflicting values for --${conflict.canonical}`,
    },
  });
}

function invalidSearchInput(command: string, human: string, message: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command,
    human,
    data,
    error: {
      code: "invalid_input",
      message,
    },
  });
}

function formatSearchHuman(matches: readonly SearchEntityMatch[], emptyMessage: string): string {
  if (matches.length === 0) {
    return emptyMessage;
  }

  return matches
    .map(
      (match) =>
        `${match.kind} ${match.id}: ${match.fields
          .map((field) => `${field.field}(${field.count}) "${field.snippet}"`)
          .join(", ")}`,
    )
    .join("\n");
}

function getStatusPriority(status: string): number {
  if (status === "in_progress") {
    return 0;
  }

  if (status === "todo") {
    return 1;
  }

  return 2;
}

function sortByStatusPriority(epics: readonly EpicRecord[]): EpicRecord[] {
  return [...epics].sort((left, right) => {
    const byStatus = getStatusPriority(left.status) - getStatusPriority(right.status);
    if (byStatus !== 0) {
      return byStatus;
    }

    const byCreatedAt = left.createdAt - right.createdAt;
    if (byCreatedAt !== 0) {
      return byCreatedAt;
    }

    return left.id.localeCompare(right.id);
  });
}

interface PaginationMeta {
  readonly hasMore: boolean;
  readonly nextCursor: string | null;
}

function filterSortAndLimitEpics(epics: readonly EpicRecord[], options: {
  includeAll: boolean;
  statuses: readonly string[] | undefined;
  limit: number | undefined;
  cursor: number;
}): { epics: EpicRecord[]; pagination: PaginationMeta } {
  const { includeAll, statuses, limit, cursor } = options;
  const selectedStatuses = includeAll ? undefined : (statuses ?? DEFAULT_OPEN_STATUSES);
  const selectedEpics = selectedStatuses === undefined ? [...epics] : epics.filter((epic) => selectedStatuses.includes(epic.status));
  const sortedEpics = sortByStatusPriority(selectedEpics);

  if (includeAll) {
    return {
      epics: sortedEpics,
      pagination: {
        hasMore: false,
        nextCursor: null,
      },
    };
  }

  const effectiveLimit = limit ?? DEFAULT_LIST_LIMIT;
  const pagedEpics = sortedEpics.slice(cursor, cursor + effectiveLimit);
  const nextIndex = cursor + pagedEpics.length;
  const hasMore = nextIndex < sortedEpics.length;
  return {
    epics: pagedEpics,
    pagination: {
      hasMore,
      nextCursor: hasMore ? `${nextIndex}` : null,
    },
  };
}

function invalidEpicListInput(human: string, message: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command: "epic.list",
    human,
    data,
    error: {
      code: "invalid_input",
      message,
    },
  });
}

function failMissingOptionValue(command: string, option: string): CliResult {
  return failResult({
    command,
    human: `Option --${option} requires a value.`,
    data: {
      code: "invalid_input",
      option,
    },
    error: {
      code: "invalid_input",
      message: `Option --${option} requires a value`,
    },
  });
}

function parseIdsOption(rawIds: string | undefined): string[] {
  if (rawIds === undefined) {
    return [];
  }

  return rawIds
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function appendLine(existing: string, line: string): string {
  return existing.length > 0 ? `${existing}\n${line}` : line;
}

function isStatusCascadeUpdateStatus(status: string | undefined): status is (typeof STATUS_CASCADE_UPDATE_STATUSES)[number] {
  return status === "done" || status === "todo";
}

function buildStatusCascadeData(plan: StatusCascadePlan): Record<string, unknown> {
  return {
    mode: "descendants",
    root: {
      kind: plan.rootKind,
      id: plan.rootId,
    },
    targetStatus: plan.targetStatus,
    atomic: plan.atomic,
    changedIds: plan.changedIds,
    unchangedIds: plan.unchangedIds,
    counts: plan.counts,
  };
}

function formatStatusCascadeHuman(entityLabel: string, plan: StatusCascadePlan): string {
  return `Cascade updated ${entityLabel} ${plan.rootId} to ${plan.targetStatus} (${plan.counts.changed} changed, ${plan.counts.unchanged} unchanged; epics=${plan.counts.changedEpics}, tasks=${plan.counts.changedTasks}, subtasks=${plan.counts.changedSubtasks})`;
}

function failCascadeStatusUpdate(command: string, entityLabel: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command,
    human: `${entityLabel} descendant cascade requires --status done or --status todo and does not support --append, --description, or --title.`,
    data: {
      code: "invalid_input",
      ...data,
    },
    error: {
      code: "invalid_input",
      message: `${entityLabel} descendant cascade requires status-only done/todo mode`,
    },
  });
}

function formatEpicListTable(epics: readonly EpicRecord[]): string {
  const rows = epics.map((epic) => [epic.id, epic.title, epic.status]);
  return formatHumanTable(["ID", "TITLE", "STATUS"], rows, { wrapColumns: [1] });
}

function formatEpicShowCompact(tree: {
  id: string;
  title: string;
  status: string;
  tasks: ReadonlyArray<{
    id: string;
    title: string;
    status: string;
    owner: string | null;
    subtasks: ReadonlyArray<{ id: string; title: string; status: string }>;
  }>;
}): string {
  const humanLines: string[] = [`${tree.id} | ${tree.title} | ${tree.status}`];

  for (const task of tree.tasks) {
    const ownerSuffix = task.owner !== null ? ` | owner=${task.owner}` : "";
    humanLines.push(`  task ${task.id} | ${task.title} | ${task.status}${ownerSuffix}`);
    for (const subtask of task.subtasks) {
      humanLines.push(`    subtask ${subtask.id} | ${subtask.title} | ${subtask.status}`);
    }
  }

  return humanLines.join("\n");
}

function formatEpicShowDetailed(tree: {
  id: string;
  title: string;
  description: string;
  status: string;
  tasks: ReadonlyArray<{
    id: string;
    title: string;
    description: string;
    status: string;
    owner: string | null;
    subtasks: ReadonlyArray<{ id: string; title: string; description: string; status: string }>;
  }>;
}): string {
  const humanLines: string[] = [`${tree.id} | ${tree.title} | ${tree.status} | desc=${tree.description}`];

  for (const task of tree.tasks) {
    const ownerSuffix = task.owner !== null ? ` | owner=${task.owner}` : "";
    humanLines.push(`  task ${task.id} | ${task.title} | ${task.status}${ownerSuffix} | desc=${task.description}`);
    for (const subtask of task.subtasks) {
      humanLines.push(`    subtask ${subtask.id} | ${subtask.title} | ${subtask.status} | desc=${subtask.description}`);
    }
  }

  return humanLines.join("\n");
}

function formatEpicShowTable(tree: {
  id: string;
  title: string;
  description: string;
  status: string;
  tasks: ReadonlyArray<{
    id: string;
    title: string;
    description: string;
    status: string;
    owner: string | null;
    subtasks: ReadonlyArray<{ id: string; title: string; description: string; status: string }>;
  }>;
}): string {
  const sections: string[] = [];
  sections.push("EPIC");
  sections.push(
    formatHumanTable(["ID", "TITLE", "STATUS", "DESCRIPTION"], [[tree.id, tree.title, tree.status, tree.description]], {
      wrapColumns: [1, 3],
    }),
  );

  if (tree.tasks.length === 0) {
    sections.push("\nTASKS\nNo tasks found.");
    sections.push("\nSUBTASKS\nNo subtasks found.");
    return sections.join("\n");
  }

  sections.push("\nTASKS");
  sections.push(
    formatHumanTable(
      ["ID", "TITLE", "STATUS", "OWNER", "DESCRIPTION"],
      tree.tasks.map((task) => [task.id, task.title, task.status, task.owner ?? "", task.description]),
      { wrapColumns: [1, 4] },
    ),
  );

  const subtaskRows = tree.tasks.flatMap((task) =>
    task.subtasks.map((subtask) => [subtask.id, task.id, subtask.title, subtask.status, subtask.description]),
  );
  if (subtaskRows.length === 0) {
    sections.push("\nSUBTASKS\nNo subtasks found.");
    return sections.join("\n");
  }

  sections.push("\nSUBTASKS");
  sections.push(formatHumanTable(["ID", "TASK", "TITLE", "STATUS", "DESCRIPTION"], subtaskRows, { wrapColumns: [2, 4] }));
  return sections.join("\n");
}

function failFromError(error: unknown, command: string): CliResult {
  return unexpectedFailureResult(error, {
    command,
    human: "Unexpected epic command failure",
  });
}

function failBatchSpec(command: string, human: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command,
    human,
    data,
    error: {
      code: "invalid_input",
      message: human,
    },
  });
}

function formatPlanQualityHuman(report: PlanQualityReport): string {
  const { errors, warnings } = report.summary;
  const readiness = report.handoffReady ? "handoff ready" : "handoff not ready";
  return `Plan quality (${report.mode}): ${errors} error(s), ${warnings} warning(s); ${readiness}.`;
}

function withPlanQualityFailure(result: CliResult, report: PlanQualityReport): CliResult {
  const failureData = typeof result.data === "object" && result.data !== null && !Array.isArray(result.data)
    ? result.data as Record<string, unknown>
    : { failureData: result.data };
  return {
    ...result,
    human: `${result.human}\n${formatPlanQualityHuman(report)}`,
    data: {
      ...failureData,
      quality: report,
    },
  };
}

function failUnexpectedPositionals(command: string, unexpected: readonly string[]): CliResult {
  return failBatchSpec(command, `Unexpected positional arguments: ${unexpected.join(", ")}.`, {
    unexpectedPositionals: unexpected,
  });
}

class EpicPlanInputError extends Error {
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown>) {
    super(message);
    this.name = "EpicPlanInputError";
    this.details = details;
  }
}

function assertPlanSizeWithinLimit(source: string, sizeBytes: number): void {
  if (sizeBytes <= EPIC_PLAN_MAX_BYTES) {
    return;
  }
  throw new EpicPlanInputError(
    `--from-file ${source} exceeds the maximum plan size of ${EPIC_PLAN_MAX_BYTES} bytes.`,
    { source, sizeBytes, maxBytes: EPIC_PLAN_MAX_BYTES },
  );
}

function readPlanFile(path: string, displayPath: string): string {
  const stats = statSync(path);
  if (!stats.isFile()) {
    throw new EpicPlanInputError(`--from-file ${displayPath} must be a regular file.`, {
      fromFile: displayPath,
      fileType: "non_regular",
    });
  }
  assertPlanSizeWithinLimit(displayPath, stats.size);
  return readFileSync(path, "utf8");
}

async function readStdinPlan(): Promise<string> {
  const reader = Bun.stdin.stream().getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      totalBytes += next.value.byteLength;
      assertPlanSizeWithinLimit("-", totalBytes);
      chunks.push(decoder.decode(next.value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

function failEmptyCompactField(command: string, option: string, index: number, rawSpec: string, field: string): CliResult {
  const label = option === "task" ? "Task" : "Subtask";
  let human = `${label} spec ${index + 1} is missing a ${field}.`;
  if (field === "description" && endsWithBareCompactPipe(rawSpec)) {
    human += " Spec ends with a bare `|` — the trailing `|` is not a terminator and creates an empty description field. Drop the trailing `|` and write an actual description.";
  }
  return failBatchSpec(command, human, {
    option,
    index,
    rawSpec,
    field,
  });
}

function validateCompactEntityRef(
  command: string,
  option: string,
  index: number,
  rawSpec: string,
  label: string,
  reference: CompactEntityRef,
): CliResult | undefined {
  if (reference.kind === "temp_key" && !isValidCompactTempKey(reference.tempKey)) {
    return failBatchSpec(command, `${label} in --${option} spec ${index + 1} must use ${COMPACT_TEMP_KEY_PREFIX}<temp-key> with letters, numbers, dot, dash, or underscore.`, {
      option,
      index,
      rawSpec,
      reference,
    });
  }

  if (reference.kind === "id" && reference.id.trim().length === 0) {
    return failBatchSpec(command, `${label} in --${option} spec ${index + 1} is required.`, {
      option,
      index,
      rawSpec,
      reference,
    });
  }

  return undefined;
}

function parseExpandTaskSpecs(rawSpecs: readonly string[]): { specs: CompactTaskSpec[]; error?: CliResult } {
  const specs: CompactTaskSpec[] = [];
  const seenTempKeys = new Set<string>();

  for (const [index, rawSpec] of rawSpecs.entries()) {
    const parsed = parseCompactFields(rawSpec);
    if (parsed.invalidEscape !== null) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Invalid escape sequence ${parsed.invalidEscape} in --task spec ${index + 1}.`, {
          option: "task",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.hasDanglingEscape) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Trailing escape in --task spec ${index + 1}.`, {
          option: "task",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.fields.length < 3 || parsed.fields.length > 5) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Task specs must use <temp-key>|<title>|<description>[|<status>[|<owner>]] in --task spec ${index + 1}. ${describeCompactPipeIssue(rawSpec)}`, {
          option: "task",
          index,
          rawSpec,
          fields: parsed.fields,
        }),
      };
    }

    const tempKey = parsed.fields[0] ?? "";
    const title = parsed.fields[1] ?? "";
    const description = parsed.fields[2] ?? "";
    const status = parsed.fields[3] ?? "";
    const owner = (parsed.fields[4] ?? "").trim();
    if (status.length > 0 && !isValidTaskSpecStatus(status)) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Invalid status '${status}' in --task spec ${index + 1}. Use one of ${VALID_STATUSES.join(", ")} (or leave the field empty for todo). A raw | inside the description shifts later fields — escape it as \\|.`, {
          option: "task",
          index,
          rawSpec,
          status,
          allowedStatuses: [...VALID_STATUSES],
        }),
      };
    }
    if (!tempKey || !isValidCompactTempKey(tempKey)) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Task spec ${index + 1} must start with a temp key like seed-1.`, {
          option: "task",
          index,
          rawSpec,
          tempKey,
        }),
      };
    }

    if (seenTempKeys.has(tempKey)) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Duplicate temp key '${tempKey}' across --task specs.`, {
          option: "task",
          index,
          rawSpec,
          tempKey,
        }),
      };
    }

    if (!title || title.trim().length === 0) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Task spec ${index + 1} is missing a title.`, {
          option: "task",
          index,
          rawSpec,
        }),
      };
    }

    if (description.trim().length === 0) {
      return {
        specs: [],
        error: failEmptyCompactField("epic.expand", "task", index, rawSpec, "description"),
      };
    }

    seenTempKeys.add(tempKey);
    const spec: CompactTaskSpec = {
      tempKey,
      title,
      description,
      ...(status.length > 0 ? { status } : {}),
      ...(owner.length > 0 ? { owner } : {}),
    };
    specs.push(spec);
  }

  return { specs };
}

function parseExpandSubtaskSpecs(rawSpecs: readonly string[]): { specs: CompactSubtaskSpec[]; error?: CliResult } {
  const specs: CompactSubtaskSpec[] = [];
  const seenTempKeys = new Set<string>();

  for (const [index, rawSpec] of rawSpecs.entries()) {
    const parsed = parseCompactFields(rawSpec);
    if (parsed.invalidEscape !== null) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Invalid escape sequence ${parsed.invalidEscape} in --subtask spec ${index + 1}.`, {
          option: "subtask",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.hasDanglingEscape) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Trailing escape in --subtask spec ${index + 1}.`, {
          option: "subtask",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.fields.length !== 4 && parsed.fields.length !== 5) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Subtask specs must use <parent-ref>|<temp-key>|<title>|<description> or <parent-ref>|<temp-key>|<title>|<description>|<status> in --subtask spec ${index + 1}. ${describeCompactPipeIssue(rawSpec)}`, {
          option: "subtask",
          index,
          rawSpec,
          fields: parsed.fields,
        }),
      };
    }

    const parent = parseCompactEntityRef(parsed.fields[0] ?? "");
    const parentError = validateCompactEntityRef("epic.expand", "subtask", index, rawSpec, "Parent ref", parent);
    if (parentError !== undefined) {
      return { specs: [], error: parentError };
    }

    const tempKey = parsed.fields[1] ?? "";
    const title = parsed.fields[2] ?? "";
    const description = parsed.fields[3] ?? "";
    const status = parsed.fields[4] ?? "";
    if (!tempKey || !isValidCompactTempKey(tempKey)) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Subtask spec ${index + 1} must include a valid temp key.`, {
          option: "subtask",
          index,
          rawSpec,
          tempKey,
        }),
      };
    }

    if (seenTempKeys.has(tempKey)) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Duplicate temp key '${tempKey}' across --subtask specs.`, {
          option: "subtask",
          index,
          rawSpec,
          tempKey,
        }),
      };
    }

    if (!title || title.trim().length === 0) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Subtask spec ${index + 1} is missing a title.`, {
          option: "subtask",
          index,
          rawSpec,
        }),
      };
    }

    if (description.trim().length === 0) {
      return {
        specs: [],
        error: failEmptyCompactField("epic.expand", "subtask", index, rawSpec, "description"),
      };
    }

    seenTempKeys.add(tempKey);
    const spec: CompactSubtaskSpec = status.length > 0
      ? { parent, tempKey, title, description, status }
      : { parent, tempKey, title, description };
    specs.push(spec);
  }

  return { specs };
}

function parseExpandDependencySpecs(rawSpecs: readonly string[]): { specs: CompactDependencySpec[]; error?: CliResult } {
  const specs: CompactDependencySpec[] = [];

  for (const [index, rawSpec] of rawSpecs.entries()) {
    const parsed = parseCompactFields(rawSpec);
    if (parsed.invalidEscape !== null) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Invalid escape sequence ${parsed.invalidEscape} in --dep spec ${index + 1}.`, {
          option: "dep",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.hasDanglingEscape) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Trailing escape in --dep spec ${index + 1}.`, {
          option: "dep",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.fields.length !== 2) {
      return {
        specs: [],
        error: failBatchSpec("epic.expand", `Dependency specs must use <source-ref>|<depends-on-ref> in --dep spec ${index + 1}.`, {
          option: "dep",
          index,
          rawSpec,
          fields: parsed.fields,
        }),
      };
    }

    const source = parseCompactEntityRef(parsed.fields[0] ?? "");
    const sourceError = validateCompactEntityRef("epic.expand", "dep", index, rawSpec, "Source ref", source);
    if (sourceError !== undefined) {
      return { specs: [], error: sourceError };
    }

    const dependsOn = parseCompactEntityRef(parsed.fields[1] ?? "");
    const dependsOnError = validateCompactEntityRef("epic.expand", "dep", index, rawSpec, "Depends-on ref", dependsOn);
    if (dependsOnError !== undefined) {
      return { specs: [], error: dependsOnError };
    }

    specs.push({ source, dependsOn });
  }

  return { specs };
}

function findDuplicateExpandTempKey(tasks: readonly CompactTaskSpec[], subtasks: readonly CompactSubtaskSpec[]): string | null {
  const seen = new Set<string>();
  for (const task of tasks) {
    seen.add(task.tempKey);
  }

  for (const subtask of subtasks) {
    if (seen.has(subtask.tempKey)) {
      return subtask.tempKey;
    }

    seen.add(subtask.tempKey);
  }

  return null;
}

export async function runEpic(context: CliContext): Promise<CliResult> {
  let database: TrekoonDatabase | undefined;

  try {
    database = openTrekoonDatabase(context.cwd);
    const parsed = parseArgs(context.args);
    const subcommand: string | undefined = parsed.positional[0];
    const domain = new TrackerDomain(database.db);
    const mutations = new MutationService(database.db, context.cwd);

    switch (subcommand) {
      case "reply": {
        const unknown = findUnknownOption(parsed, REPLY_OPTIONS);
        if (unknown) return unknownOption("epic.reply", unknown, REPLY_OPTIONS);
        try {
          const message = replyFromCheckIn(database.db, context.cwd, parsed);
          return okResult({ command: "epic.reply", human: `Replied to ${message.replyTo} as ${message.author}.`, data: { message } });
        } catch (error) {
          return failFromError(error, "epic.reply");
        }
      }
      case "create": {
        const normalized = normalizeOptionAliases(parsed, CREATE_OPTION_ALIASES);
        if (normalized.conflict !== undefined) {
          return optionAliasConflict("epic.create", normalized.conflict);
        }
        const commandParsed = normalized.parsed;
        const missingCreateOption =
          readMissingOptionValue(commandParsed.missingOptionValues, "title", "t") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "description", "d") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "task", "subtask", "dep") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "from-file", "quality");
        if (missingCreateOption !== undefined) {
          return failMissingOptionValue("epic.create", missingCreateOption);
        }

        const createUnknownOption = findUnknownOption(commandParsed, CREATE_OPTIONS);
        if (createUnknownOption !== undefined) {
          return unknownOption("epic.create", createUnknownOption, CREATE_OPTIONS);
        }

        const unexpectedPositionals = readUnexpectedPositionals(commandParsed, 1);
        if (unexpectedPositionals.length > 0) {
          return failUnexpectedPositionals("epic.create", unexpectedPositionals);
        }

        // --dry-run is a flag; if the parser captured a following token as its
        // value, failing fast beats silently performing a real write.
        const dryRunValue = readOption(commandParsed.options, "dry-run");
        if (dryRunValue !== undefined) {
          return failBatchSpec("epic.create", `--dry-run takes no value (got '${dryRunValue}'). Pass it as a bare flag.`, {
            value: dryRunValue,
          });
        }
        const dryRun: boolean = hasFlag(commandParsed.flags, "dry-run");
        const fromFile: string | undefined = readOption(commandParsed.options, "from-file");
        const rawQualityMode: string | undefined = readOption(commandParsed.options, "quality");
        const qualityMode: PlanQualityMode | undefined = readEnumOption(commandParsed.options, PLAN_QUALITY_MODES, "quality");
        if (rawQualityMode !== undefined && qualityMode === undefined) {
          return failBatchSpec(
            "epic.create",
            `Invalid --quality value '${rawQualityMode}'. Expected one of: ${PLAN_QUALITY_MODES.join(", ")}.`,
            { value: rawQualityMode, allowedValues: PLAN_QUALITY_MODES },
          );
        }
        if (qualityMode !== undefined && fromFile === undefined) {
          return failBatchSpec(
            "epic.create",
            "--quality requires --from-file so quality issues can point to stable JSON paths.",
            { quality: qualityMode },
          );
        }

        let title: string | undefined = readOption(commandParsed.options, "title", "t");
        let description: string | undefined = readOption(commandParsed.options, "description", "d");
        let status: string | undefined = readOption(commandParsed.options, "status", "s");

        const taskSpecs = readOptions(commandParsed.optionEntries, "task");
        const subtaskSpecs = readOptions(commandParsed.optionEntries, "subtask");
        const dependencySpecs = readOptions(commandParsed.optionEntries, "dep");

        let pilot: PilotPlanInput | undefined;
        let planTasks: CompactTaskSpec[];
        let planSubtasks: CompactSubtaskSpec[];
        let planDeps: CompactDependencySpec[];
        let qualityReport: PlanQualityReport | undefined;

        if (fromFile !== undefined) {
          const inlineOptionsProvided =
            title !== undefined ||
            description !== undefined ||
            status !== undefined ||
            taskSpecs.length > 0 ||
            subtaskSpecs.length > 0 ||
            dependencySpecs.length > 0;
          if (inlineOptionsProvided) {
            return failBatchSpec("epic.create", "--from-file is mutually exclusive with --title/--description/--status/--task/--subtask/--dep. Put the whole plan in the file.", {
              fromFile,
            });
          }

          let content: string;
          try {
            content = fromFile === "-" ? await readStdinPlan() : readPlanFile(resolve(context.cwd, fromFile), fromFile);
          } catch (error: unknown) {
            if (error instanceof EpicPlanInputError) {
              return failBatchSpec("epic.create", error.message, {
                fromFile,
                ...error.details,
              });
            }
            const message = error instanceof Error ? error.message : String(error);
            return failBatchSpec("epic.create", `Cannot read --from-file ${fromFile}: ${message}`, {
              fromFile,
            });
          }

          const planResult = parseEpicFilePlan(content);
          if (!planResult.ok) {
            return failResult({
              command: "epic.create",
              human: `Invalid plan file:\n${planResult.issues.map((issue) => `  ${issue.path}: ${issue.message}`).join("\n")}`,
              data: {
                fromFile,
                issues: planResult.issues,
              },
              error: {
                code: "invalid_input",
                message: "Invalid --from-file plan",
              },
            });
          }

          pilot = planResult.plan.pilot;
          title = planResult.plan.title;
          description = planResult.plan.description;
          status = planResult.plan.status;
          planTasks = planResult.plan.taskSpecs;
          planSubtasks = planResult.plan.subtaskSpecs;
          planDeps = planResult.plan.dependencySpecs;

          if (qualityMode !== undefined) {
            qualityReport = analyzePlanQuality(
              {
                title: planResult.plan.title,
                description: planResult.plan.description,
                tasks: planResult.plan.taskSpecs,
                subtasks: planResult.plan.subtaskSpecs,
              },
              qualityMode,
            );
            if (qualityMode === "strict" && !qualityReport.handoffReady) {
              const errorIssues = qualityReport.issues.filter((issue) => issue.severity === "error");
              return failResult({
                command: "epic.create",
                human: [
                  `Plan quality validation failed with ${qualityReport.summary.errors} error(s) and ${qualityReport.summary.warnings} warning(s).`,
                  ...errorIssues.map((issue) => `  ${issue.path}: ${issue.message} ${issue.remediation}`),
                ].join("\n"),
                data: { fromFile, quality: qualityReport },
                error: {
                  code: "invalid_input",
                  message: "Plan quality validation failed",
                },
              });
            }
          }
        } else {
          const parsedTasks = parseExpandTaskSpecs(taskSpecs);
          if (parsedTasks.error !== undefined) {
            return parsedTasks.error;
          }

          const parsedSubtasks = parseExpandSubtaskSpecs(subtaskSpecs);
          if (parsedSubtasks.error !== undefined) {
            return parsedSubtasks.error;
          }

          const parsedDeps = parseExpandDependencySpecs(dependencySpecs);
          if (parsedDeps.error !== undefined) {
            return parsedDeps.error;
          }

          planTasks = parsedTasks.specs;
          planSubtasks = parsedSubtasks.specs;
          planDeps = parsedDeps.specs;
        }

        const duplicateTempKey = findDuplicateExpandTempKey(planTasks, planSubtasks);
        if (duplicateTempKey !== null) {
          return failBatchSpec("epic.create", `Duplicate temp key '${duplicateTempKey}' across --task and --subtask specs. Temp keys share one flat namespace per epic create — prefix subtask temp keys with the parent task key (e.g. sub-<task-key>-tests) to disambiguate.`, {
            tempKey: duplicateTempKey,
          });
        }

        if (dryRun) {
          let validated: ReturnType<MutationService["validateEpicGraph"]>;
          try {
            validated = mutations.validateEpicGraph({
              pilot,
              title: title ?? "",
              description: description ?? "",
              status,
              taskSpecs: planTasks,
              subtaskSpecs: planSubtasks,
              dependencySpecs: planDeps,
            });
          } catch (error: unknown) {
            if (qualityReport === undefined) {
              throw error;
            }
            return withPlanQualityFailure(failFromError(error, "epic.create"), qualityReport);
          }
          const humanLines: string[] = [
            `Dry run: would create epic "${validated.epic.title}" (${validated.epic.status}) with ${validated.tasks.length} task(s), ${validated.subtasks.length} subtask(s), and ${validated.dependencies.length} dependenc${validated.dependencies.length === 1 ? "y" : "ies"}.`,
          ];
          for (const task of validated.tasks) {
            const mapping = validated.result.mappings.find((candidate) => candidate.kind === "task" && candidate.id === task.id);
            humanLines.push(`  task ${mapping?.tempKey ?? task.id} | ${task.title} | ${task.status}${task.owner !== null ? ` | ${task.owner}` : ""} | desc=${task.description.length} chars`);
          }
          for (const subtask of validated.subtasks) {
            const mapping = validated.result.mappings.find((candidate) => candidate.kind === "subtask" && candidate.id === subtask.id);
            humanLines.push(`  subtask ${mapping?.tempKey ?? subtask.id} (parent ${subtask.taskId}) | ${subtask.title} | ${subtask.status} | desc=${subtask.description.length} chars`);
          }
          if (qualityReport !== undefined) {
            humanLines.push(formatPlanQualityHuman(qualityReport));
          }
          if (validated.pilot) humanLines.push("Pilot plan: " + pilotReadiness(validated.pilot).status);
          humanLines.push("No changes written.");

          return okResult({
            command: "epic.create",
            human: humanLines.join("\n"),
            data: {
              dryRun: true,
              ...(validated.pilot ? { pilot: validated.pilot, readiness: pilotReadiness(validated.pilot) } : {}),
              source: fromFile !== undefined ? "file" : "flags",
              epic: { title: validated.epic.title, status: validated.epic.status },
              counts: validated.result.counts,
              tasks: validated.tasks.map((task) => {
                const mapping = validated.result.mappings.find((candidate) => candidate.kind === "task" && candidate.id === task.id);
                return {
                  tempKey: mapping?.tempKey ?? task.id,
                  title: task.title,
                  status: task.status,
                  owner: task.owner,
                  descriptionChars: task.description.length,
                };
              }),
              subtasks: validated.subtasks.map((subtask) => {
                const mapping = validated.result.mappings.find((candidate) => candidate.kind === "subtask" && candidate.id === subtask.id);
                return {
                  parent: subtask.taskId,
                  tempKey: mapping?.tempKey ?? subtask.id,
                  title: subtask.title,
                  status: subtask.status,
                  descriptionChars: subtask.description.length,
                };
              }),
              dependencies: validated.dependencies,
              result: validated.result,
              warnings: [],
              ...(qualityReport !== undefined ? { quality: qualityReport } : {}),
            },
          });
        }

        if (!pilot && planTasks.length === 0 && planSubtasks.length === 0 && planDeps.length === 0) {
          let epic: EpicRecord;
          try {
            epic = mutations.createEpic({
              title: title ?? "",
              description: description ?? "",
              status,
            });
          } catch (error: unknown) {
            if (qualityReport === undefined) {
              throw error;
            }
            return withPlanQualityFailure(failFromError(error, "epic.create"), qualityReport);
          }

          return okResult({
            command: "epic.create",
            human: [
              `Created epic ${formatEpic(epic)}`,
              ...(qualityReport !== undefined ? [formatPlanQualityHuman(qualityReport)] : []),
            ].join("\n"),
            data: {
              epic,
              ...(qualityReport !== undefined ? { quality: qualityReport } : {}),
            },
          });
        }

        let created: ReturnType<MutationService["createEpicGraph"]>;
        try {
          created = mutations.createEpicGraph({
            pilot,
            title: title ?? "",
            description: description ?? "",
            status,
            taskSpecs: planTasks,
            subtaskSpecs: planSubtasks,
            dependencySpecs: planDeps,
          });
        } catch (error: unknown) {
          if (qualityReport === undefined) {
            throw error;
          }
          return withPlanQualityFailure(failFromError(error, "epic.create"), qualityReport);
        }

        return okResult({
          command: "epic.create",
          human: [
            ...(created.pilot ? ["Pilot plan: " + pilotReadiness(created.pilot).status] : []),
            `Created epic ${formatEpic(created.epic)} with ${created.tasks.length} task(s), ${created.subtasks.length} subtask(s), and ${created.dependencies.length} dependenc${created.dependencies.length === 1 ? "y" : "ies"}.`,
            ...(qualityReport !== undefined ? [formatPlanQualityHuman(qualityReport)] : []),
          ].join("\n"),
          data: {
            epic: created.epic,
            ...(created.pilot ? { pilot: created.pilot, readiness: pilotReadiness(created.pilot) } : {}),
            tasks: created.tasks,
            subtasks: created.subtasks,
            dependencies: created.dependencies,
            result: created.result,
            ...(qualityReport !== undefined ? { quality: qualityReport } : {}),
          },
        });
      }
      case "expand": {
        const normalized = normalizeOptionAliases(parsed, EXPAND_OPTION_ALIASES);
        const commandParsed = normalized.parsed;
        const expandUnknownOption = findUnknownOption(commandParsed, EXPAND_OPTIONS);
        if (expandUnknownOption !== undefined) {
          return unknownOption("epic.expand", expandUnknownOption, EXPAND_OPTIONS);
        }

        const missingExpandOption = readMissingOptionValue(commandParsed.missingOptionValues, "task", "subtask", "dep");
        if (missingExpandOption !== undefined) {
          return failMissingOptionValue("epic.expand", missingExpandOption);
        }

        const unexpectedPositionals = readUnexpectedPositionals(commandParsed, 2);
        if (unexpectedPositionals.length > 0) {
          return failUnexpectedPositionals("epic.expand", unexpectedPositionals);
        }

        const epicId: string = commandParsed.positional[1] ?? "";
        if (epicId.trim().length === 0) {
          return failBatchSpec("epic.expand", "Provide an epic id for epic expand.", {
            id: epicId,
          });
        }

        const taskSpecs = readOptions(commandParsed.optionEntries, "task");
        const subtaskSpecs = readOptions(commandParsed.optionEntries, "subtask");
        const dependencySpecs = readOptions(commandParsed.optionEntries, "dep");
        if (taskSpecs.length === 0 && subtaskSpecs.length === 0 && dependencySpecs.length === 0) {
          return failBatchSpec("epic.expand", "Provide at least one --task, --subtask, or --dep spec.", {});
        }

        const parsedTasks = parseExpandTaskSpecs(taskSpecs);
        if (parsedTasks.error !== undefined) {
          return parsedTasks.error;
        }

        const parsedSubtasks = parseExpandSubtaskSpecs(subtaskSpecs);
        if (parsedSubtasks.error !== undefined) {
          return parsedSubtasks.error;
        }

        const parsedDeps = parseExpandDependencySpecs(dependencySpecs);
        if (parsedDeps.error !== undefined) {
          return parsedDeps.error;
        }

        const duplicateTempKey = findDuplicateExpandTempKey(parsedTasks.specs, parsedSubtasks.specs);
        if (duplicateTempKey !== null) {
          return failBatchSpec("epic.expand", `Duplicate temp key '${duplicateTempKey}' across --task and --subtask specs. Temp keys share one flat namespace per epic expand — prefix subtask temp keys with the parent task key (e.g. sub-<task-key>-tests) to disambiguate.`, {
            tempKey: duplicateTempKey,
          });
        }

        const created = mutations.expandEpic({
          epicId,
          taskSpecs: parsedTasks.specs,
          subtaskSpecs: parsedSubtasks.specs,
          dependencySpecs: parsedDeps.specs,
        });
        const result: CompactBatchResultContract & {
          counts: { tasks: number; subtasks: number; dependencies: number };
        } = created.result;
        return okResult({
          command: "epic.expand",
          human: `Expanded epic ${epicId} with ${created.tasks.length} task(s), ${created.subtasks.length} subtask(s), and ${created.dependencies.length} dependenc${created.dependencies.length === 1 ? "y" : "ies"}.`,
          data: {
            epicId,
            tasks: created.tasks,
            subtasks: created.subtasks,
            dependencies: created.dependencies,
            result,
          },
        });
      }
      case "list": {
        const listUnknownOption = findUnknownOption(parsed, LIST_OPTIONS);
        if (listUnknownOption !== undefined) {
          return unknownOption("epic.list", listUnknownOption, LIST_OPTIONS);
        }

        const unexpectedListPositionals = readUnexpectedPositionals(parsed, 1);
        if (unexpectedListPositionals.length > 0) {
          return failUnexpectedPositionals("epic.list", unexpectedListPositionals);
        }

        const missingListOption =
          readMissingOptionValue(parsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(parsed.missingOptionValues, "limit", "l") ??
          readMissingOptionValue(parsed.missingOptionValues, "cursor") ??
          readMissingOptionValue(parsed.missingOptionValues, "view");
        if (missingListOption !== undefined) {
          return failMissingOptionValue("epic.list", missingListOption);
        }

        const includeAll: boolean = hasFlag(parsed.flags, "all");
        const rawStatuses: string | undefined = readOption(parsed.options, "status", "s");
        const rawLimit: string | undefined = readOption(parsed.options, "limit", "l");
        const rawCursor: string | undefined = readOption(parsed.options, "cursor");
        const rawView: string | undefined = readOption(parsed.options, "view");
        const view = readEnumOption(parsed.options, VIEW_MODES, "view");
        if (rawView !== undefined && view === undefined) {
          return invalidEpicListInput("Invalid --view value. Use: table, compact", "Invalid --view value", {
            view: rawView,
            allowedViews: LIST_VIEW_MODES,
          });
        }

        if (view !== undefined && view !== "table" && view !== "compact") {
          return invalidEpicListInput("Invalid --view for epic list. Use: table, compact", "Invalid --view for epic list", {
            view,
            allowedViews: LIST_VIEW_MODES,
          });
        }

        if (includeAll && rawStatuses !== undefined) {
          return invalidEpicListInput("Use either --all or --status, not both.", "--all and --status are mutually exclusive", {
            code: "invalid_input",
            flags: ["all", "status"],
          });
        }

        if (includeAll && rawLimit !== undefined) {
          return invalidEpicListInput("Use either --all or --limit, not both.", "--all and --limit are mutually exclusive", {
            code: "invalid_input",
            flags: ["all", "limit"],
          });
        }

        const statuses = parseStatusCsv(rawStatuses);
        if (rawStatuses !== undefined && statuses !== undefined && statuses.length === 0) {
          return invalidEpicListInput("Invalid --status value. Provide at least one status.", "Invalid --status value", {
            code: "invalid_input",
            status: rawStatuses,
          });
        }

        const limit = parseStrictPositiveInt(rawLimit);
        if (Number.isNaN(limit)) {
          return invalidEpicListInput("Invalid --limit value. Use an integer >= 1.", "Invalid --limit value", {
            code: "invalid_input",
            limit: rawLimit,
          });
        }

        const cursor = parseStrictNonNegativeInt(rawCursor) ?? 0;
        if (Number.isNaN(cursor)) {
          return invalidEpicListInput("Invalid --cursor value. Use an integer >= 0.", "Invalid --cursor value", {
            code: "invalid_input",
            cursor: rawCursor,
          });
        }

        if (includeAll && rawCursor !== undefined) {
          return invalidEpicListInput("Use either --all or --cursor, not both.", "--all and --cursor are mutually exclusive", {
            code: "invalid_input",
            flags: ["all", "cursor"],
          });
        }

        const listed = filterSortAndLimitEpics(domain.listEpics(), {
          includeAll,
          statuses,
          limit,
          cursor,
        });
        const epics = listed.epics;
        const listView = view ?? "table";
        const human = epics.length === 0 ? "No epics found." : listView === "compact" ? epics.map(formatEpic).join("\n") : formatEpicListTable(epics);

        return okResult({
          command: "epic.list",
          human,
          data: { epics },
          ...(context.mode === "human"
            ? {}
            : {
                meta: {
                  pagination: listed.pagination,
                  defaults: {
                    statuses: !includeAll && statuses === undefined ? [...DEFAULT_OPEN_STATUSES] : null,
                    limit: !includeAll && limit === undefined ? DEFAULT_LIST_LIMIT : null,
                    cursor: rawCursor === undefined ? 0 : null,
                    view: view === undefined ? "table" : null,
                  },
                  filters: {
                    statuses: includeAll ? null : (statuses ?? [...DEFAULT_OPEN_STATUSES]),
                    includeAll,
                  },
                  truncation: {
                    applied: listed.pagination.hasMore,
                    returned: epics.length,
                    limit: includeAll ? null : (limit ?? DEFAULT_LIST_LIMIT),
                  },
                },
              }),
        });
      }
      case "show": {
        const showUnknownOption = findUnknownOption(parsed, SHOW_OPTIONS);
        if (showUnknownOption !== undefined) {
          return unknownOption("epic.show", showUnknownOption, SHOW_OPTIONS);
        }

        const unexpectedShowPositionals = readUnexpectedPositionals(parsed, 2);
        if (unexpectedShowPositionals.length > 0) {
          return failUnexpectedPositionals("epic.show", unexpectedShowPositionals);
        }

        const missingShowOption = readMissingOptionValue(parsed.missingOptionValues, "view");
        if (missingShowOption !== undefined) {
          return failMissingOptionValue("epic.show", missingShowOption);
        }

        const epicId: string = parsed.positional[1] ?? "";
        const includeAll: boolean = hasFlag(parsed.flags, "all");
        const rawView: string | undefined = readOption(parsed.options, "view");
        const view = readEnumOption(parsed.options, VIEW_MODES, "view");
        if (rawView !== undefined && view === undefined) {
          return failResult({
            command: "epic.show",
            human: "Invalid --view value. Use: table, compact, tree, detail",
            data: { view: rawView, allowedViews: VIEW_MODES },
            error: {
              code: "invalid_input",
              message: "Invalid --view value",
            },
          });
        }

        const pilot = readPilotPlan(database.db, epicId);
        const overview = pilot ? domain.readPilotOverview(epicId) : null;
        const pilotData = overview ? { pilot, readiness: overview.readiness } : {};
        if (overview && view === undefined && !includeAll) {
          return okResult({
            command: "epic.show",
            human: formatPilotOverview(overview),
            data: {
              ...pilotData,epicId,version:overview.version,
              tasks: overview.tasks.map(({ id, title, state, blockers, dependencies }) => ({ id, title, state, blockers, dependencies })),
              next: `trekoon pilot resume ${epicId}`,
            },
          });
        }
        const effectiveView = view ?? (context.mode === "human" ? "table" : includeAll ? "detail" : "tree");

        if (effectiveView === "compact") {
          const epic = domain.getEpicOrThrow(epicId);

          return okResult({
            command: "epic.show",
            human: formatEpic(epic),
            data: { epic, ...pilotData },
          });
        }

        if (effectiveView === "tree") {
          const tree = domain.buildEpicTree(epicId);

          return okResult({
            command: "epic.show",
            human: formatEpicShowCompact(tree),
            data: { tree, ...pilotData },
          });
        }

        const tree = domain.buildEpicTreeDetailed(epicId);

        return okResult({
          command: "epic.show",
          human: effectiveView === "table" ? formatEpicShowTable(tree) : formatEpicShowDetailed(tree),
          data: { tree, ...pilotData },
        });
      }
      case "search": {
        const searchUnknownOption = findUnknownOption(parsed, SEARCH_OPTIONS);
        if (searchUnknownOption !== undefined) {
          return unknownOption("epic.search", searchUnknownOption, SEARCH_OPTIONS);
        }

        const missingSearchOption = readMissingOptionValue(parsed.missingOptionValues, "fields");
        if (missingSearchOption !== undefined) {
          return failMissingOptionValue("epic.search", missingSearchOption);
        }

        const epicId: string = parsed.positional[1] ?? "";
        const searchText: string = parsed.positional[2] ?? "";
        if (epicId.length === 0 || searchText.trim().length === 0) {
          return invalidSearchInput(
            "epic.search",
            "Usage: trekoon epic search <epic-id> \"search text\" [--fields <csv>] [--preview]",
            "Missing search target",
            {
              epicId,
            },
          );
        }

        const parsedFields = parseCsvEnumOption(readOption(parsed.options, "fields"), SEARCH_REPLACE_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("epic.search", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: readOption(parsed.options, "fields"),
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_REPLACE_FIELDS],
          });
        }

        const { matches, summary } = domain.searchEpicScope(epicId, searchText, parsedFields.values);

        return okResult({
          command: "epic.search",
          human: formatSearchHuman(matches, "No matches found."),
          data: {
            scope: {
              kind: "epic",
              id: epicId,
            },
            query: {
              search: searchText,
              fields: parsedFields.values,
              mode: "preview",
            },
            summary,
            matches,
          },
        });
      }
      case "replace": {
        const replaceUnknownOption = findUnknownOption(parsed, REPLACE_OPTIONS);
        if (replaceUnknownOption !== undefined) {
          return unknownOption("epic.replace", replaceUnknownOption, REPLACE_OPTIONS);
        }

        const missingReplaceOption =
          readMissingOptionValue(parsed.missingOptionValues, "search") ??
          readMissingOptionValue(parsed.missingOptionValues, "replace") ??
          readMissingOptionValue(parsed.missingOptionValues, "fields");
        if (missingReplaceOption !== undefined) {
          return failMissingOptionValue("epic.replace", missingReplaceOption);
        }

        const epicId: string = parsed.positional[1] ?? "";
        const searchText = readOption(parsed.options, "search") ?? "";
        const replacementText = readOption(parsed.options, "replace") ?? "";
        if (epicId.length === 0 || searchText.trim().length === 0) {
          return invalidSearchInput(
            "epic.replace",
            "Usage: trekoon epic replace <epic-id> --search \"text\" --replace \"text\" [--fields <csv>] [--preview|--apply]",
            "Missing replace target",
            {
              epicId,
              search: searchText,
            },
          );
        }

        const rawFields = readOption(parsed.options, "fields");
        const parsedFields = parseCsvEnumOption(rawFields, SEARCH_REPLACE_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("epic.replace", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: rawFields,
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_REPLACE_FIELDS],
          });
        }

        const previewMode = resolvePreviewApplyMode(parsed.flags);
        if (previewMode.conflict) {
          return invalidSearchInput("epic.replace", "Use either --preview or --apply, not both.", "Conflicting mode flags", {
            flags: ["preview", "apply"],
          });
        }

        const replacementSummary = previewMode.mode === "apply"
          ? mutations.applyEpicReplacement(epicId, searchText, replacementText, parsedFields.values)
          : mutations.previewEpicReplacement(epicId, searchText, replacementText, parsedFields.values);
        const { matches, summary: matchSummary } = replacementSummary;

        const summary = {
          ...matchSummary,
          mode: previewMode.mode,
        };

        return okResult({
          command: "epic.replace",
          human: formatSearchHuman(matches, `No ${previewMode.mode === "apply" ? "replacements" : "matches"} found.`),
          data: {
            scope: {
              kind: "epic",
              id: epicId,
            },
            query: {
              search: searchText,
              replace: replacementText,
              fields: parsedFields.values,
              mode: previewMode.mode,
            },
            summary,
            matches,
          },
        });
      }
      case "update": {
        const normalized = normalizeOptionAliases(parsed, UPDATE_OPTION_ALIASES);
        if (normalized.conflict !== undefined) {
          return optionAliasConflict("epic.update", normalized.conflict);
        }
        const commandParsed = normalized.parsed;
        const updateUnknownOption = findUnknownOption(commandParsed, UPDATE_OPTIONS);
        if (updateUnknownOption !== undefined) {
          return unknownOption("epic.update", updateUnknownOption, UPDATE_OPTIONS);
        }

        const unexpectedUpdatePositionals = readUnexpectedPositionals(commandParsed, 2);
        if (unexpectedUpdatePositionals.length > 0) {
          return failUnexpectedPositionals("epic.update", unexpectedUpdatePositionals);
        }

        const missingUpdateOption =
          readMissingOptionValue(commandParsed.missingOptionValues, "ids") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "append") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "description", "d") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "status", "s");
        if (missingUpdateOption !== undefined) {
          return failMissingOptionValue("epic.update", missingUpdateOption);
        }

        const epicId: string = commandParsed.positional[1] ?? "";
        const updateAll: boolean = hasFlag(commandParsed.flags, "all");
        const rawIds: string | undefined = readOption(commandParsed.options, "ids");
        const ids = parseIdsOption(rawIds);
        const title: string | undefined = readOption(commandParsed.options, "title", "t");
        const description: string | undefined = readOption(commandParsed.options, "description", "d");
        const append: string | undefined = readOption(commandParsed.options, "append");
        const status: string | undefined = readOption(commandParsed.options, "status", "s");

        if (updateAll && ids.length > 0) {
          return failResult({
            command: "epic.update",
            human: "Use either --all or --ids, not both.",
            data: { code: "invalid_input", target: ["all", "ids"] },
            error: {
              code: "invalid_input",
              message: "--all and --ids are mutually exclusive",
            },
          });
        }

        if (append !== undefined && description !== undefined) {
          return failResult({
            command: "epic.update",
            human: "Use either --append or --description, not both.",
            data: { code: "invalid_input", fields: ["append", "description"] },
            error: {
              code: "invalid_input",
              message: "--append and --description are mutually exclusive",
            },
          });
        }

        const cascadeMode = updateAll && epicId.length > 0;
        if (cascadeMode) {
          if (title !== undefined || description !== undefined || append !== undefined || !isStatusCascadeUpdateStatus(status)) {
            return failCascadeStatusUpdate("epic.update", "Epic", {
              id: epicId,
              status,
              allowedStatuses: [...STATUS_CASCADE_UPDATE_STATUSES],
              fields: {
                title: title !== undefined,
                description: description !== undefined,
                append: append !== undefined,
              },
            });
          }

          const cascade = mutations.updateEpicStatusCascade(epicId, status);
          const epic = domain.getEpicOrThrow(epicId);

          return okResult({
            command: "epic.update",
            human: formatStatusCascadeHuman("epic", cascade),
            data: {
              epic,
              cascade: buildStatusCascadeData(cascade),
            },
          });
        }

        const hasBulkTarget = (updateAll && epicId.length === 0) || ids.length > 0;
        if (hasBulkTarget) {
          if (epicId.length > 0) {
            return failResult({
              command: "epic.update",
              human: "Do not pass an epic id when using --all or --ids.",
              data: { code: "invalid_input", id: epicId },
              error: {
                code: "invalid_input",
                message: "Positional id is not allowed with --all/--ids",
              },
            });
          }

          if (title !== undefined || description !== undefined) {
            return failResult({
              command: "epic.update",
              human: "Bulk update supports only --append and/or --status.",
              data: { code: "invalid_input" },
              error: {
                code: "invalid_input",
                message: "Bulk update supports only --append and --status",
              },
            });
          }

          if (append === undefined && status === undefined) {
            return failResult({
              command: "epic.update",
              human: "Bulk update requires --append and/or --status.",
              data: { code: "invalid_input" },
              error: {
                code: "invalid_input",
                message: "Missing bulk update fields",
              },
            });
          }

          const epics = writeTransaction(database.db, () => {
            const targets = updateAll ? [...domain.listEpics()] : ids.map((id) => domain.getEpicOrThrow(id));
            return targets.map((target) =>
              append !== undefined
                ? mutations.appendToEpicDescription({ epicId: target.id, append, status })
                : mutations.updateEpic(target.id, { status }),
            );
          });

          return okResult({
            command: "epic.update",
            human: `Updated ${epics.length} epic(s)`,
            data: {
              epics,
              target: updateAll ? "all" : "ids",
              ids: epics.map((epic) => epic.id),
            },
          });
        }

        if (epicId.length === 0) {
          return failResult({
            command: "epic.update",
            human: "Provide an epic id, or use --all/--ids for bulk update.",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing epic id",
            },
          });
        }

        const epic =
          append !== undefined
            ? mutations.appendToEpicDescription({ epicId, append, status })
            : mutations.updateEpic(epicId, { title, description, status });

        return okResult({
          command: "epic.update",
          human: `Updated epic ${formatEpic(epic)}`,
          data: { epic },
        });
      }
      case "waves": {
        const epicId: string = parsed.positional[1] ?? "";
        const summaryOnly: boolean = hasFlag(parsed.flags, "summary");
        if (epicId.length === 0) {
          return failResult({
            command: "epic.waves",
            human: "Provide an epic id. Usage: trekoon epic waves <epic-id> [--summary]",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing epic id",
            },
          });
        }

        const epic = domain.getEpic(epicId);
        if (!epic) {
          return failResult({
            command: "epic.waves",
            human: `Epic not found: ${epicId}`,
            data: { code: "not_found", id: epicId },
            error: {
              code: "not_found",
              message: `Epic not found: ${epicId}`,
            },
          });
        }

        const tasks = domain.listTasks(epicId);
        const taskIds = new Set(tasks.map((task) => task.id));
        const dependencies = domain.listDependenciesTouchingNodes([...taskIds]);

        const blockedByIds = new Map<string, string[]>();
        const blocksIds = new Map<string, string[]>();
        const crossGranularityEdges: Array<{ sourceId: string; dependsOnId: string }> = [];
        const externalEdges: Array<{ sourceId: string; dependsOnId: string }> = [];
        for (const dependency of dependencies) {
          const sourceInEpic = taskIds.has(dependency.sourceId);
          const targetInEpic = taskIds.has(dependency.dependsOnId);
          if (dependency.sourceKind === "task" && dependency.dependsOnKind === "task" && sourceInEpic && targetInEpic) {
            blockedByIds.set(dependency.sourceId, [...(blockedByIds.get(dependency.sourceId) ?? []), dependency.dependsOnId]);
            blocksIds.set(dependency.dependsOnId, [...(blocksIds.get(dependency.dependsOnId) ?? []), dependency.sourceId]);
          } else if (dependency.sourceKind !== "task" || dependency.dependsOnKind !== "task") {
            crossGranularityEdges.push({ sourceId: dependency.sourceId, dependsOnId: dependency.dependsOnId });
          } else {
            externalEdges.push({ sourceId: dependency.sourceId, dependsOnId: dependency.dependsOnId });
          }
        }

        // Kahn layering over the intra-epic task DAG: wave 1 has no in-epic
        // prerequisites, wave N+1 depends only on waves <= N. Status is
        // intentionally ignored so the layering stays stable mid-execution.
        const waveByTaskId = new Map<string, number>();
        let frontier = tasks.filter((task) => (blockedByIds.get(task.id) ?? []).length === 0).map((task) => task.id);
        let waveNumber = 0;
        const assigned = new Set<string>();
        while (frontier.length > 0) {
          waveNumber += 1;
          for (const id of frontier) {
            waveByTaskId.set(id, waveNumber);
            assigned.add(id);
          }
          frontier = tasks
            .filter((task) => !assigned.has(task.id))
            .filter((task) => (blockedByIds.get(task.id) ?? []).every((prerequisiteId) => assigned.has(prerequisiteId)))
            .map((task) => task.id);
        }
        const cycleTaskIds = tasks.filter((task) => !waveByTaskId.has(task.id)).map((task) => task.id);

        const readiness = buildTaskReadiness(domain, epicId);
        const pilotTasks = new Map([...readiness.candidates, ...readiness.blocked, ...(readiness.inFlight ?? [])]
          .filter(item => item.pilot).map(item => [item.task.id, item.pilot!]));
        const readyIds = new Set(readiness.candidates.filter((candidate) => candidate.readiness.isReady).map((candidate) => candidate.task.id));

        const titleById = new Map(tasks.map((task) => [task.id, task.title]));
        const waveEntries: Array<{
          wave: number;
          tasks: Array<{
            id: string;
            title: string;
            status: string;
            owner: string | null;
            ready: boolean;
            pilot?: { readonly state: string; readonly holds: readonly string[] };
            blockedBy: string[];
          }>;
        }> = [];
        for (let wave = 1; wave <= waveNumber; wave += 1) {
          waveEntries.push({
            wave,
            tasks: tasks
              .filter((task) => waveByTaskId.get(task.id) === wave)
              .map((task) => ({
                id: task.id,
                title: task.title,
                status: task.status,
                owner: task.owner,
                ready: readyIds.has(task.id),
                ...(pilotTasks.has(task.id) ? { pilot: pilotTasks.get(task.id)! } : {}),
                blockedBy: blockedByIds.get(task.id) ?? [],
              })),
          });
        }

        const warnings: Array<{ code: string; message: string; ids: string[] }> = [];
        // Defensive: dep add/add-many and batch creation reject cycles at
        // write time, so this can only fire on legacy or externally mutated
        // data. Kept so corrupt graphs degrade to a warning instead of
        // silently dropping tasks from every wave.
        if (cycleTaskIds.length > 0) {
          warnings.push({
            code: "dependency_cycle",
            message: "Tasks form a dependency cycle and cannot be assigned a wave.",
            ids: cycleTaskIds,
          });
        }
        if (crossGranularityEdges.length > 0) {
          warnings.push({
            code: "cross_granularity_dependencies",
            message: "Subtask-level dependencies touch this epic's tasks; they are excluded from wave layering.",
            ids: [...new Set(crossGranularityEdges.flatMap((edge) => [edge.sourceId, edge.dependsOnId]))],
          });
        }
        if (externalEdges.length > 0) {
          warnings.push({
            code: "external_dependencies",
            message: "Task dependencies cross epic boundaries; they are excluded from wave layering.",
            ids: [...new Set(externalEdges.flatMap((edge) => [edge.sourceId, edge.dependsOnId]))],
          });
        }

        let doneCount = 0;
        let blockedStatusCount = 0;
        for (const task of tasks) {
          if (task.status === "done") doneCount += 1;
          else if (task.status === "blocked") blockedStatusCount += 1;
        }

        if (summaryOnly) {
          return okResult({
            command: "epic.waves",
            human: [
              `Epic: ${epic.title}`,
              `Tasks: ${tasks.length} across ${waveNumber} wave(s); ready=${readiness.summary.readyCount}, blocked=${readiness.summary.blockedCount}, done=${doneCount}, blocked-status=${blockedStatusCount}`,
            ].join("\n"),
            data: {
              epicId: epic.id,
              title: epic.title,
              waveCount: waveNumber,
              summary: {
                taskCount: tasks.length,
                readyCount: readiness.summary.readyCount,
                blockedCount: readiness.summary.blockedCount,
                doneCount,
                blockedStatusCount,
              },
            },
          });
        }

        const humanLines: string[] = [`Epic: ${epic.title}`];
        humanLines.push(
          `Tasks: ${tasks.length} across ${waveNumber} wave(s); ready=${readiness.summary.readyCount}, done=${doneCount}, blocked-status=${blockedStatusCount}`,
        );
        for (const entry of waveEntries) {
          humanLines.push("");
          humanLines.push(`Wave ${entry.wave}`);
          for (const task of entry.tasks) {
            const blockedByTitles = task.blockedBy.map((id) => titleById.get(id) ?? id).join("; ") || "None";
            // `blocks` was dropped from the machine payload; the reverse-edge
            // map is still kept locally for the human rendering.
            const blocksTitles = (blocksIds.get(task.id) ?? []).map((id) => titleById.get(id) ?? id).join("; ") || "None";
            const ownerSuffix = task.owner !== null ? ` (${task.owner})` : "";
            humanLines.push(`  ${task.id} | ${task.title}${ownerSuffix} | ${task.pilot?.state ?? task.status}${task.ready ? " | ready" : ""}`);
            humanLines.push(`    Blocked by: ${blockedByTitles} | Blocks: ${blocksTitles}`);
            for (const hold of task.pilot?.holds ?? []) humanLines.push(`    Waiting: ${hold}`);
          }
        }
        if (warnings.length > 0) {
          humanLines.push("");
          humanLines.push("Warnings:");
          for (const warning of warnings) {
            humanLines.push(`  ${warning.code}: ${warning.message} (${warning.ids.join(", ")})`);
          }
        }

        return okResult({
          command: "epic.waves",
          human: humanLines.join("\n"),
          data: {
            epicId: epic.id,
            title: epic.title,
            waveCount: waveNumber,
            waves: waveEntries,
            summary: {
              taskCount: tasks.length,
              readyCount: readiness.summary.readyCount,
              blockedCount: readiness.summary.blockedCount,
              doneCount,
              blockedStatusCount,
            },
            warnings,
          },
        });
      }
      case "delete": {
        const epicId: string = parsed.positional[1] ?? "";
        mutations.deleteEpic(epicId);

        return okResult({
          command: "epic.delete",
          human: `Deleted epic ${epicId}`,
          data: { id: epicId },
        });
      }
      case "export": {
        const epicId: string = parsed.positional[1] ?? "";
        const exportUnknown = findUnknownOption(parsed, EXPORT_OPTIONS);
        if (exportUnknown !== undefined) {
          return unknownOption("epic.export", exportUnknown, EXPORT_OPTIONS);
        }

        const missingExportOption = readMissingOptionValue(parsed.missingOptionValues, "path");
        if (missingExportOption !== undefined) {
          return failMissingOptionValue("epic.export", missingExportOption);
        }

        if (!epicId) {
          return failResult({
            command: "epic.export",
            human: "Usage: trekoon epic export <epic-id> [--path <path>] [--overwrite]",
            data: {},
            error: { code: "invalid_input", message: "Missing epic ID" },
          });
        }

        const bundle = buildEpicExportBundle(domain, epicId);
        const markdown = renderMarkdown(bundle);
        const storagePaths = resolveStoragePaths(context.cwd);
        const customPath = readOption(parsed.options, "path");
        const overwrite = hasFlag(parsed.flags, "overwrite");

        const exportPath = resolveExportPath({
          customPath,
          epicId: bundle.epic.id,
          epicTitle: bundle.epic.title,
          worktreeRoot: storagePaths.worktreeRoot,
          cwd: context.cwd,
        });

        try {
          const result = atomicWrite({ path: exportPath, content: markdown, overwrite });
          const action = result.overwritten ? "Updated" : "Exported";
          return okResult({
            command: "epic.export",
            human: `${action} epic to ${result.path}`,
            data: {
              epicId: bundle.epic.id,
              path: result.path,
              overwritten: result.overwritten,
              summary: bundle.summary,
            },
          });
        } catch (error: unknown) {
          if (error instanceof ExportWriteError) {
            return failResult({
              command: "epic.export",
              human: error.message,
              data: { path: exportPath, epicId: bundle.epic.id },
              error: { code: error.code, message: error.message },
            });
          }
          const fsCode = typeof error === "object" && error !== null && "code" in error ? (error as { code: string }).code : null;
          if (fsCode === "EACCES" || fsCode === "EPERM" || fsCode === "EROFS") {
            return failResult({
              command: "epic.export",
              human: `Permission denied: cannot write to ${exportPath}`,
              data: { path: exportPath, epicId: bundle.epic.id, fsError: fsCode },
              error: { code: "permission_denied", message: `Permission denied: ${exportPath}` },
            });
          }
          if (fsCode === "EISDIR") {
            return failResult({
              command: "epic.export",
              human: `Path is a directory, not a file: ${exportPath}`,
              data: { path: exportPath, epicId: bundle.epic.id, fsError: fsCode },
              error: { code: "invalid_path", message: `Path is a directory: ${exportPath}` },
            });
          }
          throw error;
        }
      }
      default:
        return failResult({
          command: "epic",
          human: "Usage: trekoon epic <create|expand|list|show|search|replace|update|delete|waves|export|reply>",
          data: {
            args: context.args,
          },
          error: {
            code: "invalid_subcommand",
            message: "Invalid epic subcommand",
          },
        });
    }
  } catch (error: unknown) {
    return failFromError(error, "epic");
  } finally {
    database?.close();
  }
}
