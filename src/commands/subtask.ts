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
import { unexpectedFailureResult } from "./error-utils";

import { TrackerDomain } from "../domain/tracker-domain";
import { type SearchEntityMatch, type SubtaskRecord } from "../domain/types";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";

function formatSubtask(subtask: SubtaskRecord): string {
  return `${subtask.id} | task=${subtask.taskId} | ${subtask.title} | ${subtask.status}`;
}

const VIEW_MODES = ["table", "compact"] as const;
const DEFAULT_SUBTASK_LIST_LIMIT = 10;
const DEFAULT_OPEN_SUBTASK_STATUSES = ["in_progress", "todo"] as const;
const LIST_OPTIONS = ["task", "t", "status", "s", "limit", "l", "cursor", "all", "view"] as const;
const SHOW_OPTIONS = [] as const;
const SEARCH_OPTIONS = ["fields", "preview"] as const;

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

function subtaskStatusPriority(status: string): number {
  if (status === "in_progress") {
    return 0;
  }

  if (status === "todo") {
    return 1;
  }

  return 2;
}

function filterSortAndLimitSubtasks(
  subtasks: readonly SubtaskRecord[],
  statuses: readonly string[] | undefined,
  limit: number | undefined,
  cursor: number,
): { subtasks: SubtaskRecord[]; pagination: { hasMore: boolean; nextCursor: string | null } } {
  const allowedStatuses = statuses === undefined ? undefined : new Set(statuses);
  const filtered = allowedStatuses === undefined ? [...subtasks] : subtasks.filter((subtask) => allowedStatuses.has(subtask.status));
  const sorted = [...filtered].sort((left, right) => {
    const byStatus = subtaskStatusPriority(left.status) - subtaskStatusPriority(right.status);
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
      subtasks: sorted,
      pagination: {
        hasMore: false,
        nextCursor: null,
      },
    };
  }

  const pagedSubtasks = sorted.slice(cursor, cursor + limit);
  const nextIndex = cursor + pagedSubtasks.length;
  const hasMore = nextIndex < sorted.length;
  return {
    subtasks: pagedSubtasks,
    pagination: {
      hasMore,
      nextCursor: hasMore ? `${nextIndex}` : null,
    },
  };
}

function formatSubtaskShowTable(subtask: SubtaskRecord, parentTask: { id: string; title: string }): string {
  const sections: string[] = [];
  sections.push("SUBTASK");
  sections.push(
    formatHumanTable(
      ["ID", "TASK", "TITLE", "STATUS", "OWNER", "DESCRIPTION"],
      [[subtask.id, subtask.taskId, subtask.title, subtask.status, subtask.owner ?? "", subtask.description]],
      { wrapColumns: [2, 5] },
    ),
  );
  sections.push("\nPARENT TASK");
  sections.push(formatHumanTable(["ID", "TITLE"], [[parentTask.id, parentTask.title]], { wrapColumns: [1] }));
  return sections.join("\n");
}

function formatSubtaskListTable(subtasks: readonly SubtaskRecord[]): string {
  return formatHumanTable(
    ["ID", "TASK", "TITLE", "STATUS"],
    subtasks.map((subtask) => [subtask.id, subtask.taskId, subtask.title, subtask.status]),
    { wrapColumns: [2] },
  );
}

function failFromError(error: unknown): CliResult {
  return unexpectedFailureResult(error, {
    command: "subtask",
    human: "Unexpected subtask command failure",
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

export async function runSubtask(context: CliContext): Promise<CliResult> {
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
          return unknownOption("subtask.list", listUnknownOption, LIST_OPTIONS);
        }

        const unexpectedListPositionals = readUnexpectedPositionals(parsed, 2);
        if (unexpectedListPositionals.length > 0) {
          return failUnexpectedPositionals("subtask.list", unexpectedListPositionals);
        }

        const missingListOption =
          readMissingOptionValue(parsed.missingOptionValues, "view") ??
          readMissingOptionValue(parsed.missingOptionValues, "status", "s") ??
          readMissingOptionValue(parsed.missingOptionValues, "limit", "l") ??
          readMissingOptionValue(parsed.missingOptionValues, "cursor") ??
          readMissingOptionValue(parsed.missingOptionValues, "task", "t");
        if (missingListOption !== undefined) {
          return failMissingOptionValue("subtask.list", missingListOption);
        }

        const rawView: string | undefined = readOption(parsed.options, "view");
        const view = readEnumOption(parsed.options, VIEW_MODES, "view");
        const includeAll = hasFlag(parsed.flags, "all");
        const rawStatuses = readOption(parsed.options, "status", "s");
        const rawLimit = readOption(parsed.options, "limit", "l");
        const rawCursor = readOption(parsed.options, "cursor");

        if (rawView !== undefined && view === undefined) {
          return failResult({
            command: "subtask.list",
            human: "Invalid --view value. Use: table, compact",
            data: { view: rawView, allowedViews: VIEW_MODES },
            error: {
              code: "invalid_input",
              message: "Invalid --view value",
            },
          });
        }

        if (includeAll && rawStatuses !== undefined) {
          return failResult({
            command: "subtask.list",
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
            command: "subtask.list",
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
            command: "subtask.list",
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
            command: "subtask.list",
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
            command: "subtask.list",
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
            command: "subtask.list",
            human: "Invalid --cursor value. Use an integer >= 0.",
            data: { code: "invalid_input", cursor: rawCursor },
            error: {
              code: "invalid_input",
              message: "Invalid --cursor value",
            },
          });
        }

        const taskId: string | undefined = readOption(parsed.options, "task", "t") ?? parsed.positional[1];
        const selectedStatuses = includeAll
          ? undefined
          : statuses ?? [...DEFAULT_OPEN_SUBTASK_STATUSES];
        const selectedLimit = includeAll
          ? undefined
          : parsedLimit ?? DEFAULT_SUBTASK_LIST_LIMIT;
        const listed = filterSortAndLimitSubtasks(
          domain.listSubtasks(taskId),
          selectedStatuses,
          selectedLimit,
          parsedCursor ?? 0,
        );
        const subtasks = listed.subtasks;
        const listView = view ?? "table";
        const human =
          subtasks.length === 0
            ? "No subtasks found."
            : listView === "compact"
              ? subtasks.map(formatSubtask).join("\n")
              : formatSubtaskListTable(subtasks);

        return okResult({
          command: "subtask.list",
          human,
          data: { subtasks },
          ...(context.mode === "human"
            ? {}
            : {
                meta: {
                  pagination: listed.pagination,
                  defaults: {
                    statuses: !includeAll && statuses === undefined ? [...DEFAULT_OPEN_SUBTASK_STATUSES] : null,
                    limit: !includeAll && parsedLimit === undefined ? DEFAULT_SUBTASK_LIST_LIMIT : null,
                    cursor: parsedCursor === undefined ? 0 : null,
                    view: view === undefined ? "table" : null,
                  },
                  filters: {
                    taskId: taskId ?? null,
                    statuses: selectedStatuses ?? null,
                    includeAll,
                  },
                  truncation: {
                    applied: listed.pagination.hasMore,
                    returned: subtasks.length,
                    limit: selectedLimit ?? null,
                  },
                },
              }),
        });
      }
      case "show": {
        const showUnknownOption = findUnknownOption(parsed, SHOW_OPTIONS);
        if (showUnknownOption !== undefined) {
          return unknownOption("subtask.show", showUnknownOption, SHOW_OPTIONS);
        }

        const unexpectedShowPositionals = readUnexpectedPositionals(parsed, 2);
        if (unexpectedShowPositionals.length > 0) {
          return failUnexpectedPositionals("subtask.show", unexpectedShowPositionals);
        }

        const subtaskId: string = parsed.positional[1] ?? "";
        if (subtaskId.length === 0) {
          return failResult({
            command: "subtask.show",
            human: "Provide a subtask id. Usage: trekoon subtask show <id>",
            data: { code: "invalid_input" },
            error: {
              code: "invalid_input",
              message: "Missing subtask id",
            },
          });
        }

        const subtask = domain.getSubtask(subtaskId);
        if (!subtask) {
          const matchingTask = domain.getTask(subtaskId);
          if (matchingTask) {
            return failResult({
              command: "subtask.show",
              human: `ID belongs to a task. Use: trekoon task show ${subtaskId}`,
              data: {
                code: "wrong_entity_type",
                id: subtaskId,
                expected: "subtask",
                actual: "task",
                hint: `trekoon task show ${subtaskId}`,
              },
              error: {
                code: "wrong_entity_type",
                message: `ID belongs to task '${subtaskId}', not a subtask`,
              },
            });
          }

          const matchingEpic = domain.getEpic(subtaskId);
          if (matchingEpic) {
            return failResult({
              command: "subtask.show",
              human: `ID belongs to an epic. Use: trekoon epic show ${subtaskId}`,
              data: {
                code: "wrong_entity_type",
                id: subtaskId,
                expected: "subtask",
                actual: "epic",
                hint: `trekoon epic show ${subtaskId}`,
              },
              error: {
                code: "wrong_entity_type",
                message: `ID belongs to epic '${subtaskId}', not a subtask`,
              },
            });
          }

          return failResult({
            command: "subtask.show",
            human: `Subtask not found: ${subtaskId}`,
            data: { code: "not_found", id: subtaskId },
            error: {
              code: "not_found",
              message: `Subtask not found: ${subtaskId}`,
            },
          });
        }

        const parentTask = domain.getTaskOrThrow(subtask.taskId);

        return okResult({
          command: "subtask.show",
          human: formatSubtaskShowTable(subtask, parentTask),
          data: {
            subtask,
            parentTask: {
              id: parentTask.id,
              title: parentTask.title,
            },
          },
        });
      }
      case "search": {
        const searchUnknownOption = findUnknownOption(parsed, SEARCH_OPTIONS);
        if (searchUnknownOption !== undefined) {
          return unknownOption("subtask.search", searchUnknownOption, SEARCH_OPTIONS);
        }

        const missingSearchOption = readMissingOptionValue(parsed.missingOptionValues, "fields");
        if (missingSearchOption !== undefined) {
          return failMissingOptionValue("subtask.search", missingSearchOption);
        }

        const subtaskId: string = parsed.positional[1] ?? "";
        const searchText: string = parsed.positional[2] ?? "";
        if (subtaskId.length === 0 || searchText.trim().length === 0) {
          return invalidSearchInput(
            "subtask.search",
            "Usage: trekoon subtask search <subtask-id> \"search text\" [--fields <csv>] [--preview]",
            "Missing search target",
            {
              subtaskId,
            },
          );
        }

        const parsedFields = parseCsvEnumOption(readOption(parsed.options, "fields"), SEARCH_FIELDS);
        if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
          return invalidSearchInput("subtask.search", "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
            fields: readOption(parsed.options, "fields"),
            invalidFields: parsedFields.invalidValues,
            allowedFields: [...SEARCH_FIELDS],
          });
        }

        const { matches, summary } = domain.searchSubtaskScope(subtaskId, searchText, parsedFields.values);

        return okResult({
          command: "subtask.search",
          human: formatSearchHuman(matches, "No matches found."),
          data: {
            scope: {
              kind: "subtask",
              id: subtaskId,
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
          command: "subtask",
          human: "Usage: trekoon subtask <list|show|search>",
          data: {
            args: context.args,
          },
          error: {
            code: "invalid_subcommand",
            message: "Invalid subtask subcommand",
          },
        });
    }
  } catch (error: unknown) {
    return failFromError(error);
  } finally {
    database?.close();
  }
}
