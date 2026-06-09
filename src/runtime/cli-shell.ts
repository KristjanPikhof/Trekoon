import { runBoard } from "../commands/board";
import { runHelp } from "../commands/help";
import { runDep } from "../commands/dep";
import { runEpic } from "../commands/epic";
import { runEvents } from "../commands/events";
import { runInit } from "../commands/init";
import { runMigrate } from "../commands/migrate";
import { runQuickstart } from "../commands/quickstart";
import { runSession } from "../commands/session";
import { runSkills } from "../commands/skills";
import { runSuggest } from "../commands/suggest";
import { runSubtask } from "../commands/subtask";
import { runSync } from "../commands/sync";
import { runTask } from "../commands/task";
import { runWipe } from "../commands/wipe";
import { failResult, okResult, renderResult, type RenderOptions } from "../io/output";
import { resolveStorageResolutionDiagnostics } from "../storage/database";
import { type CliContext, type CliResult, type CompatibilityMode, type OutputMode } from "./command-types";
import { CLI_VERSION } from "./version";
import { resolveStoragePaths } from "../storage/path";

const SUPPORTED_ROOT_COMMANDS: readonly string[] = [
  "help",
  "board",
  "init",
  "quickstart",
  "session",
  "epic",
  "task",
  "subtask",
  "dep",
  "events",
  "migrate",
  "sync",
  "skills",
  "suggest",
  "update",
  "wipe",
  "serve",
];

export interface ParsedInvocation {
  readonly mode: OutputMode;
  readonly compact: boolean;
  readonly compatibilityMode: CompatibilityMode | null;
  readonly compatibilityModeRaw: string | null;
  readonly compatibilityModeMissingValue: boolean;
  readonly command: string | null;
  readonly args: readonly string[];
  readonly wantsHelp: boolean;
  readonly wantsVersion: boolean;
  readonly wantsDaemon: boolean;
}

export interface ParseInvocationOptions {
  readonly stdoutIsTTY?: boolean;
}

export function parseInvocation(argv: readonly string[], options: ParseInvocationOptions = {}): ParsedInvocation {
  const stdoutIsTTY: boolean = options.stdoutIsTTY ?? Boolean(process.stdout.isTTY);
  let explicitMode: OutputMode | null = null;
  let compact = false;
  let compatibilityModeRaw: string | null = null;
  let compatibilityModeMissingValue = false;
  let wantsHelp = false;
  let wantsVersion = false;
  let wantsDaemon = false;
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

    if (token === "--compact") {
      compact = true;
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

    if (token === "--daemon") {
      wantsDaemon = true;
      continue;
    }

    if (token === "--compat") {
      const maybeValue: string | undefined = argv[index + 1];
      if (!maybeValue || maybeValue.startsWith("--")) {
        compatibilityModeMissingValue = true;
        continue;
      }

      compatibilityModeRaw = maybeValue;
      index += 1;
      continue;
    }

    positionals.push(token);
  }

  const compatibilityMode: CompatibilityMode | null =
    compatibilityModeRaw === "legacy-sync-command-ids" ? compatibilityModeRaw : null;

  return {
    // Non-TTY consumers are almost always agents/scripts; toon is the
    // canonical machine format. Use --json to opt into raw JSON.
    mode: explicitMode ?? (stdoutIsTTY ? "human" : "toon"),
    compact,
    compatibilityMode,
    compatibilityModeRaw,
    compatibilityModeMissingValue,
    command: positionals[0] ?? null,
    args: positionals.slice(1),
    wantsHelp,
    wantsVersion,
    wantsDaemon,
  };
}

export function renderShellResult(
  result: CliResult,
  mode: OutputMode,
  compatibilityMode: CompatibilityMode | null = null,
  options: { compact?: boolean } = {},
): string {
  const effectiveCompatibilityMode: CompatibilityMode | null =
    compatibilityMode === "legacy-sync-command-ids" && result.command.startsWith("sync.")
      ? compatibilityMode
      : null;

  const renderOptions: RenderOptions = {
    compatibilityMode: effectiveCompatibilityMode,
    compact: options.compact ?? false,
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
    || !isStringArray(candidate.backupFiles)
    || !isStringArray(candidate.trackedStorageFiles)
    || typeof candidate.autoMigratedLegacyState !== "boolean"
    || (candidate.importedFromLegacyDatabase !== null && typeof candidate.importedFromLegacyDatabase !== "string")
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
    backupFiles: candidate.backupFiles,
    trackedStorageFiles: candidate.trackedStorageFiles,
    autoMigratedLegacyState: candidate.autoMigratedLegacyState,
    importedFromLegacyDatabase: candidate.importedFromLegacyDatabase,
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
        backupFiles: resolutionDiagnostics.backupFiles,
        trackedStorageFiles: resolutionDiagnostics.trackedStorageFiles,
        autoMigratedLegacyState: resolutionDiagnostics.autoMigratedLegacyState,
        importedFromLegacyDatabase: resolutionDiagnostics.importedFromLegacyDatabase,
        operatorAction: resolutionDiagnostics.operatorAction,
        warnings: diagnostics.warnings,
        errors: diagnostics.errors,
      },
    },
  };
}

export async function executeShell(parsed: ParsedInvocation, cwd: string = process.cwd()): Promise<CliResult> {
  if (parsed.compatibilityModeMissingValue) {
    return failResult({
      command: "shell",
      human: "--compat requires an explicit mode value.",
      data: {
        option: "--compat",
        allowedModes: ["legacy-sync-command-ids"],
      },
      error: {
        code: "invalid_args",
        message: "Missing compatibility mode value for --compat.",
      },
    });
  }

  if (parsed.compatibilityModeRaw !== null && parsed.compatibilityMode === null) {
    return failResult({
      command: "shell",
      human: `Unsupported compatibility mode '${parsed.compatibilityModeRaw}'.`,
      data: {
        providedMode: parsed.compatibilityModeRaw,
        allowedModes: ["legacy-sync-command-ids"],
      },
      error: {
        code: "invalid_args",
        message: `Unsupported compatibility mode '${parsed.compatibilityModeRaw}'.`,
      },
    });
  }

  if (parsed.compatibilityMode !== null && parsed.mode === "human") {
    return failResult({
      command: "shell",
      human: "Compatibility mode is machine-only; use --json or --toon.",
      data: {
        mode: parsed.mode,
        compatibilityMode: parsed.compatibilityMode,
      },
      error: {
        code: "invalid_args",
        message: "Compatibility mode requires machine output mode.",
      },
    });
  }

  if (parsed.compatibilityMode === "legacy-sync-command-ids" && parsed.command !== "sync") {
    return failResult({
      command: "shell",
      human: "--compat legacy-sync-command-ids only supports sync commands.",
      data: {
        compatibilityMode: parsed.compatibilityMode,
        command: parsed.command,
      },
      error: {
        code: "invalid_args",
        message: "Compatibility mode can only be used with the sync command.",
      },
    });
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
    case "suggest":
      result = await runSuggest(context);
      break;
    case "update":
      // Route `trekoon update` to `trekoon skills update` internally.
      result = await runSkills({ ...context, args: ["update", ...context.args] });
      break;
    case "serve":
      // Experimental: run the daemon in the foreground. Loaded lazily so the
      // default cold path stays free of node:net imports.
      result = await runServe(context);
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

async function runServe(context: CliContext): Promise<CliResult> {
  // Lazy import keeps node:net out of the normal one-shot dispatch path.
  const { runDaemonForeground, resolveDaemonSocketPath } = await import("./daemon");
  const socketPath: string = resolveDaemonSocketPath(context.cwd);

  try {
    await runDaemonForeground({ cwd: context.cwd, silent: context.mode !== "human" });
    return okResult({
      command: "serve",
      human: `Daemon stopped (socket: ${socketPath})`,
      data: {
        socketPath,
        status: "stopped",
        experimental: true,
      },
    });
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    return failResult({
      command: "serve",
      human: `Daemon failed to start: ${message}`,
      data: { socketPath },
      error: {
        code: "daemon_start_failed",
        message,
      },
    });
  }
}
