import { runBoard } from "../commands/board";
import { runHelp } from "../commands/help";
import { runDep } from "../commands/dep";
import { runEpic } from "../commands/epic";
import { runEvents } from "../commands/events";
import { runInit } from "../commands/init";
import { runMigrate } from "../commands/migrate";
import { runPilot } from "../commands/pilot";
import { runQuickstart } from "../commands/quickstart";
import { runSession } from "../commands/session";
import { runSkills } from "../commands/skills";
import { runSubtask } from "../commands/subtask";
import { runSync } from "../commands/sync";
import { runTask } from "../commands/task";
import { runWipe } from "../commands/wipe";
import { failResult, okResult, renderResult, type RenderOptions } from "../io/output";
import { resolveStorageResolutionDiagnostics } from "../storage/database";
import { type CliContext, type CliResult, type OutputMode } from "./command-types";
import { CLI_VERSION } from "./version";
import { resolveStoragePaths } from "../storage/path";

const SUPPORTED_ROOT_COMMANDS: readonly string[] = [
  "help",
  "board",
  "init",
  "quickstart",
  "session",
  "epic",
  "pilot",
  "task",
  "subtask",
  "dep",
  "events",
  "migrate",
  "sync",
  "skills",
  "update",
  "wipe",
];

// A role-bearing child can inspect context and can write through the pilot domain.
function isScopedCommand(command:string,args:readonly string[]):boolean {
  if (["pilot","session","quickstart","help"].includes(command)) return true;
  if (command === "epic" && args[0] === "reply") return true; // The reply validates its role inside the write transaction.
  const reads:Record<string,readonly string[]>={
    epic:["show","list","search","export","waves"],
    task:["show","list","search","brief","ready"],subtask:["show","list","search"],
    dep:["list","reverse"], sync:["status","conflicts"], migrate:["status"],skills:["status"],
  };
  return reads[command]?.includes(args[0]??"")??false;
}

export interface ParsedInvocation {
  readonly mode: OutputMode;
  readonly verbose: boolean;
  readonly command: string | null;
  readonly args: readonly string[];
  readonly wantsHelp: boolean;
  readonly wantsVersion: boolean;
}

export interface ParseInvocationOptions {
  readonly stdoutIsTTY?: boolean;
}

export function parseInvocation(argv: readonly string[], options: ParseInvocationOptions = {}): ParsedInvocation {
  const stdoutIsTTY: boolean = options.stdoutIsTTY ?? Boolean(process.stdout.isTTY);
  let explicitMode: OutputMode | null = null;
  let verbose = false;
  let wantsHelp = false;
  let wantsVersion = false;
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token: string | undefined = argv[index];
    if (!token) {
      continue;
    }

    if (token === "--json") {
      explicitMode = "json";
      continue;
    }

    if (token === "--toon") {
      explicitMode = "toon";
      continue;
    }

    if (token === "--verbose") {
      verbose = true;
      continue;
    }

    if (token === "--help" || token === "-h") {
      wantsHelp = true;
      continue;
    }

    if (token === "--version" || token === "-v") {
      wantsVersion = true;
      continue;
    }

    positionals.push(token);
  }

  return {
    // Preserve the long-standing script contract: non-TTY defaults to
    // raw JSON unless callers explicitly request TOON.
    mode: explicitMode ?? (stdoutIsTTY ? "human" : "json"),
    verbose,
    command: positionals[0] ?? null,
    args: positionals.slice(1),
    wantsHelp,
    wantsVersion,
  };
}

export function renderShellResult(
  result: CliResult,
  mode: OutputMode,
  options: { verbose?: boolean } = {},
): string {
  const renderOptions: RenderOptions = {
    verbose: options.verbose ?? false,
  };

  return renderResult(result, mode, renderOptions);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === "string");
}

function readResultStorageResolutionDiagnostics(result: CliResult) {
  const data: unknown = result.data;
  if (!data || typeof data !== "object") {
    return null;
  }

  const candidate: Record<string, unknown> = data as Record<string, unknown>;
  if (
    typeof candidate.invocationCwd !== "string"
    || typeof candidate.storageMode !== "string"
    || (candidate.repoCommonDir !== null && typeof candidate.repoCommonDir !== "string")
    || typeof candidate.worktreeRoot !== "string"
    || typeof candidate.sharedStorageRoot !== "string"
    || typeof candidate.databaseFile !== "string"
    || typeof candidate.legacyStateDetected !== "boolean"
    || typeof candidate.recoveryRequired !== "boolean"
    || typeof candidate.recoveryStatus !== "string"
    || !isStringArray(candidate.legacyDatabaseFiles)
    || !isStringArray(candidate.trackedStorageFiles)
    || typeof candidate.operatorAction !== "string"
  ) {
    return null;
  }

  return {
    invocationCwd: candidate.invocationCwd,
    storageMode: candidate.storageMode,
    repoCommonDir: candidate.repoCommonDir,
    worktreeRoot: candidate.worktreeRoot,
    sharedStorageRoot: candidate.sharedStorageRoot,
    databaseFile: candidate.databaseFile,
    legacyStateDetected: candidate.legacyStateDetected,
    recoveryRequired: candidate.recoveryRequired,
    recoveryStatus: candidate.recoveryStatus,
    legacyDatabaseFiles: candidate.legacyDatabaseFiles,
    trackedStorageFiles: candidate.trackedStorageFiles,
    operatorAction: candidate.operatorAction,
  };
}

function withStorageRootDiagnostics(result: CliResult, cwd: string): CliResult {
  const paths = resolveStoragePaths(cwd);
  const diagnostics = paths.diagnostics;
  const resultDiagnostics = readResultStorageResolutionDiagnostics(result);
  const resolutionDiagnostics = resultDiagnostics ?? resolveStorageResolutionDiagnostics(cwd);

  if (
    !resolutionDiagnostics.legacyStateDetected
    && diagnostics.warnings.length === 0
    && diagnostics.errors.length === 0
    && resultDiagnostics === null
  ) {
    return result;
  }

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      storageRootDiagnostics: {
        invocationCwd: diagnostics.invocationCwd,
        storageMode: diagnostics.storageMode,
        repoCommonDir: diagnostics.repoCommonDir,
        worktreeRoot: diagnostics.worktreeRoot,
        sharedStorageRoot: diagnostics.sharedStorageRoot,
        databaseFile: diagnostics.databaseFile,
        legacyStateDetected: resolutionDiagnostics.legacyStateDetected,
        recoveryRequired: resolutionDiagnostics.recoveryRequired,
        recoveryStatus: resolutionDiagnostics.recoveryStatus,
        legacyDatabaseFiles: resolutionDiagnostics.legacyDatabaseFiles,
        trackedStorageFiles: resolutionDiagnostics.trackedStorageFiles,
        operatorAction: resolutionDiagnostics.operatorAction,
        warnings: diagnostics.warnings,
        errors: diagnostics.errors,
      },
    },
  };
}

export async function executeShell(parsed: ParsedInvocation, cwd: string = process.cwd()): Promise<CliResult> {
  if (parsed.command === "--compact" || parsed.args.includes("--compact")) {
    const message = "Unknown global option --compact. Use --view compact on supported list and show commands.";
    return failResult({ command: "cli", human: message, error: { code: "unknown_option", message }, data: { option: "--compact" } });
  }
  if (parsed.wantsVersion) {
    return okResult({
      command: "version",
      human: CLI_VERSION,
      data: { version: CLI_VERSION },
    });
  }

  if (parsed.wantsHelp) {
    const helpContext: CliContext = {
      mode: parsed.mode,
      cwd,
      args: parsed.command ? [parsed.command] : [],
    };

    return withStorageRootDiagnostics(await runHelp(helpContext), cwd);
  }

  if (!parsed.command) {
    return withStorageRootDiagnostics(
      await runHelp({
      mode: parsed.mode,
      args: [],
      cwd,
      }),
      cwd,
    );
  }

  if (!SUPPORTED_ROOT_COMMANDS.includes(parsed.command)) {
    return withStorageRootDiagnostics(
      failResult({
      command: "shell",
      human: `Unknown command: ${parsed.command}\nRun 'trekoon --help' for usage.`,
      data: {
        command: parsed.command,
        supportedCommands: SUPPORTED_ROOT_COMMANDS,
      },
      error: {
        code: "unknown_command",
        message: `Unknown command '${parsed.command}'`,
      },
      }),
      cwd,
    );
  }

  if (process.env.TREKOON_ROLE_FILE && !isScopedCommand(parsed.command, parsed.args)) {
    return failResult({
      command: parsed.command, data: {},
      human: "This session has an epic assignment. Use its pilot action or open a local operator session for repository administration.",
      error: {code:"permission_denied",message:"A scoped role cannot use this repository-wide action."},
    });
  }

  const context: CliContext = {
    mode: parsed.mode,
    args: parsed.args,
    cwd,
  };

  let result: CliResult;

  switch (parsed.command) {
    case "help":
      result = await runHelp(context);
      break;
    case "board":
      result = await runBoard(context);
      break;
    case "init":
      result = await runInit(context);
      break;
    case "quickstart":
      result = await runQuickstart(context);
      break;
    case "wipe":
      result = await runWipe(context);
      break;
    case "pilot":
      result = await runPilot(context);
      break;
    case "epic":
      result = await runEpic(context);
      break;
    case "task":
      result = await runTask(context);
      break;
    case "subtask":
      result = await runSubtask(context);
      break;
    case "dep":
      result = await runDep(context);
      break;
    case "events":
      result = await runEvents(context);
      break;
    case "migrate":
      result = await runMigrate(context);
      break;
    case "sync":
      result = await runSync(context);
      break;
    case "session":
      result = await runSession(context);
      break;
    case "skills":
      result = await runSkills(context);
      break;
    case "update":
      // Route `trekoon update` to `trekoon skills update` internally.
      result = await runSkills({ ...context, args: ["update", ...context.args] });
      break;
    default:
      result = failResult({
        command: "shell",
        human: `Unhandled command: ${parsed.command}`,
        data: { command: parsed.command },
        error: {
          code: "unhandled_command",
          message: `No shell handler for '${parsed.command}'`,
        },
      });
      break;
  }

  return withStorageRootDiagnostics(result, cwd);
}
