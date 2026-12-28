import { existsSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { Database } from "bun:sqlite";

import { DomainError } from "../domain/types";
import { writeTransaction } from "./database";
import { LATEST_MIGRATION_VERSION, readCurrentMigrationVersionReadOnly } from "./migrations";
import { resolveStoragePaths } from "./path";

export interface MigrateBackupResult {
  readonly backupPath: string;
  readonly bytes: number;
  readonly migrationVersion: number;
  readonly latestVersion: number;
  readonly timestamp: string;
  readonly retainedCount: number;
  readonly prunedPaths: readonly string[];
}

/** Default retention count when --retain is not provided. */
export const DEFAULT_BACKUP_RETENTION = 10;

/** Filename prefix shared by every backup snapshot. */
const BACKUP_FILENAME_PREFIX = "trekoon.db.backup-";

function isoTimestampForFilename(now: Date): string {
  // ISO 8601 with colons and dots replaced for filesystem-safe use across
  // macOS/Linux/Windows. Resolution is millisecond-precise so two backups in
  // the same second still produce distinct filenames.
  // Example input: 2026-05-02T13:45:30.123Z -> 2026-05-02T13-45-30-123Z
  return now.toISOString().replace(/[:.]/gu, "-");
}

function quoteForVacuumInto(filePath: string): string {
  // SQLite path literal: wrap in single quotes and escape embedded single quotes by doubling.
  return `'${filePath.replace(/'/gu, "''")}'`;
}

interface CreateMigrationBackupOptions {
  readonly cwd: string;
  readonly now?: Date;
  /**
   * Maximum number of timestamped backup siblings to retain (including the
   * one being created). Older snapshots are pruned. Defaults to
   * {@link DEFAULT_BACKUP_RETENTION}. Pass `Infinity` or any non-positive
   * number to disable pruning.
   */
  readonly retain?: number;
}

function listExistingBackups(storageDir: string): string[] {
  return readdirSync(storageDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.startsWith(BACKUP_FILENAME_PREFIX)
      && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/u.test(entry.name.slice(BACKUP_FILENAME_PREFIX.length)))
    .map(entry => resolve(storageDir, entry.name));
}

function pruneOlderBackups(backupPath: string, keepCount: number): string[] {
  if (!Number.isFinite(keepCount) || keepCount <= 0) return [];

  // Reserve one slot for the new snapshot even if the clock moved backwards.
  const others = listExistingBackups(dirname(backupPath)).filter(path => path !== backupPath);
  const pruned: string[] = [];
  for (const path of others.sort().reverse().slice(keepCount - 1)) {
    try {
      unlinkSync(path);
      pruned.push(path);
    } catch (error) {
      // A file removed externally no longer counts toward retention.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return pruned;
}

export function createMigrationBackup(options: CreateMigrationBackupOptions): MigrateBackupResult {
  const cwd: string = options.cwd;
  const retainRaw: number = options.retain ?? DEFAULT_BACKUP_RETENTION;
  const retainCount: number =
    Number.isFinite(retainRaw) && retainRaw > 0 ? Math.floor(retainRaw) : Number.POSITIVE_INFINITY;
  const storagePaths = resolveStoragePaths(cwd);
  const databaseFile: string = storagePaths.databaseFile;

  if (!existsSync(databaseFile)) {
    throw new DomainError({
      code: "backup_database_missing",
      message: `Cannot back up Trekoon database: ${databaseFile} does not exist. Run 'trekoon init' first.`,
      details: { databaseFile },
    });
  }

  // Serialize creation and pruning across worktrees without locking the live DB.
  // Keep the lock file in place. SQLite releases the lock even on process exit.
  const lock = new Database(resolve(storagePaths.storageDir, "backup.lock"), { create: true });
  try {
    return writeTransaction(lock, () => snapshotAndPrune(databaseFile, options.now ?? new Date(), retainCount));
  } finally {
    lock.close(false);
  }
}

function snapshotAndPrune(databaseFile: string, now: Date, retainCount: number): MigrateBackupResult {
  const timestamp: string = isoTimestampForFilename(now);
  const storageDir: string = dirname(databaseFile);
  const backupFilename = `${BACKUP_FILENAME_PREFIX}${timestamp}`;
  const backupPath: string = resolve(storageDir, backupFilename);

  if (existsSync(backupPath)) {
    throw new DomainError({
      code: "backup_already_exists",
      message:
        `Backup already exists at ${backupPath}. ` +
        `Backup filenames are millisecond-precise; two backups can only collide ` +
        `when the same explicit timestamp is reused. Wait at least one millisecond ` +
        `between backups or pass a distinct now/timestamp.`,
      details: { backupPath },
    });
  }

  // VACUUM INTO writes a fully-consistent snapshot at a single transaction
  // boundary, including any uncommitted WAL state once the read transaction
  // is taken. This is the SQLite-recommended way to atomically clone a DB.
  // Open read-only so we never mutate the live DB while snapshotting.
  const sourceDb = new Database(databaseFile, { readonly: true });
  let migrationVersion = 0;
  const latestVersion: number = LATEST_MIGRATION_VERSION;
  try {
    migrationVersion = readCurrentMigrationVersionReadOnly(sourceDb);
    sourceDb.exec(`VACUUM INTO ${quoteForVacuumInto(backupPath)};`);
  } finally {
    sourceDb.close(false);
  }

  const stats = statSync(backupPath);

  const prunedPaths: readonly string[] = pruneOlderBackups(backupPath, retainCount);
  const retainedCount: number = listExistingBackups(storageDir).length;

  return {
    backupPath,
    bytes: stats.size,
    migrationVersion,
    latestVersion,
    timestamp,
    retainedCount,
    prunedPaths,
  };
}
