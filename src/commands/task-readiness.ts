import { TrackerDomain } from "../domain/tracker-domain";
import { withBoardStatus } from "../pilot/presentation";
import { assignmentHold } from "../pilot/state";
import { type PilotOverview } from "../pilot/workflow";
import { type TaskRecord } from "../domain/types";

export const DEFAULT_OPEN_TASK_STATUSES = ["in_progress", "todo"] as const;
export const READY_REASON_READY = "all_dependencies_done";
export const READY_REASON_BLOCKED = "blocked_by_dependencies";

export interface DependencyBlocker {
  readonly id: string;
  readonly kind: "task" | "subtask";
  readonly status: string;
}

export interface TaskReadyCandidate {
  readonly task: TaskRecord;
  readonly pilot?: { readonly state: string; readonly manualStatus?: string; readonly holds: readonly string[]; readonly next: string };
  readonly readiness: {
    readonly isReady: boolean;
    readonly reason: ReadyReason;
  };
  readonly blockerSummary: {
    readonly totalDependencies: number;
    readonly blockedByCount: number;
    readonly blockedBy: ReadonlyArray<DependencyBlocker>;
  };
  readonly ranking: {
    readonly statusPriority: number;
    readonly blockerCount: number;
    readonly createdAt: number;
    readonly id: string;
    readonly rank: number;
  };
}

export type ReadyReason = typeof READY_REASON_READY | typeof READY_REASON_BLOCKED | "ready_to_assign" | "pilot_held" | "already_assigned" | "awaiting_review";

export interface TaskReadinessSummary {
  readonly totalOpenTasks: number;
  readonly readyCount: number;
  readonly returnedCount: number;
  readonly appliedLimit: number | null;
  readonly blockedCount: number;
  readonly unresolvedDependencyCount: number;
}

export interface TaskReadinessResult {
  readonly candidates: readonly TaskReadyCandidate[];
  readonly blocked: readonly TaskReadyCandidate[];
  readonly inFlight?: readonly TaskReadyCandidate[];
  readonly summary: TaskReadinessSummary;
}

export function statusPriority(status: string): number {
  if (status === "in_progress") {
    return 0;
  }

  if (status === "todo") {
    return 1;
  }

  return 2;
}

/** CLI scheduling can include work that someone has already claimed. */
export function isTaskReady(status: string, pilotState: string | undefined, blockerCount: number): boolean {
  if (pilotState !== undefined) return pilotState === "ready";
  return DEFAULT_OPEN_TASK_STATUSES.some(open => open === status) && blockerCount === 0;
}

export function buildTaskReadiness(domain: TrackerDomain, epicId: string | undefined, scoped?: PilotOverview | null): TaskReadinessResult {
  const archived = domain.archivedEpicIds();
  const openStatuses = new Set<string>(DEFAULT_OPEN_TASK_STATUSES);
  const pilotTasks = new Map<string, PilotOverview["tasks"][number]>();
  const pilotEpics = epicId === undefined ? domain.listPilotEpicIds() : [epicId];
  let includesPilot = false;
  for (const id of pilotEpics) {
    if (archived.has(id)) continue;
    const overview = scoped !== undefined && id === epicId ? scoped : domain.readPilotOverview(id);
    if (!overview) continue;
    includesPilot = true;
    for (const task of overview.tasks) pilotTasks.set(task.id, task);
  }
  const openTasks = domain.listTasks(epicId).filter(task => {
    if (archived.has(task.epicId)) return false;
    const pilot = pilotTasks.get(task.id);
    return pilot ? pilot.state !== "accepted" && pilot.manualStatus !== "accepted" : epicId !== undefined && openStatuses.has(task.status);
  });
  const ordinaryIds = openTasks.filter(task => !pilotTasks.has(task.id)).map(task => task.id);
  const depMap = domain.batchResolveDependencyStatuses(ordinaryIds);

  const assessed = openTasks
    .map(record => {
      const resolved = depMap.get(record.id) ?? { totalDependencies: 0, blockers: [] };
      const pilot = pilotTasks.get(record.id);
      const task = withBoardStatus(record, pilot);
      const blockers: DependencyBlocker[] = pilot
        ? pilot.dependencies.filter(dependency => dependency.held)
            .map(dependency => ({ id: dependency.id, kind: "task", status: pilotTasks.get(dependency.id)?.state ?? "blocked" }))
        : resolved.blockers;
      const blockerCount = blockers.length;
      let reason: ReadyReason = blockerCount === 0 ? READY_REASON_READY : READY_REASON_BLOCKED;
      const hold = assignmentHold(false, pilot?.manualStatus);
      if (pilot) {
        if (pilot.manualStatus === "review") reason = "awaiting_review";
        else if (hold) reason = "pilot_held";
        else if (pilot.state === "ready") reason = "ready_to_assign";
        else if (pilot.state === "review") reason = "awaiting_review";
        else if (pilot.state === "blocked" || pilot.state === "paused") reason = "pilot_held";
        else reason = "already_assigned";
      }
      return {
        task,
        ...(pilot ? { pilot: { state: pilot.state, ...(pilot.manualStatus && { manualStatus: pilot.manualStatus }), holds: hold ? [hold, ...pilot.blockers] : pilot.blockers, next: `trekoon --toon task brief ${task.id}` } } : {}),
        readiness: {
          isReady: !hold && isTaskReady(task.status, pilot?.state, blockerCount),
          reason,
        },
        blockerSummary: {
          totalDependencies: pilot?.dependencies.length ?? resolved.totalDependencies,
          blockedByCount: blockerCount,
          blockedBy: blockers,
        },
        ranking: {
          statusPriority: statusPriority(task.status),
          blockerCount,
          createdAt: task.createdAt,
          id: task.id,
          rank: 0,
        },
      };
    })
    .sort((left, right) => {
      const byStatus = left.ranking.statusPriority - right.ranking.statusPriority;
      if (byStatus !== 0) {
        return byStatus;
      }

      const byBlockers = left.ranking.blockerCount - right.ranking.blockerCount;
      if (byBlockers !== 0) {
        return byBlockers;
      }

      const byCreatedAt = left.ranking.createdAt - right.ranking.createdAt;
      if (byCreatedAt !== 0) {
        return byCreatedAt;
      }

      return left.ranking.id.localeCompare(right.ranking.id);
    })
    .map((item, index) => ({
      ...item,
      ranking: {
        ...item.ranking,
        rank: index + 1,
      },
    }));

  const candidates = assessed.filter((item) => item.readiness.isReady);
  const blocked = assessed.filter(item => item.readiness.reason === READY_REASON_BLOCKED || item.readiness.reason === "pilot_held");
  const inFlight = assessed.filter(item => item.readiness.reason === "already_assigned" || item.readiness.reason === "awaiting_review");
  return {
    candidates,
    blocked,
    ...(includesPilot ? { inFlight } : {}),
    summary: {
      totalOpenTasks: assessed.length,
      readyCount: candidates.length,
      returnedCount: candidates.length,
      appliedLimit: null,
      blockedCount: blocked.length,
      unresolvedDependencyCount: blocked.reduce((total, item) => total + item.blockerSummary.blockedByCount, 0),
    },
  };
}
