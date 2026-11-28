import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  SEARCH_FIELDS,
  findUnknownOption,
  hasFlag,
  parseArgs,
  parseCsvEnumOption,
  parseStrictNonNegativeInt,
  parseStrictPositiveInt,
  readEnumOption,
  readMissingOptionValue,
  readOption,
  readUnexpectedPositionals,
  suggestOptions,
} from "./arg-parser";
import { readOrientationRole, reviewedNextCommand } from "./pilot-orientation";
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
import { boardInbox } from "../domain/conversation";
import { formatBoardInbox } from "../io/board-inbox";
import { TrackerDomain } from "../domain/tracker-domain";
import { type SearchEntityMatch, type TaskRecord } from "../domain/types";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";

function formatTask(task: Pick<TaskRecord, "id" | "epicId" | "title" | "status" | "owner">): string {
  const ownerSuffix = task.owner !== null ? ` | owner=${task.owner}` : "";
  return `${task.id} | epic=${task.epicId} | ${task.title} | ${task.status}${ownerSuffix}`;
}

const VIEW_MODES = ["table", "compact", "tree", "detail"] as const;
const LIST_VIEW_MODES = ["table", "compact"] as const;
const DEFAULT_TASK_LIST_LIMIT = 10;
const LIST_OPTIONS = ["epic", "e", "status", "s", "limit", "l", "cursor", "all", "view"] as const;
const SHOW_OPTIONS = ["view", "all"] as const;
const SEARCH_OPTIONS = ["fields", "preview"] as const;
const BRIEF_OPTIONS = ["owner"] as const;
const STANDARDS_FILENAME = "standards.md";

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

function formatTaskBriefHuman(brief: {
  task: { id: string; title: string; description: string; status: string; owner: string | null };
  epic: { id: string; title: string };
  blockedBy: readonly TaskBriefBlocker[];
  nextCommand: string;
  standards: string | null;
}): string {
  const lines: string[] = [
    `Archived epic: ${brief.epic.title} (${brief.epic.id})`,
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

  lines.push("", `Inspect the epic: ${brief.nextCommand}`);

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

function failUnexpectedPositionals(command: string, unexpected: readonly string[]): CliResult {
  const message = `Unexpected positional arguments: ${unexpected.join(", ")}.`;
  return failResult({
    command,
    human: message,
    data: { unexpectedPositionals: unexpected },
    error: { code: "invalid_input", message },
  });
}

export async function runTask(context: CliContext): Promise<CliResult> {
  let database: TrekoonDatabase | undefined;

  try {
    database = openTrekoonDatabase(context.cwd);
    const parsed = parseArgs(context.args);
    const subcommand: string | undefined = parsed.positional[0];
    const domain = new TrackerDomain(database.db);

    switch (subcommand) {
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
          const nextCommand = reviewedNextCommand(readOrientationRole(database.db, context.cwd), task.epicId, taskId);
          return okResult({
            command: "task.brief",
            human: formatPilotBrief(pilot, nextCommand),
            data: { ...pilot, next: nextCommand, nextCommand },
          });
        }

        const owner = readOption(parsed.options, "owner")?.trim();
        const epic = domain.getEpicOrThrow(task.epicId);
        const dependencies = domain.batchResolveDependencyStatuses([taskId]).get(taskId);
        const blockedBy = (dependencies?.blockers ?? []).map(({ id, kind, status }) => {
          const target = kind === "task" ? domain.getTask(id) : domain.getSubtask(id);
          return { id, kind, title: target?.title ?? id, status };
        });

        const standardsFile = join(database.paths.storageDir, STANDARDS_FILENAME);
        const standards = existsSync(standardsFile) ? readFileSync(standardsFile, "utf8") : null;

        const nextCommand = `trekoon --toon epic show ${epic.id}`;
        const briefTask = {
          id: task.id,
          title: task.title,
          description: task.description,
          status: task.status,
          owner: task.owner,
        };
        const briefEpic = { id: epic.id, title: epic.title };
        const inbox = owner && !process.env.TREKOON_ROLE_FILE
          ? boardInbox(database.db, epic.id, { kind: "owner", name: owner, taskId })
          : undefined;

        const brief = { task: briefTask, epic: briefEpic, blockedBy, nextCommand, standards };
        return okResult({
          command: "task.brief",
          human: formatTaskBriefHuman(brief) + formatBoardInbox(inbox),
          data: { ...brief, ...(inbox ? { boardInbox: inbox } : {}) },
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
        const archivedEpic = epicId && !readiness.inFlight ? domain.getEpic(epicId) : null;
        const nextCommand = archivedEpic ? `trekoon --toon epic show ${archivedEpic.id}`
          : !epicId && !readiness.inFlight && domain.countEpics() > 0 ? "trekoon --toon epic list" : null;
        const limit = parsedLimit ?? readiness.candidates.length;
        const candidates = readiness.candidates.slice(0, limit);
        const summary = {
          ...readiness.summary,
          returnedCount: candidates.length,
          appliedLimit: parsedLimit ?? null,
        };

        return okResult({
          command: "task.ready",
          human: formatTaskReadyHumanOutput({ ...readiness, candidates, summary }) + (nextCommand ? `\nInspect archived work: ${nextCommand}` : ""),
          data: {
            candidates,
            ...(nextCommand ? { nextCommand } : {}),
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

        const parsedFields = parseCsvEnumOption(readOption(parsed.options, "fields"), SEARCH_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("task.search", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: readOption(parsed.options, "fields"),
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_FIELDS],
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
      default:
        return failResult({
          command: "task",
          human: "Usage: trekoon task <list|show|brief|ready|search>",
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
