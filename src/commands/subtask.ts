import {
  findUnknownOption,
  parseArgs,
  readOption,
  readUnexpectedPositionals,
} from "./arg-parser";
import { statusLabel } from "../pilot/presentation";
import { listPage, parseListOptions } from "./list";
import { searchScope } from "./search";
import { failUnexpectedPositionals, unexpectedFailureResult, unknownOption } from "./error-utils";

import { TrackerDomain } from "../domain/tracker-domain";
import { type SubtaskRecord } from "../domain/types";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";

function formatSubtask(subtask: SubtaskRecord): string {
  return `${subtask.id} | task=${subtask.taskId} | ${subtask.title} | ${statusLabel(subtask)}`;
}

const SHOW_OPTIONS = [] as const;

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
    subtasks.map((subtask) => [subtask.id, subtask.taskId, subtask.title, statusLabel(subtask)]),
    { wrapColumns: [2] },
  );
}

function failFromError(error: unknown): CliResult {
  return unexpectedFailureResult(error, {
    command: "subtask",
    human: "Unexpected subtask command failure",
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
        const options = parseListOptions("subtask", parsed);
        if ("ok" in options) return options;
        const taskId = readOption(parsed.options, "task", "t") ?? parsed.positional[1];
        const { items: subtasks, meta } = domain.readTransaction(() => {
          const archived = domain.archivedTaskIds();
          const records = domain.listSubtasks(taskId)
            .filter(item => options.includeAll || !archived.has(item.taskId))
            .map(item => ({ ...item, archived: archived.has(item.taskId) }));
          return listPage(records, options, { taskId: taskId ?? null });
        });
        const listView = options.view ?? "table";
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
          ...(context.mode === "human" ? {} : { meta }),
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
        const archived = domain.archivedEpicIds().has(parentTask.epicId);

        return okResult({
          command: "subtask.show",
          human: formatSubtaskShowTable(subtask, parentTask) + (archived ? "\nArchived on the board." : ""),
          data: {
            subtask: { ...subtask, archived },
            parentTask: {
              id: parentTask.id,
              title: parentTask.title,
            },
          },
        });
      }
      case "search":
        return searchScope("subtask", parsed, domain.searchSubtaskScope.bind(domain));
      default:
        return failResult({
          command: "subtask",
          human: "Usage: trekoon subtask <list|show|search> [options]",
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
