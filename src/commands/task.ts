import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
import { unexpectedFailureResult } from "./error-utils";
import {
  buildTaskReadiness,
  DEFAULT_OPEN_TASK_STATUSES,
  taskStatusPriority,
  type TaskReadinessResult,
  type TaskReadyCandidate,
} from "./task-readiness";

import { formatPilotBrief } from "../pilot/presentation";
import { readPilotBrief } from "../pilot/workflow";
import { MutationService } from "../domain/mutation-service";
import { boardInbox } from "../domain/conversation";
import { formatBoardInbox } from "../io/board-inbox";
import { TrackerDomain } from "../domain/tracker-domain";
import { VALID_STATUSES, type CompactBatchResultContract, type CompactTaskSpec, type SearchEntityMatch, type StatusCascadePlan, type TaskRecord } from "../domain/types";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, writeTransaction, type TrekoonDatabase } from "../storage/database";

function formatTask(task: Pick<TaskRecord, "id" | "epicId" | "title" | "status" | "owner">): string {
  const ownerSuffix = task.owner !== null ? ` | owner=${task.owner}` : "";
  return `${task.id} | epic=${task.epicId} | ${task.title} | ${task.status}${ownerSuffix}`;
}

const VIEW_MODES = ["table", "compact", "tree", "detail"] as const;
const LIST_VIEW_MODES = ["table", "compact"] as const;
const DEFAULT_TASK_LIST_LIMIT = 10;
const CREATE_OPTIONS = ["epic", "e", "title", "t", "description", "d", "status", "s", "owner"] as const;
const LIST_OPTIONS = ["epic", "e", "status", "s", "limit", "l", "cursor", "all", "view"] as const;
const SHOW_OPTIONS = ["view", "all"] as const;
const SEARCH_OPTIONS = ["fields", "preview"] as const;
const REPLACE_OPTIONS = ["search", "replace", "fields", "preview", "apply"] as const;
const CREATE_MANY_OPTIONS = ["epic", "e", "task"] as const;
const UPDATE_OPTIONS = ["all", "ids", "append", "description", "d", "status", "s", "title", "t", "owner"] as const;
const CLAIM_OPTIONS = ["owner"] as const;
const BRIEF_OPTIONS = ["owner"] as const;
const BRIEF_OWNER_PLACEHOLDER = "<owner>";
const STANDARDS_FILENAME = "standards.md";
const STATUS_CASCADE_UPDATE_STATUSES = ["done", "todo"] as const;
const DESCRIPTION_OPTION_ALIASES = [{ canonical: "description", aliases: ["desc"] }] as const;

function isValidTaskSpecStatus(status: string): boolean {
  return (VALID_STATUSES as readonly string[]).includes(status);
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

function parseStatusCsv(rawStatuses: string | undefined): string[] | undefined {
  if (rawStatuses === undefined) {
    return undefined;
  }

  return rawStatuses
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}


function formatTaskReadyCandidateLine(candidate: TaskReadyCandidate): string {
  return `${candidate.ranking.rank}. ${formatTask(candidate.task)} | reason=${candidate.readiness.reason} | blockers=${candidate.blockerSummary.blockedByCount}/${candidate.blockerSummary.totalDependencies}`;
}

function formatTaskReadyHumanOutput(result: TaskReadinessResult): string {
  const lines = result.candidates.map(formatTaskReadyCandidateLine);
  if (lines.length === 0) {
    lines.push(`No ready tasks found. Open=${result.summary.totalOpenTasks}, ready=${result.summary.readyCount}, returned=${result.summary.returnedCount}, blocked=${result.summary.blockedCount}, unresolvedDependencies=${result.summary.unresolvedDependencyCount}.`);
  } else {
    lines.push(`Summary: ready=${result.summary.readyCount}, returned=${result.summary.returnedCount}, blocked=${result.summary.blockedCount}, unresolvedDependencies=${result.summary.unresolvedDependencyCount}.`);
  }
  for (const item of result.inFlight ?? []) lines.push(`${item.task.title} | ${item.pilot?.state}`);
  for (const item of result.blocked) {
    if (item.pilot) lines.push(`${item.task.title} | ${item.pilot.holds.join(", ")}`);
  }
  return lines.join("\n");
}

function filterSortAndLimitTasks(
  tasks: readonly TaskRecord[],
  statuses: readonly string[] | undefined,
  limit: number | undefined,
  cursor: number,
): { tasks: TaskRecord[]; pagination: { hasMore: boolean; nextCursor: string | null } } {
  const allowedStatuses = statuses === undefined ? undefined : new Set(statuses);
  const filtered = allowedStatuses === undefined ? [...tasks] : tasks.filter((task) => allowedStatuses.has(task.status));
  const sorted = [...filtered].sort((left, right) => {
    const byStatus = taskStatusPriority(left.status) - taskStatusPriority(right.status);
    if (byStatus !== 0) {
      return byStatus;
    }

    const byCreatedAt = left.createdAt - right.createdAt;
    if (byCreatedAt !== 0) {
      return byCreatedAt;
    }

    return left.id.localeCompare(right.id);
  });

  if (limit === undefined) {
    return {
      tasks: sorted,
      pagination: {
        hasMore: false,
        nextCursor: null,
      },
    };
  }

  const pagedTasks = sorted.slice(cursor, cursor + limit);
  const nextIndex = cursor + pagedTasks.length;
  const hasMore = nextIndex < sorted.length;
  return {
    tasks: pagedTasks,
    pagination: {
      hasMore,
      nextCursor: hasMore ? `${nextIndex}` : null,
    },
  };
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
  return `Cascade updated ${entityLabel} ${plan.rootId} to ${plan.targetStatus} (${plan.counts.changed} changed, ${plan.counts.unchanged} unchanged; tasks=${plan.counts.changedTasks}, subtasks=${plan.counts.changedSubtasks})`;
}

function failCascadeStatusUpdate(command: string, entityLabel: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command,
    human: `${entityLabel} descendant cascade requires --status done or --status todo and does not support --append, --description, --owner, or --title.`,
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

function formatTaskListTable(tasks: readonly TaskRecord[]): string {
  const rows = tasks.map((task) => [task.id, task.epicId, task.title, task.status, task.owner ?? ""]);
  return formatHumanTable(["ID", "EPIC", "TITLE", "STATUS", "OWNER"], rows, { wrapColumns: [2] });
}

function formatTaskShowDetail(taskTree: {
  id: string;
  epicId: string;
  title: string;
  description: string;
  status: string;
  owner: string | null;
  subtasks: ReadonlyArray<{ id: string; title: string; description: string; status: string }>;
}): string {
  const ownerSuffix = taskTree.owner !== null ? ` | owner=${taskTree.owner}` : "";
  const humanLines: string[] = [
    `${taskTree.id} | epic=${taskTree.epicId} | ${taskTree.title} | ${taskTree.status}${ownerSuffix} | desc=${taskTree.description}`,
  ];

  for (const subtask of taskTree.subtasks) {
    humanLines.push(`  subtask ${subtask.id} | ${subtask.title} | ${subtask.status} | desc=${subtask.description}`);
  }

  return humanLines.join("\n");
}

function formatTaskShowTree(taskTree: {
  id: string;
  epicId: string;
  title: string;
  status: string;
  owner: string | null;
  subtasks: ReadonlyArray<{ id: string; title: string; status: string }>;
}): string {
  const ownerSuffix = taskTree.owner !== null ? ` | owner=${taskTree.owner}` : "";
  const humanLines: string[] = [`${taskTree.id} | epic=${taskTree.epicId} | ${taskTree.title} | ${taskTree.status}${ownerSuffix}`];
  for (const subtask of taskTree.subtasks) {
    humanLines.push(`  subtask ${subtask.id} | ${subtask.title} | ${subtask.status}`);
  }

  return humanLines.join("\n");
}

function formatTaskShowTable(taskTree: {
  id: string;
  epicId: string;
  title: string;
  description: string;
  status: string;
  owner: string | null;
  subtasks: ReadonlyArray<{ id: string; title: string; description: string; status: string }>;
}): string {
  const sections: string[] = [];
  sections.push("TASK");
  sections.push(
    formatHumanTable(
      ["ID", "EPIC", "TITLE", "STATUS", "OWNER", "DESCRIPTION"],
      [[taskTree.id, taskTree.epicId, taskTree.title, taskTree.status, taskTree.owner ?? "", taskTree.description]],
      { wrapColumns: [2, 5] },
    ),
  );

  if (taskTree.subtasks.length === 0) {
    sections.push("\nSUBTASKS\nNo subtasks found.");
    return sections.join("\n");
  }

  sections.push("\nSUBTASKS");
  sections.push(
    formatHumanTable(
      ["ID", "TITLE", "STATUS", "DESCRIPTION"],
      taskTree.subtasks.map((subtask) => [subtask.id, subtask.title, subtask.status, subtask.description]),
      { wrapColumns: [1, 3] },
    ),
  );
  return sections.join("\n");
}

interface TaskBriefBlocker {
  readonly id: string;
  readonly title: string;
  readonly status: string;
}

interface TaskBriefCommands {
  readonly claim: string;
  readonly append: string;
  readonly done: string;
}

function buildTaskBriefCommands(taskId: string, owner: string): TaskBriefCommands {
  return {
    claim: `trekoon --toon task claim ${taskId} --owner ${owner}`,
    append: `trekoon --toon task update ${taskId} --append "<note>"`,
    done: `trekoon --toon task done ${taskId}`,
  };
}

function formatTaskBriefHuman(brief: {
  task: { id: string; title: string; description: string; status: string; owner: string | null };
  epic: { id: string; title: string };
  blockedBy: readonly TaskBriefBlocker[];
  commands: TaskBriefCommands;
  standards: string | null;
  owner: string;
}): string {
  const lines: string[] = [
    `Write-capable subagent for Trekoon lane. Epic ${brief.epic.id} (${brief.epic.title}); owner ${brief.owner}.`,
    "",
    `Task: ${brief.task.id} | ${brief.task.title} | ${brief.task.status}${brief.task.owner !== null ? ` | owner=${brief.task.owner}` : ""}`,
    "",
    "Description:",
    brief.task.description,
    "",
    "Blocked by:",
  ];

  if (brief.blockedBy.length === 0) {
    lines.push("  None.");
  } else {
    for (const blocker of brief.blockedBy) {
      lines.push(`  ${blocker.id} | ${blocker.title} | ${blocker.status}`);
    }
  }

  lines.push(
    "",
    "Command sequence:",
    `  1. Claim:  ${brief.commands.claim}`,
    `  2. Append progress/verification/blockers: ${brief.commands.append}`,
    `  3. Finish: ${brief.commands.done}`,
    "If blocked, append the reason + dependency/failing output and set status blocked.",
  );

  if (brief.standards !== null) {
    lines.push("", "Standards (.trekoon/standards.md):", brief.standards);
  }

  return lines.join("\n");
}

function failFromError(error: unknown): CliResult {
  return unexpectedFailureResult(error, {
    command: "task",
    human: "Unexpected task command failure",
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

function failUnexpectedPositionals(command: string, unexpected: readonly string[]): CliResult {
  return failBatchSpec(command, `Unexpected positional arguments: ${unexpected.join(", ")}.`, {
    unexpectedPositionals: unexpected,
  });
}

function failEmptyCompactField(command: string, option: string, index: number, rawSpec: string, field: string): CliResult {
  let human = `${option === "task" ? "Task" : "Spec"} spec ${index + 1} is missing a ${field}.`;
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

function parseTaskCreateManySpecs(rawSpecs: readonly string[]): { specs: CompactTaskSpec[]; error?: CliResult } {
  const specs: CompactTaskSpec[] = [];
  const seenTempKeys = new Set<string>();

  for (const [index, rawSpec] of rawSpecs.entries()) {
    const parsed = parseCompactFields(rawSpec);
    if (parsed.invalidEscape !== null) {
      return {
        specs: [],
        error: failBatchSpec("task.create-many", `Invalid escape sequence ${parsed.invalidEscape} in --task spec ${index + 1}.`, {
          option: "task",
          index,
          rawSpec,
          invalidEscape: parsed.invalidEscape,
        }),
      };
    }

    if (parsed.hasDanglingEscape) {
      return {
        specs: [],
        error: failBatchSpec("task.create-many", `Trailing escape in --task spec ${index + 1}.`, {
          option: "task",
          index,
          rawSpec,
        }),
      };
    }

    if (parsed.fields.length < 3 || parsed.fields.length > 5) {
      return {
        specs: [],
        error: failBatchSpec("task.create-many", `Task specs must use <temp-key>|<title>|<description>[|<status>[|<owner>]] in --task spec ${index + 1}. ${describeCompactPipeIssue(rawSpec)}`, {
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
        error: failBatchSpec("task.create-many", `Invalid status '${status}' in --task spec ${index + 1}. Use one of ${VALID_STATUSES.join(", ")} (or leave the field empty for todo). A raw | inside the description shifts later fields — escape it as \\|.`, {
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
        error: failBatchSpec("task.create-many", `Task spec ${index + 1} must start with a temp key like seed-1.`, {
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
        error: failBatchSpec("task.create-many", `Duplicate temp key '${tempKey}' in --task specs.`, {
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
        error: failBatchSpec("task.create-many", `Task spec ${index + 1} is missing a title.`, {
          option: "task",
          index,
          rawSpec,
        }),
      };
    }

    if (description.trim().length === 0) {
      return {
        specs: [],
        error: failEmptyCompactField("task.create-many", "task", index, rawSpec, "description"),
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

export async function runTask(context: CliContext): Promise<CliResult> {
  let database: TrekoonDatabase | undefined;

  try {
    database = openTrekoonDatabase(context.cwd);
    const parsed = parseArgs(context.args);
    const subcommand: string | undefined = parsed.positional[0];
    const domain = new TrackerDomain(database.db);
    const mutations = new MutationService(database.db, context.cwd);

    switch (subcommand) {
      case "create": {
        const normalized = normalizeOptionAliases(parsed, DESCRIPTION_OPTION_ALIASES);
        if (normalized.conflict !== undefined) {
          return optionAliasConflict("task.create", normalized.conflict);
        }
        const commandParsed = normalized.parsed;
        const createUnknownOption = findUnknownOption(commandParsed, CREATE_OPTIONS);
        if (createUnknownOption !== undefined) {
          return unknownOption("task.create", createUnknownOption, CREATE_OPTIONS);
        }

        const unexpectedCreatePositionals = readUnexpectedPositionals(commandParsed, 1);
        if (unexpectedCreatePositionals.length > 0) {
          return failUnexpectedPositionals("task.create", unexpectedCreatePositionals);
        }

        const missingCreateOption =
          readMissingOptionValue(commandParsed.missingOptionValues, "epic", "e") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "description", "d") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "owner");
        if (missingCreateOption !== undefined) {
          return failMissingOptionValue("task.create", missingCreateOption);
        }

        const epicId: string | undefined = readOption(commandParsed.options, "epic", "e");
        const title: string | undefined = readOption(commandParsed.options, "title", "t");
        const description: string | undefined = readOption(commandParsed.options, "description", "d");
        const status: string | undefined = readOption(commandParsed.options, "status", "s");
        const owner: string | undefined = readOption(commandParsed.options, "owner");
        const task = mutations.createTask({
          epicId: epicId ?? "",
          title: title ?? "",
          description: description ?? "",
          status,
          owner,
        });

        return okResult({
          command: "task.create",
          human: `Created task ${formatTask(task)}`,
          data: { task },
        });
      }
      case "create-many": {
        const createManyUnknownOption = findUnknownOption(parsed, CREATE_MANY_OPTIONS);
        if (createManyUnknownOption !== undefined) {
          return unknownOption("task.create-many", createManyUnknownOption, CREATE_MANY_OPTIONS);
        }

        const missingCreateManyOption = readMissingOptionValue(parsed.missingOptionValues, "epic", "e", "task");
        if (missingCreateManyOption !== undefined) {
          return failMissingOptionValue("task.create-many", missingCreateManyOption);
        }

        const unexpectedPositionals = readUnexpectedPositionals(parsed, 1);
        if (unexpectedPositionals.length > 0) {
          return failUnexpectedPositionals("task.create-many", unexpectedPositionals);
        }

        const epicId = readOption(parsed.options, "epic", "e");
        if (epicId === undefined || epicId.trim().length === 0) {
          return failBatchSpec("task.create-many", "Provide --epic for task create-many.", {
            option: "epic",
          });
        }

        const rawSpecs = readOptions(parsed.optionEntries, "task");
        if (rawSpecs.length === 0) {
          return failBatchSpec("task.create-many", "Provide at least one --task spec.", {
            option: "task",
          });
        }

        const specResult = parseTaskCreateManySpecs(rawSpecs);
        if (specResult.error !== undefined) {
          return specResult.error;
        }

        const created = mutations.createTaskBatch({
          epicId,
          specs: specResult.specs,
        });
        const result: CompactBatchResultContract = created.result;
        return okResult({
          command: "task.create-many",
          human: `Created ${created.tasks.length} task(s): ${created.tasks.map(formatTask).join("\n")}`,
          data: {
            epicId,
            tasks: created.tasks,
            result,
          },
        });
      }
      case "list": {
        const listUnknownOption = findUnknownOption(parsed, LIST_OPTIONS);
        if (listUnknownOption !== undefined) {
          return unknownOption("task.list", listUnknownOption, LIST_OPTIONS);
        }

        const unexpectedListPositionals = readUnexpectedPositionals(parsed, 1);
        if (unexpectedListPositionals.length > 0) {
          return failUnexpectedPositionals("task.list", unexpectedListPositionals);
        }

        const missingListOption =
          readMissingOptionValue(parsed.missingOptionValues, "view") ??
          readMissingOptionValue(parsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(parsed.missingOptionValues, "limit", "l") ??
          readMissingOptionValue(parsed.missingOptionValues, "cursor") ??
          readMissingOptionValue(parsed.missingOptionValues, "epic", "e");
        if (missingListOption !== undefined) {
          return failMissingOptionValue("task.list", missingListOption);
        }

        const rawView: string | undefined = readOption(parsed.options, "view");
        const view = readEnumOption(parsed.options, VIEW_MODES, "view");
        const includeAll = hasFlag(parsed.flags, "all");
        const rawStatuses = readOption(parsed.options, "status", "s");
        const rawLimit = readOption(parsed.options, "limit", "l");
        const rawCursor = readOption(parsed.options, "cursor");

        if (rawView !== undefined && view === undefined) {
          return failResult({
            command: "task.list",
            human: "Invalid --view value. Use: table, compact",
            data: { view: rawView, allowedViews: LIST_VIEW_MODES },
            error: {
              code: "invalid_input",
              message: "Invalid --view value",
            },
          });
        }

        if (view !== undefined && view !== "table" && view !== "compact") {
          return failResult({
            command: "task.list",
            human: "Invalid --view for task list. Use: table, compact",
            data: { view, allowedViews: LIST_VIEW_MODES },
            error: {
              code: "invalid_input",
              message: "Invalid --view for task list",
            },
          });
        }

        if (includeAll && rawStatuses !== undefined) {
          return failResult({
            command: "task.list",
            human: "Use either --all or --status, not both.",
            data: { code: "invalid_input", flags: ["all", "status"] },
            error: {
              code: "invalid_input",
              message: "--all and --status are mutually exclusive",
            },
          });
        }

        if (includeAll && rawLimit !== undefined) {
          return failResult({
            command: "task.list",
            human: "Use either --all or --limit, not both.",
            data: { code: "invalid_input", flags: ["all", "limit"] },
            error: {
              code: "invalid_input",
              message: "--all and --limit are mutually exclusive",
            },
          });
        }

        if (includeAll && rawCursor !== undefined) {
          return failResult({
            command: "task.list",
            human: "Use either --all or --cursor, not both.",
            data: { code: "invalid_input", flags: ["all", "cursor"] },
            error: {
              code: "invalid_input",
              message: "--all and --cursor are mutually exclusive",
            },
          });
        }

        const statuses = parseStatusCsv(rawStatuses);
        if (rawStatuses !== undefined && statuses !== undefined && statuses.length === 0) {
          return failResult({
            command: "task.list",
            human: "Provide at least one status with --status.",
            data: { code: "invalid_input", status: rawStatuses },
            error: {
              code: "invalid_input",
              message: "Invalid --status value",
            },
          });
        }

        const parsedLimit = parseStrictPositiveInt(rawLimit);
        if (Number.isNaN(parsedLimit)) {
          return failResult({
            command: "task.list",
            human: "Invalid --limit value. Use an integer >= 1.",
            data: { code: "invalid_input", limit: rawLimit },
            error: {
              code: "invalid_input",
              message: "Invalid --limit value",
            },
          });
        }

        const parsedCursor = parseStrictNonNegativeInt(rawCursor);
        if (Number.isNaN(parsedCursor)) {
          return failResult({
            command: "task.list",
            human: "Invalid --cursor value. Use an integer >= 0.",
            data: { code: "invalid_input", cursor: rawCursor },
            error: {
              code: "invalid_input",
              message: "Invalid --cursor value",
            },
          });
        }

        const epicId: string | undefined = readOption(parsed.options, "epic", "e");
        const selectedStatuses = includeAll
          ? undefined
          : statuses ?? [...DEFAULT_OPEN_TASK_STATUSES];
        const selectedLimit = includeAll
          ? undefined
          : parsedLimit ?? DEFAULT_TASK_LIST_LIMIT;
        const listed = filterSortAndLimitTasks(domain.listTasks(epicId), selectedStatuses, selectedLimit, parsedCursor ?? 0);
        const tasks = listed.tasks;
        const listView = view ?? "table";
        const human = tasks.length === 0 ? "No tasks found." : listView === "compact" ? tasks.map(formatTask).join("\n") : formatTaskListTable(tasks);

        return okResult({
          command: "task.list",
          human,
          data: { tasks },
          ...(context.mode === "human"
            ? {}
            : {
                meta: {
                  pagination: listed.pagination,
                  defaults: {
                    statuses: !includeAll && statuses === undefined ? [...DEFAULT_OPEN_TASK_STATUSES] : null,
                    limit: !includeAll && parsedLimit === undefined ? DEFAULT_TASK_LIST_LIMIT : null,
                    cursor: parsedCursor === undefined ? 0 : null,
                    view: view === undefined ? "table" : null,
                  },
                  filters: {
                    epicId: epicId ?? null,
                    statuses: selectedStatuses ?? null,
                    includeAll,
                  },
                  truncation: {
                    applied: listed.pagination.hasMore,
                    returned: tasks.length,
                    limit: selectedLimit ?? null,
                  },
                },
              }),
        });
      }
      case "show": {
        const showUnknownOption = findUnknownOption(parsed, SHOW_OPTIONS);
        if (showUnknownOption !== undefined) {
          return unknownOption("task.show", showUnknownOption, SHOW_OPTIONS);
        }

        const unexpectedShowPositionals = readUnexpectedPositionals(parsed, 2);
        if (unexpectedShowPositionals.length > 0) {
          return failUnexpectedPositionals("task.show", unexpectedShowPositionals);
        }

        const missingShowOption = readMissingOptionValue(parsed.missingOptionValues, "view");
        if (missingShowOption !== undefined) {
          return failMissingOptionValue("task.show", missingShowOption);
        }

        const taskId: string = parsed.positional[1] ?? "";
        const includeAll: boolean = hasFlag(parsed.flags, "all");
        const rawView: string | undefined = readOption(parsed.options, "view");
        const view = readEnumOption(parsed.options, VIEW_MODES, "view");
        if (rawView !== undefined && view === undefined) {
          return failResult({
            command: "task.show",
            human: "Invalid --view value. Use: table, compact, tree, detail",
            data: { view: rawView, allowedViews: VIEW_MODES },
            error: {
              code: "invalid_input",
              message: "Invalid --view value",
            },
          });
        }

        const existingTask = domain.getTask(taskId);
        if (!existingTask) {
          const matchingEpic = domain.getEpic(taskId);
          if (matchingEpic) {
            return failResult({
              command: "task.show",
              human: `ID belongs to an epic. Use: trekoon epic show ${taskId}`,
              data: {
                code: "wrong_entity_type",
                id: taskId,
                expected: "task",
                actual: "epic",
                hint: `trekoon epic show ${taskId}`,
              },
              error: {
                code: "wrong_entity_type",
                message: `ID belongs to epic '${taskId}', not a task`,
              },
            });
          }
        }

        const effectiveView = view ?? (context.mode === "human" ? "table" : includeAll ? "detail" : "tree");

        if (effectiveView === "compact") {
          const task = existingTask ?? domain.getTaskOrThrow(taskId);

          return okResult({
            command: "task.show",
            human: formatTask(task),
            data: { task },
          });
        }

        const taskTree = domain.buildTaskTreeDetailed(taskId);

        if (effectiveView === "tree") {
          return okResult({
            command: "task.show",
            human: formatTaskShowTree(taskTree),
            data: { task: taskTree },
          });
        }

        return okResult({
          command: "task.show",
          human: effectiveView === "table" ? formatTaskShowTable(taskTree) : formatTaskShowDetail(taskTree),
          data: { task: taskTree },
        });
      }
      case "brief": {
        const briefUnknownOption = findUnknownOption(parsed, BRIEF_OPTIONS);
        if (briefUnknownOption !== undefined) {
          return unknownOption("task.brief", briefUnknownOption, BRIEF_OPTIONS);
        }

        const unexpectedBriefPositionals = readUnexpectedPositionals(parsed, 2);
        if (unexpectedBriefPositionals.length > 0) {
          return failUnexpectedPositionals("task.brief", unexpectedBriefPositionals);
        }

        const missingBriefOption = readMissingOptionValue(parsed.missingOptionValues, "owner");
        if (missingBriefOption !== undefined) {
          return failMissingOptionValue("task.brief", missingBriefOption);
        }

        const taskId: string = parsed.positional[1] ?? "";
        if (taskId.length === 0) {
          return failResult({
            command: "task.brief",
            human: "Provide a task id. Usage: trekoon task brief <id> [--owner <lane>]",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing task id",
            },
          });
        }

        const task = domain.getTask(taskId);
        if (!task) {
          const matchingEpic = domain.getEpic(taskId);
          if (matchingEpic) {
            return failResult({
              command: "task.brief",
              human: `ID belongs to an epic. Use: trekoon epic show ${taskId}`,
              data: {
                code: "wrong_entity_type",
                id: taskId,
                expected: "task",
                actual: "epic",
                hint: `trekoon epic show ${taskId}`,
              },
              error: {
                code: "wrong_entity_type",
                message: `ID belongs to epic '${taskId}', not a task`,
              },
            });
          }

          return failResult({
            command: "task.brief",
            human: `Task not found: ${taskId}`,
            data: { code: "not_found", id: taskId },
            error: {
              code: "not_found",
              message: `Task not found: ${taskId}`,
            },
          });
        }

        const pilot = readPilotBrief(database.db, task.epicId, taskId);
        if (pilot) {
          return okResult({
            command: "task.brief",
            human: formatPilotBrief(pilot),
            data: { ...pilot, nextCommand: `trekoon pilot resume ${task.epicId}` },
          });
        }

        const rawOwner = readOption(parsed.options, "owner");
        const owner = rawOwner !== undefined && rawOwner.trim().length > 0 ? rawOwner.trim() : BRIEF_OWNER_PLACEHOLDER;

        const epic = domain.getEpicOrThrow(task.epicId);
        const blockedBy: TaskBriefBlocker[] = [];
        for (const dependency of domain.listDependencies(taskId)) {
          if (dependency.dependsOnKind !== "task") {
            continue;
          }
          const blockerTask = domain.getTask(dependency.dependsOnId);
          // Skip orphaned dependency rows where the referenced task no longer exists.
          if (!blockerTask) {
            continue;
          }
          blockedBy.push({
            id: blockerTask.id,
            title: blockerTask.title,
            status: blockerTask.status,
          });
        }

        const standardsFile = join(database.paths.storageDir, STANDARDS_FILENAME);
        const standards = existsSync(standardsFile) ? readFileSync(standardsFile, "utf8") : null;

        const commands = buildTaskBriefCommands(taskId, owner);
        const briefTask = {
          id: task.id,
          title: task.title,
          description: task.description,
          status: task.status,
          owner: task.owner,
        };
        const briefEpic = { id: epic.id, title: epic.title };
        const inbox = rawOwner?.trim() && !process.env.TREKOON_ROLE_FILE
          ? boardInbox(database.db, epic.id, { kind: "owner", name: owner, taskId })
          : undefined;

        return okResult({
          command: "task.brief",
          human: formatTaskBriefHuman({
            task: briefTask,
            epic: briefEpic,
            blockedBy,
            commands,
            standards,
            owner,
          }) + formatBoardInbox(inbox),
          data: {
            ...(inbox ? { boardInbox: inbox } : {}),
            task: briefTask,
            epic: briefEpic,
            blockedBy,
            commands,
            standards,
          },
        });
      }
      case "ready": {
        const missingReadyOption =
          readMissingOptionValue(parsed.missingOptionValues, "limit", "l") ??
          readMissingOptionValue(parsed.missingOptionValues, "epic", "e");
        if (missingReadyOption !== undefined) {
          return failMissingOptionValue("task.ready", missingReadyOption);
        }

        const rawLimit = readOption(parsed.options, "limit", "l");
        const parsedLimit = parseStrictPositiveInt(rawLimit);
        if (Number.isNaN(parsedLimit)) {
          return failResult({
            command: "task.ready",
            human: "Invalid --limit value. Use an integer >= 1.",
            data: { code: "invalid_input", limit: rawLimit },
            error: {
              code: "invalid_input",
              message: "Invalid --limit value",
            },
          });
        }

        const epicId = readOption(parsed.options, "epic", "e");
        const readiness = buildTaskReadiness(domain, epicId);
        const limit = parsedLimit ?? readiness.candidates.length;
        const candidates = readiness.candidates.slice(0, limit);
        const summary = {
          ...readiness.summary,
          returnedCount: candidates.length,
          appliedLimit: parsedLimit ?? null,
        };

        return okResult({
          command: "task.ready",
          human: formatTaskReadyHumanOutput({ ...readiness, candidates, summary }),
          data: {
            candidates,
            ...(readiness.inFlight ? { inFlight: readiness.inFlight.map(({ task, pilot }) => ({ id: task.id, title: task.title, ...pilot })) } : {}),
            blocked: readiness.blocked.map((item) => ({
              ...(item.pilot ? { pilot: item.pilot } : {}),
              task: item.task,
              readiness: item.readiness,
              blockerSummary: item.blockerSummary,
              ranking: item.ranking,
            })),
            summary: {
              ...summary,
            },
          },
        });
      }
      case "search": {
        const searchUnknownOption = findUnknownOption(parsed, SEARCH_OPTIONS);
        if (searchUnknownOption !== undefined) {
          return unknownOption("task.search", searchUnknownOption, SEARCH_OPTIONS);
        }

        const missingSearchOption = readMissingOptionValue(parsed.missingOptionValues, "fields");
        if (missingSearchOption !== undefined) {
          return failMissingOptionValue("task.search", missingSearchOption);
        }

        const taskId: string = parsed.positional[1] ?? "";
        const searchText: string = parsed.positional[2] ?? "";
        if (taskId.length === 0 || searchText.trim().length === 0) {
          return invalidSearchInput(
            "task.search",
            "Usage: trekoon task search <task-id> \"search text\" [--fields <csv>] [--preview]",
            "Missing search target",
            {
              taskId,
            },
          );
        }

        const parsedFields = parseCsvEnumOption(readOption(parsed.options, "fields"), SEARCH_REPLACE_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("task.search", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: readOption(parsed.options, "fields"),
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_REPLACE_FIELDS],
          });
        }

        const { matches, summary } = domain.searchTaskScope(taskId, searchText, parsedFields.values);

        return okResult({
          command: "task.search",
          human: formatSearchHuman(matches, "No matches found."),
          data: {
            scope: {
              kind: "task",
              id: taskId,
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
          return unknownOption("task.replace", replaceUnknownOption, REPLACE_OPTIONS);
        }

        const missingReplaceOption =
          readMissingOptionValue(parsed.missingOptionValues, "search") ??
          readMissingOptionValue(parsed.missingOptionValues, "replace") ??
          readMissingOptionValue(parsed.missingOptionValues, "fields");
        if (missingReplaceOption !== undefined) {
          return failMissingOptionValue("task.replace", missingReplaceOption);
        }

        const taskId: string = parsed.positional[1] ?? "";
        const searchText = readOption(parsed.options, "search") ?? "";
        const replacementText = readOption(parsed.options, "replace") ?? "";
        if (taskId.length === 0 || searchText.trim().length === 0) {
          return invalidSearchInput(
            "task.replace",
            "Usage: trekoon task replace <task-id> --search \"text\" --replace \"text\" [--fields <csv>] [--preview|--apply]",
            "Missing replace target",
            {
              taskId,
              search: searchText,
            },
          );
        }

        const rawFields = readOption(parsed.options, "fields");
        const parsedFields = parseCsvEnumOption(rawFields, SEARCH_REPLACE_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("task.replace", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: rawFields,
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_REPLACE_FIELDS],
          });
        }

        const previewMode = resolvePreviewApplyMode(parsed.flags);
        if (previewMode.conflict) {
          return invalidSearchInput("task.replace", "Use either --preview or --apply, not both.", "Conflicting mode flags", {
            flags: ["preview", "apply"],
          });
        }

        const replacementSummary = previewMode.mode === "apply"
          ? mutations.applyTaskReplacement(taskId, searchText, replacementText, parsedFields.values)
          : mutations.previewTaskReplacement(taskId, searchText, replacementText, parsedFields.values);
        const { matches, summary: matchSummary } = replacementSummary;

        const summary = {
          ...matchSummary,
          mode: previewMode.mode,
        };

        return okResult({
          command: "task.replace",
          human: formatSearchHuman(matches, `No ${previewMode.mode === "apply" ? "replacements" : "matches"} found.`),
          data: {
            scope: {
              kind: "task",
              id: taskId,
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
        const normalized = normalizeOptionAliases(parsed, DESCRIPTION_OPTION_ALIASES);
        if (normalized.conflict !== undefined) {
          return optionAliasConflict("task.update", normalized.conflict);
        }
        const commandParsed = normalized.parsed;
        const updateUnknownOption = findUnknownOption(commandParsed, UPDATE_OPTIONS);
        if (updateUnknownOption !== undefined) {
          return unknownOption("task.update", updateUnknownOption, UPDATE_OPTIONS);
        }

        const unexpectedUpdatePositionals = readUnexpectedPositionals(commandParsed, 2);
        if (unexpectedUpdatePositionals.length > 0) {
          return failUnexpectedPositionals("task.update", unexpectedUpdatePositionals);
        }

        const missingUpdateOption =
          readMissingOptionValue(commandParsed.missingOptionValues, "ids") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "append") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "description", "d") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(commandParsed.missingOptionValues, "owner");
        if (missingUpdateOption !== undefined) {
          return failMissingOptionValue("task.update", missingUpdateOption);
        }

        const taskId: string = commandParsed.positional[1] ?? "";
        const updateAll: boolean = hasFlag(commandParsed.flags, "all");
        const rawIds: string | undefined = readOption(commandParsed.options, "ids");
        const ids = parseIdsOption(rawIds);
        const title: string | undefined = readOption(commandParsed.options, "title", "t");
        const description: string | undefined = readOption(commandParsed.options, "description", "d");
        const append: string | undefined = readOption(commandParsed.options, "append");
        const status: string | undefined = readOption(commandParsed.options, "status", "s");
        const owner: string | undefined = readOption(commandParsed.options, "owner");

        if (updateAll && ids.length > 0) {
          return failResult({
            command: "task.update",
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
            command: "task.update",
            human: "Use either --append or --description, not both.",
            data: { code: "invalid_input", fields: ["append", "description"] },
            error: {
              code: "invalid_input",
              message: "--append and --description are mutually exclusive",
            },
          });
        }

        const cascadeMode = updateAll && taskId.length > 0;
        if (cascadeMode) {
          if (title !== undefined || description !== undefined || append !== undefined || owner !== undefined || !isStatusCascadeUpdateStatus(status)) {
            return failCascadeStatusUpdate("task.update", "Task", {
              id: taskId,
              status,
              allowedStatuses: [...STATUS_CASCADE_UPDATE_STATUSES],
              fields: {
                title: title !== undefined,
                description: description !== undefined,
                append: append !== undefined,
                owner: owner !== undefined,
              },
            });
          }

          const cascade = mutations.updateTaskStatusCascade(taskId, status);
          const task = domain.getTaskOrThrow(taskId);

          return okResult({
            command: "task.update",
            human: formatStatusCascadeHuman("task", cascade),
            data: {
              task,
              cascade: buildStatusCascadeData(cascade),
            },
          });
        }

        const hasBulkTarget = (updateAll && taskId.length === 0) || ids.length > 0;
        if (hasBulkTarget) {
          if (taskId.length > 0) {
            return failResult({
              command: "task.update",
              human: "Do not pass a task id when using --all or --ids.",
              data: { code: "invalid_input", id: taskId },
              error: {
                code: "invalid_input",
                message: "Positional id is not allowed with --all/--ids",
              },
            });
          }

          if (title !== undefined || description !== undefined) {
            return failResult({
              command: "task.update",
              human: "Bulk update supports only --append, --status, and/or --owner.",
              data: { code: "invalid_input" },
              error: {
                code: "invalid_input",
                message: "Bulk update supports only --append, --status, and --owner",
              },
            });
          }

          if (append === undefined && status === undefined && owner === undefined) {
            return failResult({
              command: "task.update",
              human: "Bulk update requires --append, --status, and/or --owner.",
              data: { code: "invalid_input" },
              error: {
                code: "invalid_input",
                message: "Missing bulk update fields",
              },
            });
          }

          const tasks = writeTransaction(database.db, () => {
            const targets = updateAll ? [...domain.listTasks()] : ids.map((id) => domain.getTaskOrThrow(id));
            return targets.map((target) =>
              append !== undefined
                ? mutations.appendToTaskDescription({ taskId: target.id, append, status, owner })
                : mutations.updateTask(target.id, { status, owner }),
            );
          });

          return okResult({
            command: "task.update",
            human: `Updated ${tasks.length} task(s)`,
            data: {
              tasks,
              target: updateAll ? "all" : "ids",
              ids: tasks.map((task) => task.id),
            },
          });
        }

        if (taskId.length === 0) {
          return failResult({
            command: "task.update",
            human: "Provide a task id, or use --all/--ids for bulk update.",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing task id",
            },
          });
        }

        const task =
          append !== undefined
            ? mutations.appendToTaskDescription({ taskId, append, status, owner })
            : mutations.updateTask(taskId, { title, description, status, owner });

        return okResult({
          command: "task.update",
          human: `Updated task ${formatTask(task)}`,
          data: { task },
        });
      }
      case "done": {
        const taskId: string = parsed.positional[1] ?? "";
        if (taskId.length === 0) {
          return failResult({
            command: "task.done",
            human: "Provide a task id. Usage: trekoon task done <id>",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing task id",
            },
          });
        }

        const existingTask = domain.getTask(taskId);
        if (!existingTask) {
          return failResult({
            command: "task.done",
            human: `Task not found: ${taskId}`,
            data: { code: "not_found", id: taskId },
            error: {
              code: "not_found",
              message: `Task not found: ${taskId}`,
            },
          });
        }

        // Note: the redundant `if (existingTask.status === "done")` pre-check
        // was removed in the cr-expert hardening pass — `markTaskDoneAtomically`
        // raises `already_done` itself inside the same transaction that would
        // perform the flip, eliminating a race window between this read and
        // the atomic write. The thrown DomainError propagates to the outer
        // catch and is rendered with the same `code: "already_done"` payload
        // by `unexpectedFailureResult`.

        // Single-transaction atomic completion: the entire flow (status flip,
        // event emission, unblocked-diff snapshot) runs inside ONE
        // `BEGIN IMMEDIATE`/`COMMIT` pair. Bypasses the public transition
        // checker — this is the documented allowed exception (see
        // MutationService.markTaskDoneAtomically and docs/machine-contracts.md).
        // A crash mid-flight rolls the row back to its original status; the
        // task is never observable in a phantom `in_progress` state.
        const snapshot = mutations.markTaskDoneAtomically({
          taskId,
          computeSnapshot: ({ domain: txDomain, completed, preBlockedReverseDepIds }) => {
            const openSubtasks = txDomain.getOpenSubtasks(taskId);
            const readiness = buildTaskReadiness(txDomain, completed.epicId);
            const nextCandidate = readiness.candidates[0] ?? null;

            const preBlockedIds = new Set<string>(preBlockedReverseDepIds);
            const unblockedTasks = readiness.candidates
              .filter((item) => preBlockedIds.has(item.task.id))
              .map((item) => ({
                id: item.task.id,
                kind: "task" as const,
                title: item.task.title,
                status: item.task.status,
                wasBlockedBy: [taskId],
              }));

            return {
              completed,
              openSubtaskIds: openSubtasks.map((s) => s.id),
              unblocked: unblockedTasks,
              nextCandidateTask: nextCandidate?.task ?? null,
              readiness: {
                readyCount: readiness.summary.readyCount,
                blockedCount: readiness.summary.blockedCount,
              },
            };
          },
        });

        const openSubtaskCount = snapshot.openSubtaskIds.length;
        const subtaskWarning = openSubtaskCount > 0
          ? `Warning: ${openSubtaskCount} subtask(s) still open.`
          : null;

        let human = `Task ${snapshot.completed.title} marked done.`;
        if (subtaskWarning !== null) {
          human += `\n${subtaskWarning}`;
        }
        if (snapshot.unblocked.length > 0) {
          human += `\nUnblocked: ${snapshot.unblocked.map((t) => t.title).join(", ")}`;
        }
        if (snapshot.nextCandidateTask !== null) {
          human += `\nNext: ${formatTask(snapshot.nextCandidateTask)}`;
        }
        human += `\nReadiness: ready=${snapshot.readiness.readyCount}, blocked=${snapshot.readiness.blockedCount}.`;

        return okResult({
          command: "task.done",
          human,
          data: {
            completed: {
              id: snapshot.completed.id,
              epicId: snapshot.completed.epicId,
              title: snapshot.completed.title,
              status: snapshot.completed.status,
              owner: snapshot.completed.owner,
            },
            openSubtaskIds: snapshot.openSubtaskIds,
            warning: subtaskWarning,
            unblocked: snapshot.unblocked,
            nextCandidate: snapshot.nextCandidateTask !== null
              ? { id: snapshot.nextCandidateTask.id, title: snapshot.nextCandidateTask.title }
              : null,
            readiness: snapshot.readiness,
          },
        });
      }
      case "claim": {
        const claimUnknownOption = findUnknownOption(parsed, CLAIM_OPTIONS);
        if (claimUnknownOption !== undefined) {
          return unknownOption("task.claim", claimUnknownOption, CLAIM_OPTIONS);
        }

        const missingClaimOption = readMissingOptionValue(parsed.missingOptionValues, "owner");
        if (missingClaimOption !== undefined) {
          return failMissingOptionValue("task.claim", missingClaimOption);
        }

        const taskId: string = parsed.positional[1] ?? "";
        if (taskId.length === 0) {
          return failResult({
            command: "task.claim",
            human: "Provide a task id. Usage: trekoon task claim <id> --owner <owner>",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing task id",
            },
          });
        }

        const owner: string | undefined = readOption(parsed.options, "owner");
        if (owner === undefined || owner.trim().length === 0) {
          return failResult({
            command: "task.claim",
            human: "--owner is required. Usage: trekoon task claim <id> --owner <owner>",
            data: { code: "invalid_input", option: "owner" },
            error: {
              code: "invalid_input",
              message: "Missing required option --owner",
            },
          });
        }

        const claimResult = mutations.claimTask({ taskId, owner });

        if (claimResult.claimed) {
          return okResult({
            command: "task.claim",
            human: `Claimed task ${taskId} for ${owner}`,
            data: {
              claimed: true,
              currentOwner: claimResult.currentOwner,
              currentStatus: claimResult.currentStatus,
              task: claimResult.task,
            },
          });
        }

        return okResult({
          command: "task.claim",
          human: `Task ${taskId} not claimed: status=${claimResult.currentStatus}, owner=${claimResult.currentOwner ?? "none"}`,
          data: {
            claimed: false,
            currentOwner: claimResult.currentOwner,
            currentStatus: claimResult.currentStatus,
          },
        });
      }
      case "delete": {
        const taskId: string = parsed.positional[1] ?? "";
        mutations.deleteTask(taskId);

        return okResult({
          command: "task.delete",
          human: `Deleted task ${taskId}`,
          data: { id: taskId },
        });
      }
      default:
        return failResult({
          command: "task",
          human: "Usage: trekoon task <create|create-many|list|show|brief|ready|done|search|replace|update|delete|claim>",
          data: {
            args: context.args,
          },
          error: {
            code: "invalid_subcommand",
            message: "Invalid task subcommand",
          },
        });
    }
  } catch (error: unknown) {
    return failFromError(error);
  } finally {
    database?.close();
  }
}
