import { findUnknownOption, hasDuplicateOption, parseArgs, readMissingOptionValue, readOption } from "./arg-parser";
import { optionLabel, safeErrorMessage, sqliteBusyFailure } from "./error-utils";

import { DomainError } from "../domain/types";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { createMigrationBackup, DEFAULT_BACKUP_RETENTION } from "../storage/backup";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";
import { describeMigrations, rollbackDatabase } from "../storage/migrations";

export const MIGRATE_USAGE = [
  "Usage:",
  "  trekoon migrate status",
  "  trekoon migrate backup [--retain <n>]",
  "  trekoon migrate rollback [--to-version <n>]",
].join("\n");

const STATUS_OPTIONS: readonly string[] = [];
const ROLLBACK_OPTIONS: readonly string[] = ["to-version"];
const BACKUP_OPTIONS: readonly string[] = ["retain"];

function usage(message: string): CliResult {
  return failResult({
    command: "migrate",
    human: `${message}\n${MIGRATE_USAGE}`,
    data: { message },
    error: {
      code: "invalid_args",
      message,
    },
  });
}

function unknownOptionResult(command: string, option: string): CliResult {
  const label = optionLabel(option);
  const message = `Unknown option ${label}.`;
  return failResult({
    command,
    human: message,
    data: { option: label },
    error: {
      code: "unknown_option",
      message,
    },
  });
}

function parseVersion(rawValue: string | undefined): number | null {
  if (rawValue === undefined) {
    return null;
  }

  if (!/^\d+$/.test(rawValue)) {
    return Number.NaN;
  }

  return Number.parseInt(rawValue, 10);
}

export async function runMigrate(context: CliContext): Promise<CliResult> {
  const parsed = parseArgs(context.args);
  const subcommand: string | undefined = parsed.positional[0];

  if (!subcommand) {
    return usage("Missing migrate subcommand.");
  }

  if (subcommand === "rollback" || subcommand === "backup") {
    const unknown = findUnknownOption(parsed, subcommand === "rollback" ? ROLLBACK_OPTIONS : BACKUP_OPTIONS);
    if (unknown !== undefined) return unknownOptionResult(`migrate.${subcommand}`, unknown);
    if (hasDuplicateOption(parsed)) return usage("Supply each migration option once.");
    if (parsed.positional.length > 1) return usage(`Unexpected arguments for migrate ${subcommand}.`);
  }

  for (const optionName of ["to-version", "retain"] as const) {
    const missingOption = readMissingOptionValue(parsed.missingOptionValues, optionName);
    if (missingOption !== undefined) {
      return failResult({
        command: "migrate",
        human: `Option --${missingOption} requires a value.`,
        data: {
          option: missingOption,
        },
        error: {
          code: "invalid_input",
          message: `Option --${missingOption} requires a value.`,
        },
      });
    }
  }

  // The backup subcommand never opens the live DB through the standard
  // openTrekoonDatabase pathway: backups must work even when the DB is
  // in a partially-migrated or otherwise diagnostic-blocked state.
  if (subcommand === "backup") {
    const retainRaw: string | undefined = readOption(parsed.options, "retain");
    let retain: number = DEFAULT_BACKUP_RETENTION;
    if (retainRaw !== undefined) {
      if (!/^\d+$/.test(retainRaw)) {
        return failResult({
          command: "migrate.backup",
          human: "--retain must be a positive integer.",
          data: { option: "retain" },
          error: {
            code: "invalid_input",
            message: "--retain must be a positive integer.",
          },
        });
      }

      const parsedRetain: number = Number.parseInt(retainRaw, 10);
      if (parsedRetain < 1) {
        return failResult({
          command: "migrate.backup",
          human: "--retain must be at least 1 (the new backup itself).",
          data: { option: "retain" },
          error: {
            code: "invalid_input",
            message: "--retain must be at least 1 (the new backup itself).",
          },
        });
      }

      retain = parsedRetain;
    }

    try {
      const result = createMigrationBackup({ cwd: context.cwd, retain });
      return okResult({
        command: "migrate.backup",
        human: [
          `Backed up Trekoon database to ${result.backupPath}`,
          `Bytes: ${result.bytes}`,
          `Schema version at backup: ${result.migrationVersion} of ${result.latestVersion}`,
          `Retained backups: ${result.retainedCount} (pruned ${result.prunedPaths.length})`,
        ].join("\n"),
        data: {
          backupPath: result.backupPath,
          bytes: result.bytes,
          migrationVersion: result.migrationVersion,
          latestVersion: result.latestVersion,
          timestamp: result.timestamp,
          retain,
          retainedCount: result.retainedCount,
          prunedPaths: result.prunedPaths,
        },
      });
    } catch (error: unknown) {
      if (error instanceof DomainError) {
        return failResult({
          command: "migrate.backup",
          human: error.message,
          data: { code: error.code, ...(error.details ?? {}) },
          error: { code: error.code, message: error.message },
        });
      }

      const busyFailure = sqliteBusyFailure("migrate.backup", error);
      if (busyFailure !== null) {
        return busyFailure;
      }

      const message = safeErrorMessage(error, "Unknown backup failure.");
      return failResult({
        command: "migrate.backup",
        human: message,
        data: { reason: "backup_failed" },
        error: { code: "backup_failed", message },
      });
    }
  }

  const parsedVersion = subcommand === "rollback" ? parseVersion(readOption(parsed.options, "to-version")) : null;

  if (Number.isNaN(parsedVersion)) {
    return failResult({
      command: "migrate.rollback",
      human: "--to-version must be a non-negative integer.",
      data: {
        option: "to-version",
      },
      error: {
        code: "invalid_input",
        message: "--to-version must be a non-negative integer.",
      },
    });
  }

  let storage: TrekoonDatabase | undefined;

  try {
    storage = openTrekoonDatabase(context.cwd, { autoMigrate: false });
    if (subcommand === "status") {
      const unknown = findUnknownOption(parsed, STATUS_OPTIONS);
      if (unknown !== undefined) {
        return unknownOptionResult("migrate.status", unknown);
      }

      const status = describeMigrations(storage.db);

      return okResult({
        command: "migrate.status",
        human: [
          `Current version: ${status.currentVersion}`,
          `Latest version: ${status.latestVersion}`,
          `Pending migrations: ${status.pending.length}`,
        ].join("\n"),
        data: status,
      });
    }

    if (subcommand === "rollback") {
      const status = describeMigrations(storage.db);
      const targetVersion: number = parsedVersion ?? Math.max(0, status.currentVersion - 1);
      try {
        const summary = rollbackDatabase(storage.db, targetVersion);

        return okResult({
          command: "migrate.rollback",
          human: [
            `Rolled back ${summary.rolledBack} migration(s).`,
            `From version ${summary.fromVersion} to ${summary.toVersion}.`,
          ].join("\n"),
          data: summary,
        });
      } catch (error: unknown) {
        if (error instanceof DomainError) {
          return failResult({
            command: "migrate.rollback",
            human: error.message,
            data: { code: error.code, ...(error.details ?? {}) },
            error: { code: error.code, message: error.message },
          });
        }
        throw error;
      }
    }

    return usage(`Unknown migrate subcommand '${subcommand}'.`);
  } catch (error: unknown) {
    const busyFailure = sqliteBusyFailure("migrate", error);
    if (busyFailure !== null) {
      return busyFailure;
    }

    const message = safeErrorMessage(error, "Unknown migration failure.");

    return failResult({
      command: "migrate",
      human: message,
      data: {
        reason: "migrate_failed",
      },
      error: {
        code: "migrate_failed",
        message,
      },
    });
  } finally {
    storage?.close();
  }
}
