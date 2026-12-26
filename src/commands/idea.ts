import { randomUUID } from "node:crypto";

import { publicBoardData, publicBoardText } from "../board/public-text";
import {
  archiveIdea, createIdea, listIdeas, postIdeaComment, readIdeaThread, updateIdea,
  type IdeaRecord, type IdeaThread,
} from "../domain/ideas";
import { formatHumanTable } from "../io/human-table";
import { failResult, okResult } from "../io/output";
import { publicText } from "../io/public-text";
import type { CliContext, CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";
import { findUnknownOption, hasFlag, parseArgs, parseStrictPositiveInt, readOption } from "./arg-parser";
import { failMissingOptionValue, redactSensitive, unexpectedFailureResult, unknownOption } from "./error-utils";

const OPTIONS = new Map<string, readonly string[]>([
  ["create", ["title", "description", "request-id"]],
  ["list", ["status"]],
  ["show", []],
  ["edit", ["title", "description", "clear-description", "revision"]],
  ["comment", ["text", "request-id"]],
  ["archive", ["revision"]],
]);

// Hide credentials and private links, but keep local paths: planners need the files people mention.
function cliData<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, (_key, value: unknown) =>
    typeof value === "string" ? redactSensitive(publicText(value), "prose") : value));
}

function saved(command: string, record: IdeaRecord): CliResult {
  const idea = cliData(record);
  return okResult({
    command, data: { idea },
    human: `Saved idea ${idea.id} | ${idea.title} | ${idea.status} | revision ${idea.revision}`,
  });
}

function formatThread(idea: IdeaThread): string {
  const lines = [idea.title, `${idea.id} | ${idea.status} | revision ${idea.revision}`];
  if (idea.epicId) lines.push(`Epic: ${idea.epicId}`, `Tasks: ${idea.taskIds.join(", ")}`);
  if (idea.description) lines.push("", idea.description);
  lines.push("", `Comments (${idea.commentCount})`);
  for (const comment of idea.comments) {
    lines.push("", `${comment.author} | ${new Date(comment.createdAt).toISOString()}`, comment.text);
  }
  return lines.join("\n");
}

export async function runIdea({ args, cwd }: CliContext): Promise<CliResult> {
  const [action = "", ...rest] = args;
  const allowed = OPTIONS.get(action);
  const command = allowed ? `idea.${action}` : "idea";
  const invalid = (message: string): CliResult => failResult({
    command, data: {}, human: message, error: { code: "invalid_input", message },
  });
  const parsed = parseArgs(rest);
  const target = parsed.positional[0]?.trim() ?? "";
  const title = readOption(parsed.options, "title");
  const clearDescription = hasFlag(parsed.flags, "clear-description");
  const description = clearDescription ? "" : readOption(parsed.options, "description");
  const requestId = readOption(parsed.options, "request-id")?.trim();
  const revision = parseStrictPositiveInt(readOption(parsed.options, "revision"));
  if (allowed) {
    const unknown = findUnknownOption(parsed, allowed);
    if (unknown !== undefined) return unknownOption(command, publicBoardText(unknown), allowed);
    const missing = [...parsed.missingOptionValues].find(key => key !== "clear-description");
    if (missing !== undefined) return failMissingOptionValue(command, missing);
    if (parsed.options.has("clear-description")) return invalid("--clear-description takes no value.");
    if (clearDescription && parsed.options.has("description")) return invalid("Use either --description or --clear-description.");
    if (new Set(parsed.providedOptions).size !== parsed.providedOptions.length) return invalid("Supply each option once.");
    const maxArgs = action === "list" || (action === "create" && title !== undefined) ? 0 : 1;
    if (parsed.positional.length > maxArgs) return invalid("Unexpected positional argument. See trekoon idea --help.");
    if (action !== "list" && action !== "create" && !target) return invalid(`Supply an idea ID: trekoon idea ${action} <idea-id>.`);
    if (title !== undefined && !title.trim()) return invalid("Supply a non-empty idea title.");
    if (requestId === "") return invalid("Supply a non-empty --request-id.");
    if (revision !== undefined && !Number.isSafeInteger(revision)) return invalid("Use a positive integer for --revision.");
  }

  // Invalid invocations should not initialize repository storage.
  let database: TrekoonDatabase | undefined;
  const open = () => (database ??= openTrekoonDatabase(cwd)).db;
  try {
    switch (action) {
      case "create":
        if (!title && !target) return invalid("Supply a non-empty idea title.");
        return saved(command, createIdea(open(), cwd, {
          title: title ?? target, description: description ?? "", ...(requestId && { requestId }),
        }));
      case "list": {
        const status = readOption(parsed.options, "status") ?? "open";
        if (status !== "open" && status !== "planned" && status !== "archived") {
          return invalid("Use --status open, planned or archived.");
        }
        const ideas = cliData(listIdeas(open(), { status }));
        const human = ideas.length ? formatHumanTable(
          ["ID", "TITLE", "STATUS", "COMMENTS"],
          ideas.map(idea => [idea.id, idea.title, idea.status, String(idea.commentCount)]), { wrapColumns: [1] },
        ) : `No ${status} ideas.`;
        return okResult({ command, data: { ideas }, human });
      }
      case "show": {
        const idea = cliData(readIdeaThread(open(), target));
        return okResult({ command, data: { idea }, human: formatThread(idea) });
      }
      case "edit":
        if (title === undefined && description === undefined) return invalid("Supply --title, --description or --clear-description.");
        return saved(command, updateIdea(open(), cwd, target, {
          ...(title !== undefined && { title }), ...(description !== undefined && { description }),
        }, revision));
      case "comment": {
        const text = readOption(parsed.options, "text");
        if (!text?.trim()) return invalid("Supply a non-empty comment with --text.");
        const comment = cliData(postIdeaComment(open(), cwd, {
          ideaId: target, text, requestId: requestId ?? randomUUID(),
        }, "CLI user"));
        return okResult({ command, data: { comment }, human: `Saved comment ${comment.id} on idea ${comment.ideaId}.` });
      }
      case "archive":
        return saved(command, archiveIdea(open(), cwd, target, revision));
      default: {
        const usage = "Usage: trekoon idea <create|list|show|edit|comment|archive> [options]";
        return failResult({ command, data: {}, human: usage, error: { code: "invalid_subcommand", message: usage } });
      }
    }
  } catch (error) {
    return publicBoardData(unexpectedFailureResult(error, { command, human: `Failed to ${action} idea.` }));
  } finally {
    database?.close();
  }
}
