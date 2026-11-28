import { isTaskReady } from "../commands/task-readiness";
import type { TrackerDomain } from "../domain/tracker-domain";
import { questionRecipient, type QuestionRecipient, type PilotOverview } from "../pilot/workflow";

type Prerequisites = ReturnType<TrackerDomain["batchResolveDependencyStatuses"]>;
type PilotTask = PilotOverview["tasks"][number];

interface Task {
  readonly id: string;
  readonly status: string;
  readonly owner: string | null;
  readonly subtasks: readonly { id: string; status: string }[];
}

interface TaskProgress {
  readonly state: string;
  readonly isReady: boolean;
  readonly owner: string | null;
  readonly questionRecipient: QuestionRecipient;
  readonly ownerSource: "task" | "pilot-assignment" | null;
  readonly unfinishedPrerequisiteIds: readonly string[];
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

function taskProgress(task: Task, prerequisites: Prerequisites, pilot?: PilotTask): TaskProgress {
  const resolved = prerequisites.get(task.id);
  const unfinished = pilot
    ? pilot.dependencies.filter(edge => edge.held).map(edge => edge.id)
    : resolved?.blockers.map(blocker => blocker.id) ?? [];
  const completed = pilot
    ? pilot.dependencies.filter(edge => !edge.held && edge.accepted).map(edge => edge.id)
    : resolved?.completedIds ?? [];
  const isReady = isTaskReady(task.status, pilot?.state, unfinished.length);
  const owner = pilot ? pilot.worker : task.owner;
  let state = pilot?.state ?? task.status;
  if (pilot?.state === "active") state = "in_progress";
  if (pilot?.state === "paused") state = "blocked";
  if (!pilot && task.status === "todo") state = isReady ? "ready" : "blocked";
  return {
    state,
    isReady,
    owner,
    questionRecipient: pilot?.questionRecipient ?? questionRecipient(null, task.id, task.owner),
    ownerSource: owner ? (pilot ? "pilot-assignment" : "task") : null,
    unfinishedPrerequisiteIds: unfinished,
    completedPrerequisiteIds: completed,
    holds: pilot?.holds ?? (task.status === "blocked" ? ["Manually marked blocked."] : []),
  };
}

export function epicProgress(
  status: string,
  tasks: readonly Task[],
  prerequisites: Prerequisites,
  pilot: PilotOverview | null,
  previouslyStarted: ReadonlySet<string>,
): EpicProgress {
  const pilotTasks = new Map(pilot?.tasks.map(task => [task.id, task]));
  const work: Record<string, TaskProgress> = {};
  const unit = pilot ? "accepted" : "done";
  let completed = 0;
  let current = status === "in_progress" || status === "blocked";

  for (const task of tasks) {
    const progress = taskProgress(task, prerequisites, pilotTasks.get(task.id));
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
