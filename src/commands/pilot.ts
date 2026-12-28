import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";

import { publicBoardData } from "../board/public-text";
import type { BoardInbox } from "../domain/conversation";
import { DomainError } from "../domain/types";
import { failResult, okResult } from "../io/output";
import { publicPilotData } from "../io/public-text";
import { formatPilotAction } from "../pilot/human-result";
import { type PilotArgs, runPilotAction } from "../pilot/actions";
import { readRole } from "../pilot/role";
import type { PilotOverview } from "../pilot/workflow";
import type { CliContext, CliResult } from "../runtime/command-types";
import { openTrekoonDatabase } from "../storage/database";
import { optionLabel, safeErrorMessage } from "./error-utils";
import { findUnknownOption, parseArgs } from "./arg-parser";

const ACTIONS = new Set([
  "amend",
  "lead",
  "transfer",
  "recover",
  "assign",
  "self",
  "reviewer",
  "claim",
  "submit",
  "return",
  "accept",
  "verify",
  "review",
  "close",
  "resolve",
  "criteria",
  "reopen",
  "continue",
  "subtask",
  "send",
  "answer",
  "ack",
  "resume",
  "brief",
  "history",
  "deliver",
]);

const OPTIONS = ["task", "name", "role-out", "text", "target", "ref", "criterion", "decision", "file", "request-id", "view", "summary"] as const;
const AMEND_FLAGS = ["unarchive", "preserve-tasks"];
const AMEND_OPTIONS = [...OPTIONS, "expect-ideas", ...AMEND_FLAGS];

function readInput(path: string, action: string): unknown {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || !["submit", "verify", "accept", "close"].includes(action)) throw error;
    throw Error("Input file missing. Copy data.template from the guided view, fill it with actual results and save it at the --file path. Then retry.");
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("Use a regular JSON input file of at most 1 MiB.");
    try {
      return JSON.parse(readFileSync(fd, "utf8"));
    } catch {
      throw Error("The action input file must contain valid JSON.");
    }
  } finally {
    closeSync(fd);
  }
}

async function confirmRecovery(epicId: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const confirmation = await rl.question("Replace the current lead? Enter the epic ID to confirm: ");
    return confirmation.trim() === epicId;
  } finally {
    rl.close();
  }
}

/** Trim only the outer reply. Nested evidence and template keys belong to the plan. */
function summaryView(data: Record<string, unknown>) {
  const { next, references, recent, plan, ...result } = data;
  if (result.submission) {
    // The full submitted revision already includes its ID and artifact.
    delete result.submissionId;
    delete result.latestArtifact;
  }
  const review = result.review as PilotOverview["tasks"][number]["review"] | undefined;
  if (review && !review.required && !review.reviewer && !review.decision) delete result.review;
  const board = result.boardInbox as BoardInbox | undefined;
  if (board && !board.questions.length) delete result.boardInbox;
  for (const key of ["feedback", "latestArtifact", "inbox", "holds", "changes", "dependencies", "openSubtasks",
    "constraints", "sharedDecisions", "decisions", "returns", "reviews", "questions", "pendingQuestions"]) {
    const value = result[key];
    if (value === null || (Array.isArray(value) && !value.length)) delete result[key];
  }
  return result;
}

export async function runPilot(context: CliContext): Promise<CliResult> {
  const parsed = parseArgs(context.args);
  const [action, epicId] = parsed.positional;
  const command = action && ACTIONS.has(action) ? "pilot." + action : "pilot";
  let database: ReturnType<typeof openTrekoonDatabase> | undefined;

  try {
    if (!action || !ACTIONS.has(action) || !epicId || parsed.positional.length !== 2) {
      throw Error("Use trekoon pilot <action> <epic-id>. See trekoon pilot --help.");
    }
    const unknown = findUnknownOption(parsed, action === "amend" ? AMEND_OPTIONS : OPTIONS);
    if (unknown) throw Error(`Unknown pilot option ${optionLabel(unknown)}.`);
    const summary = parsed.flags.has("summary");
    if (parsed.options.has("summary") || (summary && !["self", "claim", "resume", "brief"].includes(action))) {
      throw Error("Use --summary without a value with pilot self, claim, resume or brief.");
    }
    for (const flag of AMEND_FLAGS) {
      if (parsed.options.has(flag)) throw Error("Use --" + flag + " without a value.");
    }
    const missing = [...parsed.missingOptionValues].find(key => key !== "summary" && !AMEND_FLAGS.includes(key));
    if (missing) throw Error("Provide a value for --" + missing + ".");
    if (new Set(parsed.providedOptions).size !== parsed.providedOptions.length) {
      throw Error("Provide each option once.");
    }

    if (action !== "review" && parsed.options.has("decision")) throw Error("Use --decision with pilot review.");
    const view = parsed.options.get("view");
    if (view !== undefined && (view !== "guided" || !["resume", "brief"].includes(action))) {
      throw Error("Use --view guided only with pilot resume or pilot brief.");
    }
    const rolePath = process.env.TREKOON_ROLE_FILE;
    const role = readRole(rolePath ? resolve(context.cwd, rolePath) : undefined);
    if (role && (action === "lead" || action === "recover")) {
      throw new DomainError({
        code: "permission_denied",
        message: "This action requires a local operator session without an assigned role.",
      });
    }
    const args: PilotArgs = { role, summary, guided: view === "guided" };
    const expected = parsed.options.get("expect-ideas");
    if (expected !== undefined) args.expectIdeas = expected;
    if (parsed.flags.has("preserve-tasks")) args.preserveTasks = true;
    if (parsed.flags.has("unarchive")) args.unarchive = true;
    for (const key of ["task", "name", "text", "target", "ref", "criterion", "decision"] as const) {
      const value = parsed.options.get(key);
      if (value !== undefined) args[key] = value;
    }
    const roleOut = parsed.options.get("role-out");
    if (roleOut !== undefined) args.roleOut = resolve(context.cwd, roleOut);
    const requestId = parsed.options.get("request-id");
    if (requestId !== undefined) args.requestId = requestId;
    const file = parsed.options.get("file");
    if (file !== undefined) args.input = readInput(resolve(context.cwd, file), action);
    if (action === "recover") {
      if (!(await confirmRecovery(epicId))) {
        throw new DomainError({
          code: "confirmation_required",
          message: "A local operator must confirm lead recovery in an interactive terminal.",
        });
      }
      args.humanRecovery = true;
    }
    database = openTrekoonDatabase(context.cwd);
    const data = publicPilotData(runPilotAction(database.db, context.cwd, epicId, action, args));
    return okResult({
      command,
      data: summary && action !== "self" ? summaryView(data) : data,
      human: context.mode === "human" ? formatPilotAction(action, data, summary) : "",
    });
  } catch (error) {
    const message = safeErrorMessage(error, "Pilot action failed.");
    const task = parsed.options.get("task");
    const scope = ["submit", "verify", "accept"].includes(action ?? "") && task && /^[a-z0-9_-]+$/i.test(task) ? " --task " + task : "";
    const failure = failResult({
      command,
      data: {
        next: epicId && /^[a-z0-9-]+$/i.test(epicId) && (process.env.TREKOON_ROLE_FILE || error instanceof DomainError && error.code === "permission_denied")
          ? "trekoon --toon pilot resume " + epicId + scope + " --view guided" : "trekoon --toon pilot --help",
        ...(error instanceof DomainError ? error.details : {}),
      },
      human: message,
      error: { code: error instanceof DomainError ? error.code : "invalid_input", message },
    });
    return action === "amend" ? publicBoardData(failure) : failure;
  } finally {
    database?.close();
  }
}
