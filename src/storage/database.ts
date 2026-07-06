import { existsSync, mkdirSync } from "node:fs";

import { Database } from "bun:sqlite";

import { DomainError } from "../domain/types";
import { migrateDatabase } from "./migrations";
import { resolveLegacyWorktreeDatabaseFile, resolveStoragePaths, type StoragePaths } from "./path";
import { inspectWorktreeDatabaseState, type WorktreeRecoveryDiagnostics } from "./worktree-recovery";

/**
 * Convert an inspection DomainError (tracked_ignored_mismatch or
 * ambiguous_legacy_state) into diagnostics so read-only callers can report
 * `recoveryRequired` instead of crashing.
 */
function recoveryDiagnosticsFromError(error: DomainError): WorktreeRecoveryDiagnostics {
  const details: Record<string, unknown> = error.details ?? {};
  return {
    status: (details.status as WorktreeRecoveryDiagnostics["status"] | undefined) ?? "no_legacy_state",
    legacyDatabaseFiles: Array.isArray(details.legacyDatabaseFiles)
      ? (details.legacyDatabaseFiles as string[])
      : [],
    trackedStorageFiles: Array.isArray(details.trackedStorageFiles)
      ? (details.trackedStorageFiles as string[])
      : [],
    operatorAction: typeof details.operatorAction === "string" ? details.operatorAction : error.message,
  };
}

export interface StorageResolutionDiagnostics {
  readonly invocationCwd: string;
  readonly storageMode: StoragePaths["storageMode"];
  readonly repoCommonDir: string | null;
  readonly worktreeRoot: string;
  readonly sharedStorageRoot: string;
  readonly databaseFile: string;
  readonly legacyStateDetected: boolean;
  readonly recoveryRequired: boolean;
  readonly recoveryStatus: WorktreeRecoveryDiagnostics["status"];
  readonly legacyDatabaseFiles: readonly string[];
  readonly trackedStorageFiles: readonly string[];
  readonly operatorAction: string;
}

export interface TrekoonDatabase {
  readonly db: Database;
  readonly paths: StoragePaths;
  readonly diagnostics: StorageResolutionDiagnostics;
  close(): void;
}

export interface OpenTrekoonDatabaseOptions {
  readonly autoMigrate?: boolean;
}

function buildStorageResolutionDiagnostics(
  paths: StoragePaths,
  recovery: WorktreeRecoveryDiagnostics,
): StorageResolutionDiagnostics {
  const legacyStateDetected: boolean = recovery.legacyDatabaseFiles.length > 0;
  const recoveryRequired: boolean = recovery.status !== "no_legacy_state";

  return {
    invocationCwd: paths.invocationCwd,
    storageMode: paths.storageMode,
    repoCommonDir: paths.repoCommonDir,
    worktreeRoot: paths.worktreeRoot,
    sharedStorageRoot: paths.sharedStorageRoot,
    databaseFile: paths.databaseFile,
    legacyStateDetected,
    recoveryRequired,
    recoveryStatus: recovery.status,
    legacyDatabaseFiles: recovery.legacyDatabaseFiles,
    trackedStorageFiles: recovery.trackedStorageFiles,
    operatorAction: recovery.operatorAction,
  };
}

export function resolveStorageResolutionDiagnostics(
  workingDirectory: string = process.cwd(),
): StorageResolutionDiagnostics {
  const paths: StoragePaths = resolveStoragePaths(workingDirectory);

  try {
    return buildStorageResolutionDiagnostics(paths, inspectWorktreeDatabaseState(paths));
  } catch (error) {
    if (!(error instanceof DomainError)) {
      throw error;
    }

    return buildStorageResolutionDiagnostics(paths, recoveryDiagnosticsFromError(error));
  }
}

/** Default connection-level busy_timeout applied at open time. */
const DEFAULT_BUSY_TIMEOUT_MS = 15000;

/**
 * Maximum time (ms) to wait when acquiring the write lock via BEGIN IMMEDIATE.
 * Kept below the default bun test timeout so that lock-contention surfaces as
 * a SQLITE_BUSY error rather than a test-level timeout.
 */
const WRITE_LOCK_BUSY_TIMEOUT_MS = 3000;

/**
 * Execute a write transaction using BEGIN IMMEDIATE to acquire a reserved lock
 * up-front, avoiding SQLITE_BUSY errors that occur when a deferred transaction
 * is promoted to a write lock after readers have already started.
 *
 * A shorter busy_timeout is applied while acquiring the lock so callers receive
 * a prompt SQLITE_BUSY error instead of blocking for the full connection-level
 * timeout.  The connection-level timeout is restored before returning.
 */
export function writeTransaction<T>(db: Database, fn: (db: Database) => T): T {
  db.exec(`PRAGMA busy_timeout = ${WRITE_LOCK_BUSY_TIMEOUT_MS};`);
  try {
    db.exec("BEGIN IMMEDIATE;");
  } catch (error) {
    db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);
    throw error;
  }
  db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);
  try {
    const result: T = fn(db);
    db.exec("COMMIT;");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      /* best-effort rollback — propagate the original error */
    }
    throw error;
  }
}

/** Sentinel recovery result for the common case: no legacy worktree DB present. */
const NO_LEGACY_RECOVERY: WorktreeRecoveryDiagnostics = {
  status: "no_legacy_state",
  legacyDatabaseFiles: [],
  trackedStorageFiles: [],
  operatorAction: "No legacy worktree-local database detected.",
};

export function openTrekoonDatabase(
  workingDirectory: string = process.cwd(),
  options: OpenTrekoonDatabaseOptions = {},
): TrekoonDatabase {
  const paths: StoragePaths = resolveStoragePaths(workingDirectory);

  // Fast path: if no legacy .trekoon/trekoon.db exists in the current worktree,
  // skip the git-heavy inspectWorktreeDatabaseState entirely. When a legacy
  // layout IS present, inspection throws (ambiguous_legacy_state or
  // tracked_ignored_mismatch) so the open fails fast with operator guidance
  // instead of auto-importing legacy state.
  const legacyDbFile: string = resolveLegacyWorktreeDatabaseFile(paths.worktreeRoot);
  const recovery: WorktreeRecoveryDiagnostics =
    legacyDbFile !== paths.databaseFile && !existsSync(legacyDbFile)
      ? NO_LEGACY_RECOVERY
      : inspectWorktreeDatabaseState(paths);

  const diagnostics: StorageResolutionDiagnostics = buildStorageResolutionDiagnostics(paths, recovery);

  mkdirSync(paths.storageDir, { recursive: true });

  const db: Database = new Database(paths.databaseFile, { create: true });

  db.exec(`PRAGMA busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS};`);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  // Open-time read+write throughput tuning. WAL is required (set above);
  // the rest are layered on top.
  //
  // synchronous: WAL+NORMAL is the documented standard pairing
  // (https://www.sqlite.org/wal.html#performance_considerations) — durability
  // semantics: on a hard kernel/OS crash the last unfsynced transactions can
  // be lost, but the DB file itself never corrupts. Operators who want the
  // pre-tuning behaviour (synchronous=FULL) can set
  // TREKOON_SQLITE_DURABILITY=full at open time.
  const durabilityMode: string = (process.env.TREKOON_SQLITE_DURABILITY ?? "").toLowerCase();
  if (durabilityMode === "full") {
    db.exec("PRAGMA synchronous = FULL;");
  } else {
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  // temp_store=MEMORY keeps temp B-tree sorts and intermediate result sets
  // out of the temp file on disk — most relevant for the ORDER BY paths
  // that pre-0013 schemas relied on temp-b-tree sorts for.
  db.exec("PRAGMA temp_store = MEMORY;");

  // mmap_size: opportunistic memory-mapped reads for the first 256 MiB of
  // the DB file. Reduces read syscall overhead for hot pages. bun:sqlite
  // forwards the PRAGMA to libsqlite3; the connection will silently keep
  // the previous value if the platform does not support mmap.
  db.exec("PRAGMA mmap_size = 268435456;");

  // cache_size negative value -> KiB, positive value -> pages.
  // Default: 64 MiB. Override with TREKOON_SQLITE_CACHE_MIB (integer MiB).
  // Negative values are rejected. Applies per connection.
  const cacheMibRaw: string = (process.env.TREKOON_SQLITE_CACHE_MIB ?? "").trim();
  const cacheMib: number = cacheMibRaw.length > 0 ? Number(cacheMibRaw) : 64;
  if (!Number.isInteger(cacheMib) || cacheMib < 0) {
    throw new DomainError({
      code: "invalid_input",
      message:
        `TREKOON_SQLITE_CACHE_MIB must be a non-negative integer (got ${JSON.stringify(cacheMibRaw)}).`,
      details: { envVar: "TREKOON_SQLITE_CACHE_MIB", provided: cacheMibRaw },
    });
  }
  db.exec(`PRAGMA cache_size = ${-(cacheMib * 1024)};`);

  // Trigger a checkpoint roughly every 1000 frames so the WAL file does
  // not grow unbounded under sustained writes. Default is 1000 already,
  // but we pin it explicitly so the value cannot drift if libsqlite3
  // changes its default in a future bump.
  db.exec("PRAGMA wal_autocheckpoint = 1000;");

  if (options.autoMigrate ?? true) {
    migrateDatabase(db);
  }

  return {
    db,
    paths,
    diagnostics,
    close(): void {
      // Best-effort checkpoint. WAL checkpointing is maintenance, not
      // durability — skipping it cannot corrupt the DB.
      // Suppressing errors here lets read-only contexts
      // (read-only filesystem, immutable DB file, sandboxed agents) close
      // cleanly instead of throwing SQLITE_READONLY on the very last
      // syscall before db.close().
      try {
        db.exec("PRAGMA wal_checkpoint(PASSIVE);");
      } catch {
        /* best effort — checkpoint is maintenance, not durability */
      }
      try {
        db.close(false);
      } catch {
        /* best effort — handle may already be closing */
      }
    },
  };
}
