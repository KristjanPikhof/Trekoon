import { parseArgs } from "./arg-parser";
import { unexpectedFailureResult } from "./error-utils";

import { TrackerDomain } from "../domain/tracker-domain";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";

function failFromError(error: unknown): CliResult {
  return unexpectedFailureResult(error, {
    command: "dep",
    human: "Unexpected dep command failure",
  });
}

export async function runDep(context: CliContext): Promise<CliResult> {
  let database: TrekoonDatabase | undefined;

  try {
    database = openTrekoonDatabase(context.cwd);
    const parsed = parseArgs(context.args);
    const subcommand: string | undefined = parsed.positional[0];
    const sourceId: string = parsed.positional[1] ?? "";
    const domain = new TrackerDomain(database.db);

    switch (subcommand) {
      case "list": {
        const dependencies = domain.listDependencies(sourceId);

        return okResult({
          command: "dep.list",
          human:
            dependencies.length === 0
              ? `No dependencies for ${sourceId}`
              : dependencies.map((item) => `${item.sourceId} -> ${item.dependsOnId}`).join("\n"),
          data: {
            sourceId,
            dependencies,
          },
        });
      }
      case "reverse": {
        const targetKind = domain.resolveNodeKind(sourceId);
        const blockedNodes = domain.listReverseDependencies(sourceId);

        return okResult({
          command: "dep.reverse",
          human:
            blockedNodes.length === 0
              ? `No downstream blockers for ${sourceId}`
              : blockedNodes
                  .map((item) => `${item.id} (${item.kind}, distance=${item.distance})`)
                  .join("\n"),
          data: {
            targetId: sourceId,
            targetKind,
            blockedNodes,
          },
        });
      }
      default:
        return failResult({
          command: "dep",
          human: "Usage: trekoon dep <list|reverse> <id>",
          data: {
            args: context.args,
          },
          error: {
            code: "invalid_subcommand",
            message: "Invalid dep subcommand",
          },
        });
    }
  } catch (error: unknown) {
    return failFromError(error);
  } finally {
    database?.close();
  }
}
