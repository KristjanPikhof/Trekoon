import type { IdeaRecord } from "../domain/ideas";
import { TrackerDomain } from "../domain/tracker-domain";
import { type DependencyRecord, type EpicRecord, type SubtaskRecord, type TaskRecord } from "../domain/types";

import { epicProgress, type EpicProgress } from "./progress";
import { publicBoardText } from "./public-text";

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
  readonly revision?: number;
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
  readonly archived: boolean;
  readonly conversationVersion: number;
  readonly conversationUpdatedAt: number;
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

export type BoardIdeaSummary = Omit<IdeaRecord, "description"> & { readonly descriptionPreview?: string };

// Redact before taking the first line: truncating a path or credential can mask it from the redactor.
export function ideaPreview(description: string): string {
  const text = publicBoardText(description).trim();
  const first = text.match(/^.{0,159}/u)![0];
  return first === text ? first : first.trimEnd().replace(/\.+$/u, "") + "…";
}

export function ideaSummary(idea: IdeaRecord): BoardIdeaSummary {
  const { id, title, status, createdAt, updatedAt, revision, commentCount, epicId, taskIds } = idea;
  const descriptionPreview = ideaPreview(idea.description);
  return { id, title: publicBoardText(title), status, createdAt, updatedAt, revision, commentCount, epicId, taskIds,
    ...(descriptionPreview ? { descriptionPreview } : {}) };
}

export interface BoardSnapshot {
  readonly repositoryId: string;
  readonly generatedAt: number;
  readonly ideas: readonly BoardIdeaSummary[];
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
  readonly ideaIds?: readonly string[];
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

function mapSnapshotSubtask(subtask: SubtaskRecord, indexes: ReturnType<typeof buildDependencyIndexes>): BoardSnapshotSubtask {
  const title = publicBoardText(subtask.title);
  const description = publicBoardText(subtask.description);
  return {
    id: subtask.id,
    kind: "subtask",
    taskId: subtask.taskId,
    title,
    description,
    status: subtask.status,
    owner: subtask.owner ? publicBoardText(subtask.owner) : null,
    createdAt: subtask.createdAt,
    updatedAt: subtask.updatedAt,
    version: subtask.version,
    blockedBy: indexes.blockedByIdsBySource.get(subtask.id) ?? [],
    blocks: indexes.blocksByTarget.get(subtask.id) ?? [],
    dependencyIds: indexes.dependencyIdsBySource.get(subtask.id) ?? [],
    dependentIds: indexes.dependentIdsByTarget.get(subtask.id) ?? [],
    searchText: [title, description, subtask.status].join(" ").toLowerCase(),
  };
}

function mapSnapshotTask(task: TaskRecord, taskSubtasks: readonly BoardSnapshotSubtask[], indexes: ReturnType<typeof buildDependencyIndexes>): BoardSnapshotTask {
  const title = publicBoardText(task.title);
  const description = publicBoardText(task.description);
  return {
    id: task.id,
    kind: "task",
    epicId: task.epicId,
    title,
    description,
    status: task.status,
    owner: task.owner ? publicBoardText(task.owner) : null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    version: task.version,
    blockedBy: indexes.blockedByIdsBySource.get(task.id) ?? [],
    blocks: indexes.blocksByTarget.get(task.id) ?? [],
    dependencyIds: indexes.dependencyIdsBySource.get(task.id) ?? [],
    dependentIds: indexes.dependentIdsByTarget.get(task.id) ?? [],
    subtasks: taskSubtasks,
    searchText: [title, description, task.status, ...taskSubtasks.map((subtask) => `${subtask.title} ${subtask.description} ${subtask.status}`)].join(" ").toLowerCase(),
  };
}

function mapSnapshotEpic(
  epic: EpicRecord,
  epicTasks: readonly BoardSnapshotTask[],
  prerequisites: ReturnType<TrackerDomain["batchResolveDependencyStatuses"]>,
  previouslyStarted: ReadonlySet<string>,
  conversations: ReturnType<TrackerDomain["conversationActivity"]>,
  pilot: NonNullable<BoardSnapshotEpic["pilot"]> | null,
  archived: boolean,
): BoardSnapshotEpic {
  const title = publicBoardText(epic.title);
  const description = publicBoardText(epic.description);
  return {
    ...(pilot ? { pilot } : {}),
    conversationVersion: conversations.epics.get(epic.id)?.count ?? 0,
    conversationUpdatedAt: conversations.epics.get(epic.id)?.updatedAt ?? 0,
    archived: archived || epic.status === "done",
    progress: epicProgress(epic.status, epicTasks, prerequisites, pilot, previouslyStarted, conversations.tasks),
    id: epic.id,
    title,
    description,
    status: epic.status,
    createdAt: epic.createdAt,
    updatedAt: epic.updatedAt,
    version: epic.version,
    taskIds: epicTasks.map((task) => task.id),
    counts: deriveFlatCounts(epicTasks),
    searchText: [title, description, ...epicTasks.map((task) => task.searchText)].join(" ").toLowerCase(),
  };
}

export function buildBoardSnapshotDelta(domain: TrackerDomain, selection: SnapshotDeltaSelection): ReturnType<typeof readSnapshotDelta> {
  return domain.readTransaction(() => readSnapshotDelta(domain, selection));
}

function readSnapshotDelta(domain: TrackerDomain, selection: SnapshotDeltaSelection) {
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
  // An idea-only change needs no epic conversation or progress queries.
  const records = epics.length ? mapSnapshotRecords(domain, epics, tasks, subtasks)
    : { epics: [], tasks: [], subtasks: [], dependencies: [] };
  return {
    repositoryId: domain.repositoryId(),
    generatedAt: Date.now(),
    ideas: domain.listIdeas(selection.ideaIds ?? []).map(ideaSummary),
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

  const archived = domain.archivedEpicIds();
  const pilots = new Map(epics.map(epic => [epic.id, domain.readPilotOverview(epic.id, true)]));
  // The raw pilot rows still drive automated review. Project manual decisions into the board counts only.
  const reviewed = new Map(Array.from(pilots.values()).flatMap(pilot => pilot?.tasks.map(work => [work.id, work] as const) ?? []));
  const snapshotTasks: BoardSnapshotTask[] = tasks.map(task => {
    const work = reviewed.get(task.id);
    const manual = work?.manualStatus;
    const status = !manual ? task.status : manual === "accepted" ? "done" : manual === "ready" ? "todo"
      : manual === "blocked" ? "blocked" : "in_progress";
    const row = mapSnapshotTask(work ? { ...task, status } : task, snapshotSubtasksByTaskId.get(task.id) ?? [], indexes);
    // Pilot transitions can change the projected status without changing the raw task version.
    return work ? { ...row, revision: work.revision } : row;
  });
  const snapshotTasksByEpicId = new Map<string, BoardSnapshotTask[]>();
  for (const task of snapshotTasks) {
    const existing = snapshotTasksByEpicId.get(task.epicId) ?? [];
    existing.push(task);
    snapshotTasksByEpicId.set(task.epicId, existing);
  }

  const conversations = domain.conversationActivity();
  const previouslyStarted = domain.previouslyStartedNodes(
    [...tasks, ...subtasks].filter(node => node.status === "blocked").map(node => node.id),
  );
  const prerequisites = domain.batchResolveDependencyStatuses(tasks.map(task => task.id));
  return {
    epics: epics.map(epic => mapSnapshotEpic(epic, snapshotTasksByEpicId.get(epic.id) ?? [], prerequisites, previouslyStarted, conversations,
      pilots.get(epic.id) ?? null, archived.has(epic.id))),
    tasks: snapshotTasks,
    subtasks: snapshotSubtasks,
    dependencies: indexes.dependencies,
  };
}

export function buildBoardSnapshot(domain: TrackerDomain): BoardSnapshot {
  return domain.readTransaction(() => readSnapshot(domain));
}

function readSnapshot(domain: TrackerDomain): BoardSnapshot {
  const epics = domain.listEpics();
  const tasks = domain.listTasks();
  const subtasks = domain.listSubtasks();
  const records = mapSnapshotRecords(domain, epics, tasks, subtasks);
  return {
    repositoryId: domain.repositoryId(),
    generatedAt: Date.now(),
    ideas: domain.listIdeas().map(ideaSummary),
    ...records,
    counts: {
      epics: countStatuses(epics),
      tasks: countStatuses(records.tasks),
      subtasks: countStatuses(subtasks),
      dependencies: records.dependencies.length,
    },
  };
}
