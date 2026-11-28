import { parseArgs, readOption } from "./arg-parser";
import { unexpectedFailureResult } from "./error-utils";
import { DEFAULT_SOURCE_BRANCH, resolveSyncStatus } from "./sync-helpers";
import { buildTaskReadiness, type DependencyBlocker, type TaskReadinessResult } from "./task-readiness";

import { formatPilotBrief, formatPilotOverview } from "../pilot/presentation";
import { readPilotBrief } from "../pilot/workflow";
import { boardInbox } from "../domain/conversation";
import { formatBoardInbox } from "../io/board-inbox";
import { TrackerDomain } from "../domain/tracker-domain";
import { failResult, okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";
import { DomainError, VALID_TRANSITIONS, type EpicRecord, type EpicTreeDetailed, type ValidStatus } from "../domain/types";
import { openTrekoonDatabase, type TrekoonDatabase } from "../storage/database";
import type { SyncStatusSummary } from "../sync/types";

interface SessionReadiness {
  readonly readyCount: number;
  readonly blockedCount: number;
}

interface NextCandidate {
  readonly id: string;
  readonly epicId: string;
  readonly title: string;
  readonly description: string;
  readonly descriptionTruncated: boolean;
  readonly status: string;
  readonly owner: string | null;
  readonly subtasks: ReadonlyArray<{
    readonly id: string;
    readonly taskId: string;
    readonly title: string;
    readonly description: string;
    readonly descriptionTruncated: boolean;
    readonly status: string;
  }>;
}

/**
 * `session` is an orientation read; the full description of the next
 * candidate is fetched on claim via `task show`. Truncating here keeps the
 * orientation payload small even when the next task belongs to another epic.
 */
const NEXT_DESCRIPTION_PREVIEW_LIMIT = 200;

function previewDescription(description: string): { preview: string; truncated: boolean } {
  const firstLine = description.split("\n", 1)[0] ?? "";
  // Spread to code points so the cap never splits a surrogate pair.
  const codePoints = [...firstLine];
  const exceedsPreviewLimit = codePoints.length > NEXT_DESCRIPTION_PREVIEW_LIMIT;
  const capped = exceedsPreviewLimit
    ? `${codePoints.slice(0, NEXT_DESCRIPTION_PREVIEW_LIMIT).join("")}…`
    : firstLine;
  return { preview: capped, truncated: description.includes("\n") || exceedsPreviewLimit };
}

/**
 * `session --item <epic>` embeds the whole epic tree; full descriptions can
 * dwarf the rest of the payload. Cap every task/subtask description at the
 * same preview limit used for the next-candidate orientation read.
 */
function capEpicTreeDescriptions(tree: EpicTreeDetailed): unknown {
  return {
    ...tree,
    tasks: tree.tasks.map((task) => {
      const taskPreview = previewDescription(task.description);
      return {
        ...task,
        description: taskPreview.preview,
        descriptionTruncated: taskPreview.truncated,
        subtasks: task.subtasks.map((subtask) => {
          const subtaskPreview = previewDescription(subtask.description);
          return {
            ...subtask,
            description: subtaskPreview.preview,
            descriptionTruncated: subtaskPreview.truncated,
          };
        }),
      };
    }),
  };
}

function formatClaimOwner(owner: string | null): string {
  return owner ?? "<owner>";
}

const MAX_SUGGESTIONS = 3;

interface SessionSuggestion {
  readonly command: string;
  readonly reason: string;
}

function findFirstInProgressTask(readiness: TaskReadinessResult): { id: string; title: string } | null {
  for (const list of [readiness.candidates, readiness.blocked]) {
    for (const candidate of list) {
      if (!candidate.pilot && candidate.task.status === "in_progress") {
        return { id: candidate.task.id, title: candidate.task.title };
      }
    }
  }

  return null;
}

/**
 * Priority-ranked next-action suggestions (formerly the standalone `suggest`
 * command): recovery > sync conflicts > sync behind > in-progress work >
 * ready work > all-blocked review > epic close-out > empty tracker.
 */
function buildSessionSuggestions(
  recoveryRequired: boolean,
  syncSummary: SyncStatusSummary,
  readiness: TaskReadinessResult,
  epicCount: number,
  activeEpic: EpicRecord | null,
  activePilot: boolean,
): readonly SessionSuggestion[] {
  const suggestions: SessionSuggestion[] = [];

  if (recoveryRequired) {
    suggestions.push({
      command: "trekoon --toon init",
      reason: "Storage needs repair — run init to recover",
    });
  }

  if (suggestions.length < MAX_SUGGESTIONS && syncSummary.pendingConflicts > 0) {
    suggestions.push({
      command: "trekoon --toon sync conflicts list",
      reason: `${syncSummary.pendingConflicts} unresolved sync conflict${syncSummary.pendingConflicts === 1 ? "" : "s"} blocking accurate state`,
    });
  }

  if (suggestions.length < MAX_SUGGESTIONS && syncSummary.behind > 0) {
    suggestions.push({
      command: `trekoon --toon sync pull --from ${syncSummary.sourceBranch}`,
      reason: `${syncSummary.behind} event${syncSummary.behind === 1 ? "" : "s"} behind ${syncSummary.sourceBranch} branch`,
    });
  }

  const inProgressTask = findFirstInProgressTask(readiness);
  if (suggestions.length < MAX_SUGGESTIONS && inProgressTask !== null) {
    suggestions.push({
      command: `trekoon --toon task show ${inProgressTask.id} --all`,
      reason: `In-progress task: ${inProgressTask.title}`,
    });
  }

  const topReady = readiness.candidates.find(candidate => candidate.pilot || candidate.task.status !== "in_progress");
  if (suggestions.length < MAX_SUGGESTIONS && topReady) {
    suggestions.push({
      command: topReady.pilot ? `trekoon --toon pilot resume ${topReady.task.epicId}`
        : `trekoon --toon task claim ${topReady.task.id} --owner ${formatClaimOwner(topReady.task.owner)}`,
      reason: `Highest priority ready task: ${topReady.task.title}`,
    });
  }

  const pending = readiness.inFlight?.[0] ?? readiness.blocked.find(item => item.pilot);
  if (pending && pending.task.epicId !== (topReady?.pilot ? topReady.task.epicId : null) && suggestions.length < MAX_SUGGESTIONS) {
    suggestions.push({ command: `trekoon --toon pilot resume ${pending.task.epicId}`,
      reason: `${pending.task.title} is ${pending.pilot?.state}.` });
  }
  if (
    suggestions.length < MAX_SUGGESTIONS
    && !pending
    && readiness.summary.totalOpenTasks > 0
    && readiness.summary.readyCount === 0
    && inProgressTask === null
  ) {
    const blockerCount = readiness.summary.unresolvedDependencyCount;
    suggestions.push({
      command: "trekoon --toon task ready",
      reason: `All ${readiness.summary.blockedCount} open task${readiness.summary.blockedCount === 1 ? " is" : "s are"} blocked by ${blockerCount} unresolved dependenc${blockerCount === 1 ? "y" : "ies"}`,
    });
  }

  if (
    suggestions.length < MAX_SUGGESTIONS
    && activeEpic !== null
    && !activePilot
    && readiness.summary.totalOpenTasks === 0
    && activeEpic.status !== "done"
  ) {
    const epicStatus = activeEpic.status as ValidStatus;
    const validTargets = VALID_TRANSITIONS.get(epicStatus);

    if (validTargets?.has("done") === true) {
      suggestions.push({
        command: `trekoon --toon epic update ${activeEpic.id} --status done`,
        reason: `All tasks complete — mark epic "${activeEpic.title}" as done`,
      });
    } else if (validTargets?.has("in_progress") === true) {
      suggestions.push({
        command: `trekoon --toon epic update ${activeEpic.id} --status in_progress`,
        reason: `All tasks complete — advance epic "${activeEpic.title}" to in_progress first (then mark done)`,
      });
    }
  }

  if (activePilot && activeEpic && !pending && !topReady && suggestions.length < MAX_SUGGESTIONS) {
    suggestions.push({ command: `trekoon --toon pilot resume ${activeEpic.id}`, reason: `Review epic "${activeEpic.title}".` });
  }

  if (suggestions.length < MAX_SUGGESTIONS && epicCount === 0) {
    suggestions.push({
      command: "trekoon --toon quickstart",
      reason: "No epics found — create your first epic with quickstart",
    });
  }

  return suggestions.slice(0, MAX_SUGGESTIONS);
}

interface SessionResult {
  readonly diagnostics: {
    readonly storageMode: string;
    readonly recoveryRequired: boolean;
    readonly recoveryStatus: string;
  };
  readonly sync: {
    readonly ahead: number;
    readonly behind: number;
    readonly pendingConflicts: number;
    // worktreePath is intentionally omitted: it is machine-local noise for an
    // orientation read and is available via `sync status` when needed.
    readonly git: {
      readonly branchName: string | null;
      readonly headSha: string | null;
    };
  };
  readonly next: NextCandidate | null;
  readonly nextDeps: ReadonlyArray<DependencyBlocker>;
  readonly readiness: SessionReadiness;
  readonly suggestions: ReadonlyArray<SessionSuggestion>;
}

type ItemKind = "epic" | "task" | "subtask";

interface ItemEnvelope {
  readonly id: string;
  readonly kind: ItemKind;
  readonly parentEpicId: string;
  readonly entity: unknown;
  readonly readiness: SessionReadiness;
  readonly suggestedNext: string;
}

interface ItemSessionResult {
  readonly diagnostics: SessionResult["diagnostics"];
  readonly sync: SessionResult["sync"];
  readonly item: ItemEnvelope;
}


function formatSessionHuman(result: SessionResult): string {
  const lines: string[] = [];

  lines.push("=== Session ===");
  lines.push(`Storage mode: ${result.diagnostics.storageMode}`);
  lines.push(`Recovery required: ${result.diagnostics.recoveryRequired}`);
  lines.push(`Recovery status: ${result.diagnostics.recoveryStatus}`);

  lines.push("");
  lines.push("=== Sync ===");
  lines.push(`Source branch: ${DEFAULT_SOURCE_BRANCH}`);
  lines.push(`Ahead: ${result.sync.ahead}`);
  lines.push(`Behind: ${result.sync.behind}`);
  lines.push(`Pending conflicts: ${result.sync.pendingConflicts}`);
  lines.push(`Branch: ${result.sync.git.branchName ?? "(detached)"}`);

  lines.push("");
  lines.push("=== Readiness ===");
  lines.push(`Ready: ${result.readiness.readyCount}`);
  lines.push(`Blocked: ${result.readiness.blockedCount}`);

  lines.push("");
  lines.push("=== Next Task ===");
  if (result.next === null) {
    lines.push("No ready tasks.");
  } else {
    const ownerSuffix = result.next.owner !== null ? ` | owner=${result.next.owner}` : "";
    lines.push(`${result.next.id} | epic=${result.next.epicId} | ${result.next.title} | ${result.next.status}${ownerSuffix}`);
    lines.push(`Description: ${result.next.description}${result.next.descriptionTruncated ? ` (truncated; run: trekoon --toon task show ${result.next.id})` : ""}`);
    if (result.next.subtasks.length > 0) {
      lines.push("Subtasks:");
      for (const subtask of result.next.subtasks) {
        lines.push(`  ${subtask.id} | ${subtask.title} | ${subtask.status}`);
      }
    } else {
      lines.push("Subtasks: none");
    }
  }

  lines.push("");
  lines.push("=== Next Task Deps ===");
  if (result.nextDeps.length === 0) {
    lines.push("No blockers.");
  } else {
    for (const dep of result.nextDeps) {
      lines.push(`${dep.id} | kind=${dep.kind} | status=${dep.status}`);
    }
  }

  lines.push("");
  lines.push("=== Suggestions ===");
  if (result.suggestions.length === 0) {
    lines.push("No suggestions — tracker state looks good.");
  } else {
    for (const [index, suggestion] of result.suggestions.entries()) {
      lines.push(`${index + 1}. ${suggestion.command}`);
      lines.push(`   Reason: ${suggestion.reason}`);
    }
  }

  return lines.join("\n");
}

function formatItemHuman(result: ItemSessionResult): string {
  const lines: string[] = [];

  lines.push("=== Session ===");
  lines.push(`Storage mode: ${result.diagnostics.storageMode}`);
  lines.push(`Recovery required: ${result.diagnostics.recoveryRequired}`);
  lines.push(`Recovery status: ${result.diagnostics.recoveryStatus}`);

  lines.push("");
  lines.push("=== Sync ===");
  lines.push(`Source branch: ${DEFAULT_SOURCE_BRANCH}`);
  lines.push(`Ahead: ${result.sync.ahead}`);
  lines.push(`Behind: ${result.sync.behind}`);
  lines.push(`Pending conflicts: ${result.sync.pendingConflicts}`);
  lines.push(`Branch: ${result.sync.git.branchName ?? "(detached)"}`);

  lines.push("");
  lines.push("=== Item ===");
  lines.push(`${result.item.id} | kind=${result.item.kind} | epic=${result.item.parentEpicId}`);

  lines.push("");
  lines.push("=== Readiness (epic-scoped) ===");
  lines.push(`Ready: ${result.item.readiness.readyCount}`);
  lines.push(`Blocked: ${result.item.readiness.blockedCount}`);

  lines.push("");
  lines.push("=== Suggested Next ===");
  lines.push(result.item.suggestedNext);

  return lines.join("\n");
}

function resolveItem(
  domain: TrackerDomain,
  id: string,
): { kind: ItemKind; parentEpicId: string; entity: unknown; taskOwner: string | null } | null {
  const epic = domain.getEpic(id);
  if (epic !== null) {
    return {
      kind: "epic",
      parentEpicId: epic.id,
      entity: capEpicTreeDescriptions(domain.buildEpicTreeDetailed(epic.id)),
      taskOwner: null,
    };
  }

  const task = domain.getTask(id);
  if (task !== null) {
    return {
      kind: "task",
      parentEpicId: task.epicId,
      entity: domain.buildTaskTreeDetailed(task.id),
      taskOwner: task.owner,
    };
  }

  const subtask = domain.getSubtask(id);
  if (subtask !== null) {
    const parentTask = domain.getTask(subtask.taskId);
    const parentEpicId = parentTask?.epicId ?? "";
    return {
      kind: "subtask",
      parentEpicId,
      entity: subtask,
      taskOwner: null,
    };
  }

  return null;
}

function suggestNextCommand(kind: ItemKind, id: string, parentEpicId: string, taskOwner: string | null): string {
  switch (kind) {
    case "epic":
      return `trekoon --toon epic waves ${id} --summary`;
    case "task":
      return `trekoon --toon task claim ${id} --owner ${formatClaimOwner(taskOwner)}`;
    case "subtask":
      return `trekoon --toon session --epic ${parentEpicId}`;
  }
}

export async function runSession(context: CliContext): Promise<CliResult> {
  let database: TrekoonDatabase | undefined;

  try {
    const parsed = parseArgs(context.args);
    const epicId: string | undefined = readOption(parsed.options, "epic");
    const itemId: string | undefined = readOption(parsed.options, "item");

    const owner = readOption(parsed.options, "owner")?.trim();
    if (parsed.providedOptions.includes("owner") && (!owner || !epicId)) {
      throw new DomainError({ code: "invalid_input", message: "Use --owner <name> with --epic <epic-id>." });
    }

    if (epicId !== undefined && itemId !== undefined) {
      return failResult({
        command: "session",
        human: "--epic and --item are mutually exclusive. Pass --epic to scope readiness by epic, or --item to resolve a specific entity.",
        data: { code: "invalid_input", providedFlags: ["--epic", "--item"] },
        error: {
          code: "invalid_input",
          message: "--epic and --item are mutually exclusive. Pass --epic to scope readiness by epic, or --item to resolve a specific entity.",
        },
      });
    }

    database = openTrekoonDatabase(context.cwd);
    const diagnostics = database.diagnostics;

    const syncSummary = resolveSyncStatus(database, context.cwd, DEFAULT_SOURCE_BRANCH);
    const domain = new TrackerDomain(database.db);

    if (itemId !== undefined) {
      const resolved = resolveItem(domain, itemId);
      if (resolved === null) {
        return failResult({
          command: "session",
          human: `No epic, task, or subtask matches id ${itemId}`,
          data: { code: "not_found", id: itemId },
          error: {
            code: "not_found",
            message: `No epic, task, or subtask matches id ${itemId}`,
          },
        });
      }

      const overview = domain.readPilotOverview(resolved.parentEpicId);
      if (overview) {
        const taskId = resolved.kind === "task" ? itemId : resolved.kind === "subtask" ? domain.getSubtask(itemId)?.taskId : undefined;
        const brief = taskId ? readPilotBrief(database.db, resolved.parentEpicId, taskId) : null;
        const next = `trekoon pilot resume ${resolved.parentEpicId}`;
        return okResult({ command: "session", human: (brief ? formatPilotBrief(brief) : formatPilotOverview(overview)) + "\n" + next,
          data: { item: { id: itemId, kind: resolved.kind, parentEpicId: resolved.parentEpicId, entity: brief ?? overview, suggestedNext: next } } });
      }

      const scopedReadiness = resolved.parentEpicId.length > 0
        ? buildTaskReadiness(domain, resolved.parentEpicId)
        : buildTaskReadiness(domain, undefined);

      const result: ItemSessionResult = {
        diagnostics: {
          storageMode: diagnostics.storageMode,
          recoveryRequired: diagnostics.recoveryRequired,
          recoveryStatus: diagnostics.recoveryStatus,
        },
        sync: {
          ahead: syncSummary.ahead,
          behind: syncSummary.behind,
          pendingConflicts: syncSummary.pendingConflicts,
          git: {
            branchName: syncSummary.git.branchName,
            headSha: syncSummary.git.headSha,
          },
        },
        item: {
          id: itemId,
          kind: resolved.kind,
          parentEpicId: resolved.parentEpicId,
          entity: resolved.entity,
          readiness: {
            readyCount: scopedReadiness.summary.readyCount,
            blockedCount: scopedReadiness.summary.blockedCount,
          },
          suggestedNext: suggestNextCommand(resolved.kind, itemId, resolved.parentEpicId, resolved.taskOwner),
        },
      };

      return okResult({
        command: "session",
        human: formatItemHuman(result),
        data: result,
      });
    }

    const scopedPilot = epicId === undefined ? null : domain.readPilotOverview(epicId);
    if (scopedPilot) {
      const next = `trekoon pilot resume ${epicId}`;
      return okResult({ command: "session", human: formatPilotOverview(scopedPilot) + "\n" + next,
        data: { epicId, goal: scopedPilot.goal, tasks: scopedPilot.tasks.map(({ id, title, state, blockers }) => ({ id, title, state, blockers })), next } });
    }
    const inbox = epicId && !process.env.TREKOON_ROLE_FILE
      ? boardInbox(database.db, epicId, owner ? { kind: "owner", name: owner } : { kind: "lead", name: "lead" })
      : undefined;
    const readiness = buildTaskReadiness(domain, epicId);
    const topCandidate = readiness.candidates[0] ?? null;

    const epicCount = domain.countEpics();
    const activeEpic = epicId !== undefined ? domain.getEpic(epicId) : domain.findActiveEpic();
    const suggestions = buildSessionSuggestions(
      diagnostics.recoveryRequired,
      syncSummary,
      readiness,
      epicCount,
      activeEpic,
      activeEpic !== null && domain.readPilotOverview(activeEpic.id) !== null,
    );

    let nextTask: NextCandidate | null = null;
    if (topCandidate !== null) {
      const tree = domain.buildTaskTreeDetailed(topCandidate.task.id);
      const { preview, truncated } = previewDescription(tree.description);
      nextTask = {
        ...tree,
        description: preview,
        descriptionTruncated: truncated,
        subtasks: tree.subtasks.map((subtask) => {
          const subtaskPreview = previewDescription(subtask.description);
          return {
            ...subtask,
            description: subtaskPreview.preview,
            descriptionTruncated: subtaskPreview.truncated,
          };
        }),
      };
    }

    const result: SessionResult = {
      diagnostics: {
        storageMode: diagnostics.storageMode,
        recoveryRequired: diagnostics.recoveryRequired,
        recoveryStatus: diagnostics.recoveryStatus,
      },
      sync: {
        ahead: syncSummary.ahead,
        behind: syncSummary.behind,
        pendingConflicts: syncSummary.pendingConflicts,
        git: {
          branchName: syncSummary.git.branchName,
          headSha: syncSummary.git.headSha,
        },
      },
      next: nextTask,
      nextDeps: topCandidate?.blockerSummary.blockedBy ?? [],
      readiness: {
        readyCount: readiness.summary.readyCount,
        blockedCount: readiness.summary.blockedCount,
      },
      suggestions,
    };

    return okResult({
      command: "session",
      human: formatSessionHuman(result) + formatBoardInbox(inbox),
      data: { ...result, ...(inbox ? { boardInbox: inbox } : {}) },
    });
  } catch (error: unknown) {
    return unexpectedFailureResult(error, {
      command: "session",
      human: "Unexpected session command failure",
    });
  } finally {
    database?.close();
  }
}
