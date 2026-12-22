import { TrackerDomain } from "../domain/tracker-domain";
import { type DependencyRecord, type EpicRecord, type SubtaskRecord, type TaskRecord } from "../domain/types";

import { epicProgress, type EpicProgress } from "./progress";

type BoardStatus = "todo" | "blocked" | "in_progress" | "done";

interface StatusCounts {
  readonly total: number;
  readonly todo: number;
  readonly blocked: number;
  readonly inProgress: number;
  readonly done: number;
  readonly other: number;
}

interface FlatCounts extends Record<BoardStatus, number> {}

export interface BoardSnapshotDependency {
  readonly id: string;
  readonly sourceId: string;
  readonly sourceKind: "task" | "subtask";
  readonly dependsOnId: string;
  readonly dependsOnKind: "task" | "subtask";
  readonly createdAt: number;
  readonly updatedAt: number;
}

interface BoardSnapshotSubtask {
  readonly id: string;
  readonly kind: "subtask";
  readonly taskId: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly owner: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
  readonly blockedBy: readonly string[];
  readonly blocks: readonly string[];
  readonly dependencyIds: readonly string[];
  readonly dependentIds: readonly string[];
  readonly searchText: string;
}

interface BoardSnapshotTask {
  readonly id: string;
  readonly kind: "task";
  readonly epicId: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly owner: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
  readonly blockedBy: readonly string[];
  readonly blocks: readonly string[];
  readonly dependencyIds: readonly string[];
  readonly dependentIds: readonly string[];
  readonly subtasks: readonly BoardSnapshotSubtask[];
  readonly searchText: string;
}

interface BoardSnapshotEpic {
  readonly progress: EpicProgress;
  readonly conversationVersion: number;
  readonly pilot?: NonNullable<ReturnType<TrackerDomain["readPilotOverview"]>>;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
  readonly taskIds: readonly string[];
  readonly counts: FlatCounts;
  readonly searchText: string;
}

export interface BoardSnapshot {
  readonly generatedAt: number;
  readonly epics: readonly BoardSnapshotEpic[];
  readonly tasks: readonly BoardSnapshotTask[];
  readonly subtasks: readonly BoardSnapshotSubtask[];
  readonly dependencies: readonly BoardSnapshotDependency[];
  readonly counts: {
    readonly epics: StatusCounts;
    readonly tasks: StatusCounts;
    readonly subtasks: StatusCounts;
    readonly dependencies: number;
  };
}

export function readRecordId(value: unknown): string | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const id = (value as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

export interface SnapshotDeltaSelection {
  readonly epicIds?: readonly string[];
  readonly taskIds?: readonly string[];
  readonly subtaskIds?: readonly string[];
  readonly dependencyIds?: readonly string[];
  readonly deletedEpicIds?: readonly string[];
  readonly deletedTaskIds?: readonly string[];
  readonly deletedSubtaskIds?: readonly string[];
  readonly deletedDependencyIds?: readonly string[];
}

function normalizeStatusBucket(status: string): keyof Omit<StatusCounts, "total"> {
  if (status === "todo") return "todo";
  if (status === "blocked") return "blocked";
  if (status === "in_progress" || status === "in-progress") return "inProgress";
  if (status === "done") return "done";
  return "other";
}

function countStatuses(records: readonly { readonly status: string }[]): StatusCounts {
  const counts = { total: records.length, todo: 0, blocked: 0, inProgress: 0, done: 0, other: 0 };
  for (const record of records) {
    counts[normalizeStatusBucket(record.status)] += 1;
  }
  return counts;
}

function deriveFlatCounts(records: readonly { readonly status: string }[]): FlatCounts {
  return records.reduce<FlatCounts>(
    (counts, record) => {
      if (record.status === "todo" || record.status === "blocked" || record.status === "in_progress" || record.status === "done") {
        counts[record.status] += 1;
      }
      return counts;
    },
    { todo: 0, blocked: 0, in_progress: 0, done: 0 },
  );
}

function mapDependency(record: DependencyRecord): BoardSnapshotDependency {
  return {
    id: record.id,
    sourceId: record.sourceId,
    sourceKind: record.sourceKind,
    dependsOnId: record.dependsOnId,
    dependsOnKind: record.dependsOnKind,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => id.length > 0))];
}

function buildDependencyIndexes(dependenciesBySourceId: Map<string, readonly DependencyRecord[]>, sourceIds: readonly string[]) {
  const dependencyIdsBySource = new Map<string, string[]>();
  const blockedByIdsBySource = new Map<string, string[]>();
  const dependentIdsByTarget = new Map<string, string[]>();
  const blocksByTarget = new Map<string, string[]>();
  const dependencies: BoardSnapshotDependency[] = [];

  for (const sourceId of sourceIds) {
    for (const dependency of dependenciesBySourceId.get(sourceId) ?? []) {
      dependencies.push(mapDependency(dependency));
      (dependencyIdsBySource.get(dependency.sourceId) ?? dependencyIdsBySource.set(dependency.sourceId, []).get(dependency.sourceId) ?? []).push(dependency.id);
      (blockedByIdsBySource.get(dependency.sourceId) ?? blockedByIdsBySource.set(dependency.sourceId, []).get(dependency.sourceId) ?? []).push(dependency.dependsOnId);
      (dependentIdsByTarget.get(dependency.dependsOnId) ?? dependentIdsByTarget.set(dependency.dependsOnId, []).get(dependency.dependsOnId) ?? []).push(dependency.id);
      (blocksByTarget.get(dependency.dependsOnId) ?? blocksByTarget.set(dependency.dependsOnId, []).get(dependency.dependsOnId) ?? []).push(dependency.sourceId);
    }
  }

  return { dependencies, dependencyIdsBySource, blockedByIdsBySource, dependentIdsByTarget, blocksByTarget };
}

// Historical evidence can predate validation of artifact URLs.
function publicText(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"']+/gi, ref => {
    const url = URL.canParse(ref) ? new URL(ref) : null;
    return url && !url.username && !url.password && !url.search && !url.hash ? ref : "[private URL]";
  });
}

function mapSnapshotSubtask(subtask: SubtaskRecord, indexes: ReturnType<typeof buildDependencyIndexes>): BoardSnapshotSubtask {
  return {
    id: subtask.id,
    kind: "subtask",
    taskId: subtask.taskId,
    title: publicText(subtask.title),
    description: publicText(subtask.description),
    status: subtask.status,
    owner: subtask.owner ?? null,
    createdAt: subtask.createdAt,
    updatedAt: subtask.updatedAt,
    version: subtask.version,
    blockedBy: indexes.blockedByIdsBySource.get(subtask.id) ?? [],
    blocks: indexes.blocksByTarget.get(subtask.id) ?? [],
    dependencyIds: indexes.dependencyIdsBySource.get(subtask.id) ?? [],
    dependentIds: indexes.dependentIdsByTarget.get(subtask.id) ?? [],
    searchText: [subtask.title, subtask.description, subtask.status].join(" ").toLowerCase(),
  };
}

function mapSnapshotTask(task: TaskRecord, taskSubtasks: readonly BoardSnapshotSubtask[], indexes: ReturnType<typeof buildDependencyIndexes>): BoardSnapshotTask {
  return {
    id: task.id,
    kind: "task",
    epicId: task.epicId,
    title: publicText(task.title),
    description: publicText(task.description),
    status: task.status,
    owner: task.owner ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    version: task.version,
    blockedBy: indexes.blockedByIdsBySource.get(task.id) ?? [],
    blocks: indexes.blocksByTarget.get(task.id) ?? [],
    dependencyIds: indexes.dependencyIdsBySource.get(task.id) ?? [],
    dependentIds: indexes.dependentIdsByTarget.get(task.id) ?? [],
    subtasks: taskSubtasks,
    searchText: [task.title, task.description, task.status, ...taskSubtasks.map((subtask) => `${subtask.title} ${subtask.description} ${subtask.status}`)].join(" ").toLowerCase(),
  };
}

function mapSnapshotEpic(
  domain: TrackerDomain,
  epic: EpicRecord,
  epicTasks: readonly BoardSnapshotTask[],
  prerequisites: ReturnType<TrackerDomain["batchResolveDependencyStatuses"]>,
  previouslyStarted: ReadonlySet<string>,
  conversationVersion: number,
): BoardSnapshotEpic {
  const overview = domain.readPilotOverview(epic.id);
  const pilot: typeof overview = overview && JSON.parse(JSON.stringify(overview, (_key, value: unknown) =>
    typeof value === "string" ? publicText(value) : value));
  return {
    ...(pilot ? { pilot } : {}),
    conversationVersion,
    progress: epicProgress(epic.status, epicTasks, prerequisites, pilot, previouslyStarted),
    id: epic.id,
    title: publicText(epic.title),
    description: publicText(epic.description),
    status: epic.status,
    createdAt: epic.createdAt,
    updatedAt: epic.updatedAt,
    version: epic.version,
    taskIds: epicTasks.map((task) => task.id),
    counts: deriveFlatCounts(epicTasks),
    searchText: [epic.title, epic.description, ...epicTasks.map((task) => task.searchText)].join(" ").toLowerCase(),
  };
}

export function buildBoardSnapshotDelta(domain: TrackerDomain, selection: SnapshotDeltaSelection): Record<string, unknown> {
  const requestedTaskIds = new Set(selection.taskIds ?? []);
  const requestedSubtaskIds = new Set(selection.subtaskIds ?? []);
  const requestedDependencyIds = new Set(selection.dependencyIds ?? []);
  const changedNodes = [...requestedTaskIds, ...requestedSubtaskIds];
  const consumers = domain.listDependenciesTouchingNodes(changedNodes)
    .filter(edge => edge.sourceKind === "task" && (requestedTaskIds.has(edge.dependsOnId) || requestedSubtaskIds.has(edge.dependsOnId)));
  const affectedTasks = uniqueIds([
    ...requestedTaskIds,
    ...[...requestedSubtaskIds].map(id => domain.getSubtask(id)?.taskId ?? ""),
    ...consumers.map(edge => edge.sourceId),
  ]);
  const epicIds = uniqueIds([
    ...(selection.epicIds ?? []),
    ...affectedTasks.map(id => domain.getTask(id)?.epicId ?? ""),
  ]);
  const epics = epicIds.map(id => domain.getEpic(id)).filter(epic => epic !== null);
  // Progress and search on an epic include all its siblings, even when a delta
  // publishes only the one changed task. Other epics need no snapshot read.
  const tasks = epics.flatMap(epic => domain.listTasks(epic.id));
  const subtasks = [...domain.listSubtasksByTaskIds(tasks.map(task => task.id)).values()].flat();
  const records = mapSnapshotRecords(domain, epics, tasks, subtasks);
  return {
    generatedAt: Date.now(),
    epics: records.epics,
    tasks: records.tasks.filter(task => requestedTaskIds.has(task.id)),
    subtasks: records.subtasks.filter(subtask => requestedSubtaskIds.has(subtask.id)),
    dependencies: records.dependencies.filter(edge => requestedDependencyIds.has(edge.id)),
    deletedEpicIds: [...(selection.deletedEpicIds ?? [])],
    deletedTaskIds: [...(selection.deletedTaskIds ?? [])],
    deletedSubtaskIds: [...(selection.deletedSubtaskIds ?? [])],
    deletedDependencyIds: [...(selection.deletedDependencyIds ?? [])],
  };
}

function mapSnapshotRecords(
  domain: TrackerDomain,
  epics: readonly EpicRecord[],
  tasks: readonly TaskRecord[],
  subtasks: readonly SubtaskRecord[],
) {
  const sourceIds = [...tasks.map((task) => task.id), ...subtasks.map((subtask) => subtask.id)];
  const dependenciesBySourceId = domain.listDependenciesBySourceIds(sourceIds);
  const indexes = buildDependencyIndexes(dependenciesBySourceId, sourceIds);

  const snapshotSubtasks: BoardSnapshotSubtask[] = subtasks.map((subtask) => mapSnapshotSubtask(subtask, indexes));
  const snapshotSubtasksByTaskId = new Map<string, BoardSnapshotSubtask[]>();
  for (const subtask of snapshotSubtasks) {
    const existing = snapshotSubtasksByTaskId.get(subtask.taskId) ?? [];
    existing.push(subtask);
    snapshotSubtasksByTaskId.set(subtask.taskId, existing);
  }

  const snapshotTasks: BoardSnapshotTask[] = tasks.map((task) => mapSnapshotTask(task, snapshotSubtasksByTaskId.get(task.id) ?? [], indexes));
  const snapshotTasksByEpicId = new Map<string, BoardSnapshotTask[]>();
  for (const task of snapshotTasks) {
    const existing = snapshotTasksByEpicId.get(task.epicId) ?? [];
    existing.push(task);
    snapshotTasksByEpicId.set(task.epicId, existing);
  }

  const conversationVersions = domain.conversationVersions();
  const previouslyStarted = domain.previouslyStartedNodes(
    [...tasks, ...subtasks].filter(node => node.status === "blocked").map(node => node.id),
  );
  const prerequisites = domain.batchResolveDependencyStatuses(tasks.map(task => task.id));
  return {
    epics: epics.map(epic => mapSnapshotEpic(domain, epic, snapshotTasksByEpicId.get(epic.id) ?? [], prerequisites, previouslyStarted, conversationVersions.get(epic.id) ?? 0)),
    tasks: snapshotTasks,
    subtasks: snapshotSubtasks,
    dependencies: indexes.dependencies,
  };
}

export function buildBoardSnapshot(domain: TrackerDomain): BoardSnapshot {
  const epics = domain.listEpics();
  const tasks = domain.listTasks();
  const subtasks = domain.listSubtasks();
  const records = mapSnapshotRecords(domain, epics, tasks, subtasks);
  return {
    generatedAt: Date.now(),
    ...records,
    counts: {
      epics: countStatuses(epics),
      tasks: countStatuses(tasks),
      subtasks: countStatuses(subtasks),
      dependencies: records.dependencies.length,
    },
  };
}
