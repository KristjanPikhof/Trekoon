import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

import { DomainError } from "../domain/types";
import { resolveLegacyWorktreeDatabaseFile, type StoragePaths } from "./path";

function formatShellPath(filePath: string): string {
  return `'${filePath.replaceAll("'", `'\\''`)}'`;
}

function formatSqliteDotCommandPath(filePath: string): string {
  return `"${filePath.replaceAll('"', '""')}"`;
}

export type WorktreeRecoveryStatus =
  | "no_legacy_state"
  | "legacy_state_detected"
  | "tracked_ignored_mismatch";

export interface WorktreeRecoveryDiagnostics {
  readonly status: WorktreeRecoveryStatus;
  readonly legacyDatabaseFiles: readonly string[];
  readonly trackedStorageFiles: readonly string[];
  readonly operatorAction: string;
}

function readGitLines(workingDirectory: string, args: readonly string[]): string[] {
  const result = spawnSync("git", args, {
    cwd: workingDirectory,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

  if (result.status !== 0) {
    return [];
  }

  const stdout: string = typeof result.stdout === "string" ? result.stdout : "";

  return stdout
    .split(/\r?\n/u)
    .map((line: string) => line.trim())
    .filter((line: string) => line.length > 0);
}

function listWorktreeRoots(paths: StoragePaths): string[] {
  if (paths.repoCommonDir === null) {
    return [paths.worktreeRoot];
  }

  const lines = readGitLines(paths.worktreeRoot, ["worktree", "list", "--porcelain"]);
  const worktreeRoots = new Set<string>();

  for (const line of lines) {
    if (!line.startsWith("worktree ")) {
      continue;
    }

    const rawPath: string = line.slice("worktree ".length).trim();
    if (!rawPath) {
      continue;
    }

    try {
      worktreeRoots.add(realpathSync(rawPath));
    } catch {
      worktreeRoots.add(resolve(rawPath));
    }
  }

  if (worktreeRoots.size === 0) {
    worktreeRoots.add(paths.worktreeRoot);
  }

  return [...worktreeRoots];
}

function listTrackedStorageFiles(paths: StoragePaths, worktreeRoots: readonly string[]): string[] {
  if (paths.repoCommonDir === null) {
    return [];
  }

  const trackedFiles = new Set<string>();

  for (const worktreeRoot of worktreeRoots) {
    for (const entry of readGitLines(worktreeRoot, ["ls-files", "--cached", "--", ".trekoon"])) {
      trackedFiles.add(resolve(worktreeRoot, entry));
    }
  }

  return [...trackedFiles].sort();
}

function listLegacyDatabaseFiles(paths: StoragePaths, worktreeRoots: readonly string[]): string[] {
  const files = new Set<string>();

  for (const worktreeRoot of worktreeRoots) {
    const legacyDatabaseFile: string = resolveLegacyWorktreeDatabaseFile(worktreeRoot);
    if (legacyDatabaseFile === paths.databaseFile || !existsSync(legacyDatabaseFile)) {
      continue;
    }

    files.add(legacyDatabaseFile);
  }

  return [...files].sort();
}

function resolveTrackedFileWorktreeRoot(
  paths: StoragePaths,
  worktreeRoots: readonly string[],
  trackedFilePath: string,
): string {
  const sortedRoots: string[] = [...worktreeRoots].sort(
    (left: string, right: string) => right.length - left.length,
  );

  for (const worktreeRoot of sortedRoots) {
    if (trackedFilePath === worktreeRoot || trackedFilePath.startsWith(`${worktreeRoot}${sep}`)) {
      return worktreeRoot;
    }
  }

  return paths.worktreeRoot;
}

function formatTrackedMismatchAction(
  paths: StoragePaths,
  worktreeRoots: readonly string[],
  trackedStorageFiles: readonly string[],
): string {
  const commandsByWorktree = new Map<string, string[]>();

  for (const trackedFilePath of trackedStorageFiles) {
    const worktreeRoot: string = resolveTrackedFileWorktreeRoot(paths, worktreeRoots, trackedFilePath);
    const relativeTrackedPath: string = relative(worktreeRoot, trackedFilePath);
    const trackedPathsForWorktree: string[] = commandsByWorktree.get(worktreeRoot) ?? [];
    trackedPathsForWorktree.push(relativeTrackedPath);
    commandsByWorktree.set(worktreeRoot, trackedPathsForWorktree);
  }

  const suggestedCommands: string = [...commandsByWorktree.entries()]
    .map(([worktreeRoot, trackedPaths]: [string, string[]]) => (
      `git -C ${formatShellPath(worktreeRoot)} rm --cached -- ${trackedPaths
        .map((trackedPath: string) => formatShellPath(trackedPath))
        .join(" ")}`
    ))
    .join(" ; ");

  return [
    "Remove tracked .trekoon files from every worktree index before continuing.",
    `Tracked path(s): ${trackedStorageFiles.map(formatShellPath).join(", ")}`,
    `Suggested action: ${suggestedCommands}`,
    "Commit the index cleanup, keep .trekoon ignored, then rerun trekoon init.",
  ].join(" ");
}

function formatLegacyStateAction(paths: StoragePaths, legacyFiles: readonly string[]): string {
  const sharedDatabaseFile: string = paths.databaseFile;
  const sharedDatabaseDirectory: string = dirname(sharedDatabaseFile);
  const firstLegacyFile: string = legacyFiles[0] ?? resolveLegacyWorktreeDatabaseFile(paths.worktreeRoot);

  return [
    `Trekoon no longer imports legacy worktree-local databases automatically; shared storage lives at ${sharedDatabaseFile}.`,
    `If the shared database already holds your current data, remove the stale legacy database file(s): ${legacyFiles.map(formatShellPath).join(", ")}.`,
    `Otherwise choose one legacy source and create a WAL-safe snapshot: mkdir -p ${formatShellPath(sharedDatabaseDirectory)} && sqlite3 ${formatShellPath(firstLegacyFile)} '.backup ${formatSqliteDotCommandPath(sharedDatabaseFile)}', then remove the legacy database file(s).`,
    "Rerun trekoon init afterwards.",
  ].join(" ");
}

type CachedInspection =
  | { readonly kind: "ok"; readonly diagnostics: WorktreeRecoveryDiagnostics }
  | { readonly kind: "error"; readonly error: DomainError };

/**
 * Process-wide inspection cache keyed by `sharedStorageRoot`.
 *
 * Inspection spawns git subprocesses (`worktree list` plus one `ls-files` per
 * worktree root), so both `openTrekoonDatabase` and
 * `resolveStorageResolutionDiagnostics` share one result per repo per process
 * instead of paying for it twice per CLI invocation. Keeping a single source
 * of truth also guarantees `data.diagnostics` and `meta.storageRootDiagnostics`
 * can never disagree about `recoveryRequired`.
 */
const inspectionCache: Map<string, CachedInspection> = new Map();

/** Test hook: reset the process-wide inspection cache. */
export function clearWorktreeInspectionCache(): void {
  inspectionCache.clear();
}

/**
 * Cached wrapper around {@link inspectWorktreeDatabaseState}.
 *
 * A legacy database in the *current* worktree (or a primary-worktree open,
 * where the legacy path and the shared database path coincide) always runs a
 * fresh inspection: that check is a single `existsSync` and legacy state can
 * legitimately appear mid-process. Only the clean-local case — where the
 * expensive part is enumerating *sibling* worktrees — is cached. Thrown
 * inspection errors are cached and rethrown so repeated opens fail
 * consistently with identical operator guidance.
 */
export function inspectWorktreeDatabaseStateCached(paths: StoragePaths): WorktreeRecoveryDiagnostics {
  const localLegacyDbFile: string = resolveLegacyWorktreeDatabaseFile(paths.worktreeRoot);
  const localLegacyPresent: boolean =
    localLegacyDbFile === paths.databaseFile || existsSync(localLegacyDbFile);

  if (localLegacyPresent) {
    return inspectWorktreeDatabaseState(paths);
  }

  const cached: CachedInspection | undefined = inspectionCache.get(paths.sharedStorageRoot);
  if (cached !== undefined) {
    if (cached.kind === "error") {
      throw cached.error;
    }
    return cached.diagnostics;
  }

  try {
    const diagnostics: WorktreeRecoveryDiagnostics = inspectWorktreeDatabaseState(paths);
    inspectionCache.set(paths.sharedStorageRoot, { kind: "ok", diagnostics });
    return diagnostics;
  } catch (error) {
    if (error instanceof DomainError) {
      inspectionCache.set(paths.sharedStorageRoot, { kind: "error", error });
    }
    throw error;
  }
}

/**
 * Detection-only inspection of legacy worktree-local Trekoon state.
 *
 * Throws `tracked_ignored_mismatch` when `.trekoon` files are tracked by git,
 * and `ambiguous_legacy_state` when a legacy worktree-local database exists.
 * The pre-`.trekoon` auto-migration layer was removed: operators migrate
 * legacy databases manually following the guidance in `operatorAction`.
 */
export function inspectWorktreeDatabaseState(paths: StoragePaths): WorktreeRecoveryDiagnostics {
  const worktreeRoots: readonly string[] = listWorktreeRoots(paths);
  const trackedStorageFiles: string[] = listTrackedStorageFiles(paths, worktreeRoots);
  const legacyDatabaseFiles: string[] = listLegacyDatabaseFiles(paths, worktreeRoots);

  if (trackedStorageFiles.length > 0) {
    throw new DomainError({
      code: "tracked_ignored_mismatch",
      message: "Tracked .trekoon files conflict with ignored shared storage.",
      details: {
        status: "tracked_ignored_mismatch",
        legacyDatabaseFiles,
        trackedStorageFiles,
        operatorAction: formatTrackedMismatchAction(paths, worktreeRoots, trackedStorageFiles),
      },
    });
  }

  if (legacyDatabaseFiles.length > 0) {
    throw new DomainError({
      code: "ambiguous_legacy_state",
      message: "Legacy worktree-local Trekoon database detected; automatic import is no longer supported.",
      details: {
        status: "legacy_state_detected",
        legacyDatabaseFiles,
        trackedStorageFiles,
        operatorAction: formatLegacyStateAction(paths, legacyDatabaseFiles),
      },
    });
  }

  return {
    status: "no_legacy_state",
    legacyDatabaseFiles,
    trackedStorageFiles,
    operatorAction: "No legacy worktree-local database detected.",
  };
}
