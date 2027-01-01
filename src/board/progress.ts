import { assignmentHold } from "../pilot/state";
import { isTaskReady } from "../commands/task-readiness";
import type { TrackerDomain } from "../domain/tracker-domain";
import { boardPilotState, questionRecipient, type QuestionRecipient, type PilotOverview } from "../pilot/workflow";
import { publicCheckReason } from "./public-text";

type Prerequisites = ReturnType<TrackerDomain["batchResolveDependencyStatuses"]>;
type PilotTask = PilotOverview["tasks"][number];

interface Task {
  readonly id: string;
  readonly status: string;
  readonly owner: string | null;
  readonly updatedAt: number;
  readonly version: number;
  readonly subtasks: readonly { id: string; status: string }[];
}

interface TaskProgress {
  readonly state: string;
  readonly taskStatus?: string;
  readonly revision?: number;
  readonly manualStatus?: string;
  readonly activityVersion: number;
  readonly reason: string | null;
  readonly updatedAt: number;
  readonly isReady: boolean;
  readonly owner: string | null;
  readonly questionRecipient: QuestionRecipient;
  readonly ownerSource: "task" | "pilot-assignment" | null;
  readonly unfinishedPrerequisiteIds: readonly string[];
  readonly recheckIds?: readonly string[];
  readonly completedPrerequisiteIds: readonly string[];
  readonly holds: readonly string[];
}

export interface EpicProgress {
  readonly phase: "current" | "planned" | "completed";
  readonly completed: number;
  readonly total: number;
  readonly unit: "done" | "accepted";
  readonly tasks: Record<string, TaskProgress>;
}

function taskProgress(task: Task, prerequisites: Prerequisites, archived: boolean, pilot?: PilotTask, conversation?: { count: number; updatedAt: number }): TaskProgress {
  const resolved = prerequisites.get(task.id);
  const unfinished = pilot
    ? pilot.dependencies.filter(edge => edge.held).map(edge => edge.id)
    : resolved?.blockers.map(blocker => blocker.id) ?? [];
  const completed = pilot
    ? pilot.dependencies.filter(edge => !edge.held && edge.accepted).map(edge => edge.id)
    : resolved?.completedIds ?? [];
  const isReady = isTaskReady(task.status, pilot?.workflowState ?? pilot?.state, unfinished.length);
  const owner = pilot ? pilot.worker : task.owner;
  let state = pilot ? boardPilotState(pilot) : task.status;
  if (!pilot && task.status === "todo") state = isReady ? "ready" : "blocked";
  const holds = pilot?.holds ?? (task.status === "blocked" ? ["Manually marked blocked."] : []);
  const reason = state === "reopened" ? pilot?.reopenReason
    : state === "returned" && pilot?.submissionVerdict?.decision === "return"
      ? publicCheckReason(pilot.submissionVerdict.reason, pilot.submissionVerdict)
    : state === "paused" ? holds[0]
    : holds[0] ?? pilot?.blockers[0];
  return {
    state,
    ...(pilot && { taskStatus: task.status, revision: pilot.revision }),
    ...(pilot?.manualStatus && { manualStatus: pilot.manualStatus }),
    reason: pilot?.manualStatus ? null : reason ?? null,
    // All four counters advance independently, including during same-millisecond updates.
    activityVersion: task.version + (pilot?.revision ?? 0) + (pilot?.publicReplyCount ?? 0) + (conversation?.count ?? 0),
    updatedAt: Math.max(task.updatedAt, pilot?.updatedAt ?? 0, conversation?.updatedAt ?? 0),
    isReady: isReady && !assignmentHold(archived, pilot?.manualStatus),
    owner,
    questionRecipient: pilot?.questionRecipient ?? questionRecipient(null, task.id, task.owner),
    ownerSource: owner ? (pilot ? "pilot-assignment" : "task") : null,
    unfinishedPrerequisiteIds: unfinished,
    // A recheck remains open after delivery until the lead clears it.
    ...(pilot?.recheckIds && { recheckIds: pilot.recheckIds }),
    completedPrerequisiteIds: completed,
    holds,
  };
}

export function epicProgress(
  status: string,
  tasks: readonly Task[],
  prerequisites: Prerequisites,
  pilot: PilotOverview | null,
  previouslyStarted: ReadonlySet<string>,
  conversations: ReturnType<TrackerDomain["conversationActivity"]>["tasks"],
  archived: boolean,
): EpicProgress {
  const pilotTasks = new Map(pilot?.tasks.map(task => [task.id, task]));
  const work: Record<string, TaskProgress> = {};
  const unit = pilot ? "accepted" : "done";
  let completed = 0;
  let current = status === "in_progress" || status === "blocked";

  for (const task of tasks) {
    const progress = taskProgress(task, prerequisites, archived, pilotTasks.get(task.id), conversations.get(task.id));
    work[task.id] = progress;
    if (progress.state === unit) completed++;
    // Merely assigning future work or holding an unstarted plan isn't execution.
    const started = (node: { id: string; status: string }) =>
      node.status === "in_progress" || node.status === "done" || previouslyStarted.has(node.id);
    if (started(task) || task.subtasks.some(started) || ["review", "returned", "accepted", "in_progress"].includes(progress.state)) {
      current = true;
    }
  }

  return {
    phase: status === "done" ? "completed" : current ? "current" : "planned",
    completed,
    total: tasks.length,
    unit,
    tasks: work,
  };
}
