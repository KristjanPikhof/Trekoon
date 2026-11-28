import { randomUUID } from "node:crypto";

import { Database } from "bun:sqlite";

import { readPilotOverview, type PilotOverview } from "../pilot/workflow";

import {
  type CompactEpicExpandResult,
  type CompactDependencyBatchAddResult,
  type CompactDependencySpec,
  type CompactSubtaskBatchCreateResult,
  type CompactSubtaskSpec,
  type CompactTaskBatchCreateResult,
  type CompactTaskSpec,
  type DependencyRecord,
  type DependencyNodeKind,
  DomainError,
  type EpicTreeDetailed,
  type EpicRecord,
  type EpicTree,
  type NodeKind,
  type ReverseDependencyNode,
  type SearchEntityMatch,
  type SearchField,
  type SearchNode,
  type SearchSummary,
  type StatusCascadePlan,
  type StatusCascadeRootKind,
  type SubtaskRecord,
  type TaskTreeDetailed,
  type TaskRecord,
  VALID_STATUSES,
  VALID_TRANSITIONS,
  type ValidStatus,
} from "./types";
import { conversationVersions } from "./conversation";
import { buildMatchSnippet, collectSearchMatches, countMatches, summarizeMatches } from "./search";
import { loadCascadeDependencyTargetStatuses, planStatusCascade as planStatusCascadeImpl } from "./cascade-planner";
import { DEPENDENCY_GATED_STATUSES } from "./dependency-rules";
import {
  type BatchValidationReader,
  type DependencyBatchResolution,
  type DependencyBatchValidationIssue,
  type ResolvedDependencyBatchSpec,
  buildDependencyAdjacency as buildDependencyAdjacencyFn,
  collectDependencyBatchIssues as collectDependencyBatchIssuesFn,
  resolveDependencyBatchSpec as resolveDependencyBatchSpecFn,
  resolveEpicExpandDependencySpecs as resolveEpicExpandDependencySpecsFn,
  resolveEpicExpandSubtaskSpecs as resolveEpicExpandSubtaskSpecsFn,
} from "./batch-validation";

const DEFAULT_STATUS = "todo";
const SQLITE_MAX_VARIABLES = 999;

interface EpicRow {
  id: string;
  title: string;
  description: string;
  status: string;
  created_at: number;
  updated_at: number;
  version: number;
}

interface TaskRow extends EpicRow {
  epic_id: string;
  owner: string | null;
}

interface SubtaskRow extends EpicRow {
  task_id: string;
  owner: string | null;
}

interface DependencyRow {
  id: string;
  source_id: string;
  source_kind: "task" | "subtask";
  depends_on_id: string;
  depends_on_kind: "task" | "subtask";
  created_at: number;
  updated_at: number;
}

interface ReverseDependencyRow {
  node_id: string;
  node_kind: "task" | "subtask";
  min_distance: number;
}

interface UnresolvedDependencyBlocker {
  readonly id: string;
  readonly kind: DependencyNodeKind;
  readonly status: string;
}

interface ResolvedPrerequisites {
  totalDependencies: number;
  completedIds: string[];
  blockers: UnresolvedDependencyBlocker[];
}

interface ValidatedTaskBatchSpec {
  readonly tempKey: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly owner: string | null;
}

interface ValidatedSubtaskBatchSpec {
  readonly tempKey: string;
  readonly taskId: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
}

interface TaskDeletionPlan {
  readonly subtaskIds: readonly string[];
  readonly touchingDependencies: readonly DependencyRecord[];
}

function chunkValues<T>(values: readonly T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < values.length; offset += chunkSize) {
    chunks.push([...values.slice(offset, offset + chunkSize)]);
  }
  return chunks;
}

function assertNonEmpty(field: string, value: string | undefined | null): string {
  const normalized: string = (value ?? "").trim();
  if (!normalized) {
    throw new DomainError({
      code: "invalid_input",
      message: `${field} must be a non-empty string`,
      details: { field },
    });
  }

  return normalized;
}

function normalizeStatus(value: string | undefined): string {
  if (value === undefined) {
    return DEFAULT_STATUS;
  }

  return assertNonEmpty("status", value);
}

function normalizeSubtaskDescription(value: string | undefined): string {
  if (value === undefined) {
    return "";
  }

  return value.trim();
}

function normalizeOwner(value: string | null | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  const normalized = value.trim()
  ;
  return normalized.length > 0 ? normalized : null;
}

function isValidStatus(status: string): status is ValidStatus {
  return (VALID_STATUSES as readonly string[]).includes(status);
}

export function validateStatusTransition(fromStatus: string, toStatus: string, entityKind: string, entityId: string): void {
  if (fromStatus === toStatus) {
    return;
  }

  if (!isValidStatus(toStatus)) {
    throw new DomainError({
      code: "status_transition_invalid",
      message: `invalid status '${toStatus}' for ${entityKind} ${entityId}; allowed statuses: ${VALID_STATUSES.join(", ")}`,
      details: { entity: entityKind, id: entityId, fromStatus, toStatus, allowedStatuses: [...VALID_STATUSES] },
    });
  }

  if (!isValidStatus(fromStatus)) {
    // Legacy/custom status from pre-0.3.1 data; allow transition to any valid
    // status so existing databases can migrate forward without manual fixups.
    return;
  }

  const allowed = VALID_TRANSITIONS.get(fromStatus);
  if (!allowed || !allowed.has(toStatus)) {
    throw new DomainError({
      code: "status_transition_invalid",
      message: `cannot transition ${entityKind} ${entityId} from '${fromStatus}' to '${toStatus}'`,
      details: {
        entity: entityKind,
        id: entityId,
        fromStatus,
        toStatus,
        allowedTransitions: allowed ? [...allowed] : [],
      },
    });
  }
}

function mapEpic(row: EpicRow): EpicRecord {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function mapTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    epicId: row.epic_id,
    title: row.title,
    description: row.description,
    status: row.status,
    owner: row.owner ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function mapSubtask(row: SubtaskRow): SubtaskRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    description: row.description,
    status: row.status,
    owner: row.owner ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

function mapDependency(row: DependencyRow): DependencyRecord {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceKind: row.source_kind,
    dependsOnId: row.depends_on_id,
    dependsOnKind: row.depends_on_kind,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class TrackerDomain {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  conversationVersions(): Map<string, number> {
    return conversationVersions(this.#db);
  }

  readPilotOverview(epicId: string): PilotOverview | null {
    return readPilotOverview(this.#db, epicId);
  }

  listPilotEpicIds(): string[] {
    if (!this.#db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pilot_epics'").get()) return [];
    return this.#db.query<{ epic_id: string }, []>("SELECT epic_id FROM pilot_epics ORDER BY epic_id").all()
      .map(row => row.epic_id);
  }

  #assertInTransaction(opName: string): void {
    if (!this.#db.inTransaction) {
      throw new DomainError({
        code: "invalid_state",
        message: `${opName} must be called inside a writeTransaction`,
        details: { op: opName },
      });
    }
  }

  #makeBatchValidationReader(): BatchValidationReader {
    return {
      getTask: (id) => this.getTask(id),
      getSubtask: (id) => this.getSubtask(id),
      getDependencyByEdge: (sourceId, dependsOnId) => this.#getDependencyByEdge(sourceId, dependsOnId),
      buildDependencyAdjacency: () => {
        const rows = this.#db
          .query("SELECT source_id, depends_on_id FROM dependencies ORDER BY source_id ASC, depends_on_id ASC;")
          .all() as Array<{ source_id: string; depends_on_id: string }>;
        return buildDependencyAdjacencyFn(rows);
      },
    };
  }

  createEpic(input: { title: string; description: string; status?: string | undefined }): EpicRecord {
    this.#assertInTransaction("createEpic");
    const now: number = Date.now();
    const id: string = randomUUID();
    const title: string = assertNonEmpty("title", input.title);
    const description: string = assertNonEmpty("description", input.description);
    const status: string = normalizeStatus(input.status);

    this.#db
      .query(
        "INSERT INTO epics (id, title, description, status, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, 1);",
      )
      .run(id, title, description, status, now, now);

    return this.getEpicOrThrow(id);
  }

  listEpics(): readonly EpicRecord[] {
    const rows = this.#db
      .query("SELECT id, title, description, status, created_at, updated_at, version FROM epics ORDER BY created_at ASC, id ASC;")
      .all() as EpicRow[];
    return rows.map(mapEpic);
  }

  /**
   * Returns the count of all epics without fetching rows.
   */
  countEpics(): number {
    const row = this.#db.query("SELECT COUNT(*) AS n FROM epics;").get() as { n: number };
    return row.n;
  }

  /**
   * Returns the single "active" epic without fetching all rows:
   * 1. First in_progress epic (any order — there should be at most one).
   * 2. Fallback: most-recently-updated todo epic.
   * 3. Fallback: oldest epic by created_at / id (matches epics[0] from listEpics).
   * 4. null when the table is empty.
   *
   * Note: no index on (status, updated_at) exists on the epics table as of this
   * writing, so the query uses a table scan. For typical epic counts this is
   * negligible; add idx_epics_status_updated_at if it becomes a concern.
   */
  findActiveEpic(): EpicRecord | null {
    const inProgress = this.#db
      .query(
        "SELECT id, title, description, status, created_at, updated_at, version FROM epics WHERE status = 'in_progress' LIMIT 1;",
      )
      .get() as EpicRow | null;
    if (inProgress) {
      return mapEpic(inProgress);
    }

    const todo = this.#db
      .query(
        "SELECT id, title, description, status, created_at, updated_at, version FROM epics WHERE status = 'todo' ORDER BY updated_at DESC LIMIT 1;",
      )
      .get() as EpicRow | null;
    if (todo) {
      return mapEpic(todo);
    }

    // Fallback: oldest epic regardless of status (mirrors epics[0] from listEpics).
    const oldest = this.#db
      .query(
        "SELECT id, title, description, status, created_at, updated_at, version FROM epics ORDER BY created_at ASC, id ASC LIMIT 1;",
      )
      .get() as EpicRow | null;
    return oldest ? mapEpic(oldest) : null;
  }

  getEpic(id: string): EpicRecord | null {
    const row = this.#db
      .query("SELECT id, title, description, status, created_at, updated_at, version FROM epics WHERE id = ?;")
      .get(id) as EpicRow | null;
    return row ? mapEpic(row) : null;
  }

  getEpicOrThrow(id: string): EpicRecord {
    const epic: EpicRecord | null = this.getEpic(id);
    if (!epic) {
      throw new DomainError({
        code: "not_found",
        message: `epic not found: ${id}`,
        details: { entity: "epic", id },
      });
    }

    return epic;
  }

  updateEpic(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined },
  ): EpicRecord {
    this.#assertInTransaction("updateEpic");
    const existing: EpicRecord = this.getEpicOrThrow(id);
    const nextTitle: string = input.title !== undefined ? assertNonEmpty("title", input.title) : existing.title;
    const nextDescription: string =
      input.description !== undefined ? assertNonEmpty("description", input.description) : existing.description;
    const nextStatus: string = input.status !== undefined ? assertNonEmpty("status", input.status) : existing.status;
    const now: number = Date.now();

    this.#db
      .query("UPDATE epics SET title = ?, description = ?, status = ?, updated_at = ?, version = version + 1 WHERE id = ?;")
      .run(nextTitle, nextDescription, nextStatus, now, id);

    return this.getEpicOrThrow(id);
  }

  deleteEpic(id: string): void {
    this.#assertInTransaction("deleteEpic");
    this.getEpicOrThrow(id);
    this.#db.query("DELETE FROM epics WHERE id = ?;").run(id);
  }

  createTask(input: { epicId: string; title: string; description: string; status?: string | undefined; owner?: string | undefined }): TaskRecord {
    this.#assertInTransaction("createTask");
    const now: number = Date.now();
    const id: string = randomUUID();
    const epicId: string = assertNonEmpty("epicId", input.epicId);
    const title: string = assertNonEmpty("title", input.title);
    const description: string = assertNonEmpty("description", input.description);
    const status: string = normalizeStatus(input.status);
    const owner: string | null = normalizeOwner(input.owner) ?? null;

    this.getEpicOrThrow(epicId);

    this.#db
      .query(
        "INSERT INTO tasks (id, epic_id, title, description, status, owner, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1);",
      )
      .run(id, epicId, title, description, status, owner, now, now);

    return this.getTaskOrThrow(id);
  }

  createTaskBatch(input: { epicId: string; specs: readonly CompactTaskSpec[] }): CompactTaskBatchCreateResult {
    const epicId: string = assertNonEmpty("epicId", input.epicId);
    this.getEpicOrThrow(epicId);

    const validatedSpecs: ValidatedTaskBatchSpec[] = input.specs.map((spec) => ({
      tempKey: assertNonEmpty("tempKey", spec.tempKey),
      title: assertNonEmpty("title", spec.title),
      description: assertNonEmpty("description", spec.description),
      status: normalizeStatus(spec.status),
      owner: normalizeOwner(spec.owner) ?? null,
    }));

    if (validatedSpecs.length === 0) {
      return {
        tasks: [],
        result: {
          mappings: [],
        },
      };
    }

    this.#assertInTransaction("createTaskBatch");

    const TASK_COLS_PER_ROW = 8; // id, epic_id, title, description, status, owner, created_at, updated_at (version is literal 1)
    const WRITE_CHUNK_SIZE: number = Math.floor(SQLITE_MAX_VARIABLES / TASK_COLS_PER_ROW);
    const batchTimestamp: number = Date.now();

    const prepared: Array<{ id: string; now: number; spec: ValidatedTaskBatchSpec }> = validatedSpecs.map((spec) => ({
      id: randomUUID(),
      now: batchTimestamp,
      spec,
    }));

    for (let offset = 0; offset < prepared.length; offset += WRITE_CHUNK_SIZE) {
      const chunk = prepared.slice(offset, offset + WRITE_CHUNK_SIZE);
      const placeholders: string = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, 1)").join(", ");
      const params: Array<string | number | null> = [];
      for (const item of chunk) {
        params.push(item.id, epicId, item.spec.title, item.spec.description, item.spec.status, item.spec.owner, item.now, item.now);
      }
      this.#db
        .query(
          `INSERT INTO tasks (id, epic_id, title, description, status, owner, created_at, updated_at, version) VALUES ${placeholders};`,
        )
        .run(...params);
    }

    const allIds: string[] = prepared.map((p) => p.id);
    const fetchedRows: TaskRow[] = [];
    for (let offset = 0; offset < allIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = allIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");
      const chunkRows = this.#db
        .query(
          `SELECT id, epic_id, title, description, status, owner, created_at, updated_at, version FROM tasks WHERE id IN (${inPlaceholders});`,
        )
        .all(...chunkIds) as TaskRow[];
      fetchedRows.push(...chunkRows);
    }

    const rowById = new Map<string, TaskRow>(fetchedRows.map((row) => [row.id, row]));
    const tasks: TaskRecord[] = allIds.map((id) => {
      const row = rowById.get(id);
      if (!row) {
        throw new DomainError({ code: "not_found", message: `task not found: ${id}`, details: { entity: "task", id } });
      }
      return mapTask(row);
    });

    return {
      tasks,
      result: {
        mappings: tasks.map((task, index) => ({
          kind: "task",
          tempKey: validatedSpecs[index]?.tempKey ?? "",
          id: task.id,
        })),
      },
    };
  }

  listTasks(epicId?: string): readonly TaskRecord[] {
    if (epicId) {
      this.getEpicOrThrow(epicId);
      const rows = this.#db
        .query(
          "SELECT id, epic_id, title, description, status, owner, created_at, updated_at, version FROM tasks WHERE epic_id = ? ORDER BY created_at ASC, id ASC;",
        )
        .all(epicId) as TaskRow[];
      return rows.map(mapTask);
    }

    const rows = this.#db
      .query("SELECT id, epic_id, title, description, status, owner, created_at, updated_at, version FROM tasks ORDER BY created_at ASC, id ASC;")
      .all() as TaskRow[];
    return rows.map(mapTask);
  }

  getTask(id: string): TaskRecord | null {
    const row = this.#db
      .query("SELECT id, epic_id, title, description, status, owner, created_at, updated_at, version FROM tasks WHERE id = ?;")
      .get(id) as TaskRow | null;
    return row ? mapTask(row) : null;
  }

  getTaskOrThrow(id: string): TaskRecord {
    const task: TaskRecord | null = this.getTask(id);
    if (!task) {
      throw new DomainError({
        code: "not_found",
        message: `task not found: ${id}`,
        details: { entity: "task", id },
      });
    }

    return task;
  }

  updateTask(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): TaskRecord {
    this.#assertInTransaction("updateTask");
    const existing: TaskRecord = this.getTaskOrThrow(id);
    const nextTitle: string = input.title !== undefined ? assertNonEmpty("title", input.title) : existing.title;
    const nextDescription: string =
      input.description !== undefined ? assertNonEmpty("description", input.description) : existing.description;
    const nextStatus: string = input.status !== undefined ? assertNonEmpty("status", input.status) : existing.status;
    const nextOwner: string | null = input.owner !== undefined ? normalizeOwner(input.owner) ?? null : existing.owner;
    this.assertNoUnresolvedDependenciesForStatusTransition(id, "task", existing.status, nextStatus);
    const now: number = Date.now();

    this.#db
      .query("UPDATE tasks SET title = ?, description = ?, status = ?, owner = ?, updated_at = ?, version = version + 1 WHERE id = ?;")
      .run(nextTitle, nextDescription, nextStatus, nextOwner, now, id);

    return this.getTaskOrThrow(id);
  }

  deleteTask(id: string): void {
    this.#assertInTransaction("deleteTask");
    const normalizedTaskId: string = assertNonEmpty("id", id);
    this.getTaskOrThrow(normalizedTaskId);

    const plan = this.planTaskDeletion(normalizedTaskId);
    for (const dependencyIdChunk of chunkValues(
      plan.touchingDependencies.map((dependency) => dependency.id),
      SQLITE_MAX_VARIABLES,
    )) {
      const placeholders = dependencyIdChunk.map(() => "?").join(", ");
      this.#db.query(`DELETE FROM dependencies WHERE id IN (${placeholders});`).run(...dependencyIdChunk);
    }

    for (const subtaskIdChunk of chunkValues(plan.subtaskIds, SQLITE_MAX_VARIABLES)) {
      const placeholders = subtaskIdChunk.map(() => "?").join(", ");
      this.#db.query(`DELETE FROM subtasks WHERE id IN (${placeholders});`).run(...subtaskIdChunk);
    }

    this.#db.query("DELETE FROM tasks WHERE id = ?;").run(normalizedTaskId);
  }

  createSubtask(
    input: { taskId: string; title: string; description?: string | undefined; status?: string | undefined },
  ): SubtaskRecord {
    this.#assertInTransaction("createSubtask");
    const now: number = Date.now();
    const id: string = randomUUID();
    const taskId: string = assertNonEmpty("taskId", input.taskId);
    const title: string = assertNonEmpty("title", input.title);
    const description: string = normalizeSubtaskDescription(input.description);
    const status: string = normalizeStatus(input.status);

    this.getTaskOrThrow(taskId);

    this.#db
      .query(
        "INSERT INTO subtasks (id, task_id, title, description, status, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, 1);",
      )
      .run(id, taskId, title, description, status, now, now);

    return this.getSubtaskOrThrow(id);
  }

  createSubtaskBatch(input: { taskId: string; specs: readonly CompactSubtaskSpec[] }): CompactSubtaskBatchCreateResult {
    const defaultTaskId: string = assertNonEmpty("taskId", input.taskId);
    this.getTaskOrThrow(defaultTaskId);

    const validatedTaskIds = new Set<string>([defaultTaskId]);
    const validatedSpecs: ValidatedSubtaskBatchSpec[] = input.specs.map((spec) => {
      const taskId = spec.parent.kind === "id" ? assertNonEmpty("taskId", spec.parent.id) : defaultTaskId;
      if (!validatedTaskIds.has(taskId)) {
        this.getTaskOrThrow(taskId);
        validatedTaskIds.add(taskId);
      }

      return {
        tempKey: assertNonEmpty("tempKey", spec.tempKey),
        taskId,
        title: assertNonEmpty("title", spec.title),
        description: normalizeSubtaskDescription(spec.description),
        status: normalizeStatus(spec.status),
      };
    });

    if (validatedSpecs.length === 0) {
      return {
        subtasks: [],
        result: {
          mappings: [],
        },
      };
    }

    this.#assertInTransaction("createSubtaskBatch");

    const SUBTASK_COLS_PER_ROW = 7; // id, task_id, title, description, status, created_at, updated_at (version is literal 1)
    const WRITE_CHUNK_SIZE: number = Math.floor(SQLITE_MAX_VARIABLES / SUBTASK_COLS_PER_ROW);
    const batchTimestamp: number = Date.now();

    const prepared: Array<{ id: string; now: number; spec: ValidatedSubtaskBatchSpec }> = validatedSpecs.map((spec) => ({
      id: randomUUID(),
      now: batchTimestamp,
      spec,
    }));

    for (let offset = 0; offset < prepared.length; offset += WRITE_CHUNK_SIZE) {
      const chunk = prepared.slice(offset, offset + WRITE_CHUNK_SIZE);
      const placeholders: string = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, 1)").join(", ");
      const params: Array<string | number> = [];
      for (const item of chunk) {
        params.push(item.id, item.spec.taskId, item.spec.title, item.spec.description, item.spec.status, item.now, item.now);
      }
      this.#db
        .query(
          `INSERT INTO subtasks (id, task_id, title, description, status, created_at, updated_at, version) VALUES ${placeholders};`,
        )
        .run(...params);
    }

    const allIds: string[] = prepared.map((p) => p.id);
    const fetchedRows: SubtaskRow[] = [];
    for (let offset = 0; offset < allIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = allIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");
      const chunkRows = this.#db
        .query(
          `SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks WHERE id IN (${inPlaceholders});`,
        )
        .all(...chunkIds) as SubtaskRow[];
      fetchedRows.push(...chunkRows);
    }

    const rowById = new Map<string, SubtaskRow>(fetchedRows.map((row) => [row.id, row]));
    const subtasks: SubtaskRecord[] = allIds.map((id) => {
      const row = rowById.get(id);
      if (!row) {
        throw new DomainError({
          code: "not_found",
          message: `subtask not found: ${id}`,
          details: { entity: "subtask", id },
        });
      }
      return mapSubtask(row);
    });

    return {
      subtasks,
      result: {
        mappings: subtasks.map((subtask, index) => ({
          kind: "subtask",
          tempKey: validatedSpecs[index]?.tempKey ?? "",
          id: subtask.id,
        })),
      },
    };
  }

  expandEpic(input: {
    epicId: string;
    taskSpecs: readonly CompactTaskSpec[];
    subtaskSpecs: readonly CompactSubtaskSpec[];
    dependencySpecs: readonly CompactDependencySpec[];
  }): CompactEpicExpandResult {
    const createdTasks = this.createTaskBatch({
      epicId: input.epicId,
      specs: input.taskSpecs,
    });

    const resolvedSubtaskSpecs = this.#resolveEpicExpandSubtaskSpecs(input.subtaskSpecs, createdTasks.result.mappings);
    const createdSubtasks = resolvedSubtaskSpecs.length === 0
      ? { subtasks: [], result: { mappings: [] } }
      : this.createSubtaskBatch({
          taskId: resolvedSubtaskSpecs[0]?.parent.kind === "id" ? resolvedSubtaskSpecs[0].parent.id : "",
          specs: resolvedSubtaskSpecs,
        });

    const mappings = [...createdTasks.result.mappings, ...createdSubtasks.result.mappings];
    const resolvedDependencySpecs = this.#resolveEpicExpandDependencySpecs(input.dependencySpecs, mappings);
    const createdDependencies = resolvedDependencySpecs.length === 0
      ? { dependencies: [], result: { mappings: [] } }
      : this.addDependencyBatch({ specs: resolvedDependencySpecs });

    return {
      tasks: createdTasks.tasks,
      subtasks: createdSubtasks.subtasks,
      dependencies: createdDependencies.dependencies,
      result: {
        mappings,
        counts: {
          tasks: createdTasks.tasks.length,
          subtasks: createdSubtasks.subtasks.length,
          dependencies: createdDependencies.dependencies.length,
        },
      },
    };
  }

  listSubtasks(taskId?: string): readonly SubtaskRecord[] {
    if (taskId) {
      this.getTaskOrThrow(taskId);
      const rows = this.#db
        .query(
          "SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks WHERE task_id = ? ORDER BY created_at ASC, id ASC;",
        )
        .all(taskId) as SubtaskRow[];
      return rows.map(mapSubtask);
    }

    const rows = this.#db
      .query(
        "SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks ORDER BY created_at ASC, id ASC;",
      )
      .all() as SubtaskRow[];
    return rows.map(mapSubtask);
  }

  getOpenSubtasks(taskId: string): readonly SubtaskRecord[] {
    this.getTaskOrThrow(taskId);
    const rows = this.#db
      .query(
        "SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks WHERE task_id = ? AND status != 'done' ORDER BY created_at ASC, id ASC;",
      )
      .all(taskId) as SubtaskRow[];
    return rows.map(mapSubtask);
  }

  getSubtask(id: string): SubtaskRecord | null {
    const row = this.#db
      .query("SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks WHERE id = ?;")
      .get(id) as SubtaskRow | null;
    return row ? mapSubtask(row) : null;
  }

  getSubtaskOrThrow(id: string): SubtaskRecord {
    const subtask: SubtaskRecord | null = this.getSubtask(id);
    if (!subtask) {
      throw new DomainError({
        code: "not_found",
        message: `subtask not found: ${id}`,
        details: { entity: "subtask", id },
      });
    }

    return subtask;
  }

  updateSubtask(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): SubtaskRecord {
    this.#assertInTransaction("updateSubtask");
    const existing: SubtaskRecord = this.getSubtaskOrThrow(id);
    const nextTitle: string = input.title !== undefined ? assertNonEmpty("title", input.title) : existing.title;
    const nextDescription: string =
      input.description !== undefined ? normalizeSubtaskDescription(input.description) : existing.description;
    const nextStatus: string = input.status !== undefined ? assertNonEmpty("status", input.status) : existing.status;
    const nextOwner: string | null = input.owner !== undefined ? normalizeOwner(input.owner) ?? null : existing.owner;
    this.assertNoUnresolvedDependenciesForStatusTransition(id, "subtask", existing.status, nextStatus);
    const now: number = Date.now();

    this.#db
      .query("UPDATE subtasks SET title = ?, description = ?, status = ?, owner = ?, updated_at = ?, version = version + 1 WHERE id = ?;")
      .run(nextTitle, nextDescription, nextStatus, nextOwner, now, id);

    return this.getSubtaskOrThrow(id);
  }

  deleteSubtask(id: string): void {
    this.#assertInTransaction("deleteSubtask");
    this.getSubtaskOrThrow(id);
    this.#db.query("DELETE FROM dependencies WHERE source_id = ? OR depends_on_id = ?;").run(id, id);
    this.#db.query("DELETE FROM subtasks WHERE id = ?;").run(id);
  }

  listDependenciesTouchingNode(nodeId: string): readonly DependencyRecord[] {
    const normalizedNodeId: string = assertNonEmpty("nodeId", nodeId);
    this.resolveNodeKind(normalizedNodeId);

    const rows = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE source_id = ? OR depends_on_id = ? ORDER BY created_at ASC, id ASC;",
      )
      .all(normalizedNodeId, normalizedNodeId) as DependencyRow[];

    return rows.map(mapDependency);
  }

  /**
   * Multi-node variant of {@link listDependenciesTouchingNode}. Returns every
   * dependency row whose `source_id` OR `depends_on_id` is in the supplied
   * set, deduped and ordered by (created_at, id).
   *
   * Used by epic-cascade delete to gather touching dependencies for the
   * union of an epic's tasks and subtasks in a single chunked query rather
   * than N per-node calls. Mirrors `planTaskDeletion`'s SQL shape.
   *
   * Callers do NOT need to pre-validate node existence — orphaned dep rows
   * are surfaced as-is so the caller can clean them up. An empty input
   * returns an empty array without touching the database.
   */
  listDependenciesTouchingNodes(nodeIds: readonly string[]): readonly DependencyRecord[] {
    if (nodeIds.length === 0) {
      return [];
    }
    const normalizedIds: string[] = nodeIds.map((nodeId) => assertNonEmpty("nodeId", nodeId));
    const dependencyRows: DependencyRow[] = [];
    const nodeIdChunks = chunkValues(normalizedIds, Math.floor(SQLITE_MAX_VARIABLES / 2));
    for (const nodeIdChunk of nodeIdChunks) {
      const placeholders = nodeIdChunk.map(() => "?").join(", ");
      const rows = this.#db
        .query(
          `SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at
           FROM dependencies
           WHERE source_id IN (${placeholders}) OR depends_on_id IN (${placeholders})
           ORDER BY created_at ASC, id ASC;`,
        )
        .all(...nodeIdChunk, ...nodeIdChunk) as DependencyRow[];
      dependencyRows.push(...rows);
    }

    return [...new Map(dependencyRows.map((row) => [row.id, row])).values()]
      .sort((left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id))
      .map(mapDependency);
  }

  planTaskDeletion(taskId: string): TaskDeletionPlan {
    const normalizedTaskId: string = assertNonEmpty("taskId", taskId);
    this.getTaskOrThrow(normalizedTaskId);

    const subtaskRows = this.#db
      .query("SELECT id FROM subtasks WHERE task_id = ? ORDER BY created_at ASC, id ASC;")
      .all(normalizedTaskId) as Array<{ id: string }>;
    const subtaskIds: string[] = subtaskRows.map((row) => row.id);
    const nodeIds: string[] = [normalizedTaskId, ...subtaskIds];
    const dependencyRows: DependencyRow[] = [];
    const nodeIdChunks = chunkValues(nodeIds, Math.floor(SQLITE_MAX_VARIABLES / 2));
    for (const nodeIdChunk of nodeIdChunks) {
      const placeholders = nodeIdChunk.map(() => "?").join(", ");
      const rows = this.#db
        .query(
          `SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at
           FROM dependencies
           WHERE source_id IN (${placeholders}) OR depends_on_id IN (${placeholders})
           ORDER BY created_at ASC, id ASC;`,
        )
        .all(...nodeIdChunk, ...nodeIdChunk) as DependencyRow[];
      dependencyRows.push(...rows);
    }

    const rows: DependencyRow[] = [...new Map(dependencyRows.map((row) => [row.id, row])).values()].sort(
      (left, right) => left.created_at - right.created_at || left.id.localeCompare(right.id),
    );

    return {
      subtaskIds,
      touchingDependencies: rows.map(mapDependency),
    };
  }

  buildEpicTree(epicId: string): EpicTree {
    const epic: EpicRecord = this.getEpicOrThrow(epicId);
    const tasks: readonly TaskRecord[] = this.listTasks(epicId);
    const taskIds = new Set(tasks.map((task) => task.id));
    const subtasks = this.#db
      .query(
        "SELECT id, task_id, title, description, status, owner, created_at, updated_at, version FROM subtasks WHERE task_id IN (SELECT id FROM tasks WHERE epic_id = ?) ORDER BY created_at ASC, id ASC;",
      )
      .all(epicId) as SubtaskRow[];

    const subtasksByTask = new Map<string, SubtaskRecord[]>();
    for (const row of subtasks) {
      if (!taskIds.has(row.task_id)) {
        continue;
      }
      const mapped: SubtaskRecord = mapSubtask(row);
      const existing = subtasksByTask.get(mapped.taskId) ?? [];
      existing.push(mapped);
      subtasksByTask.set(mapped.taskId, existing);
    }

    return {
      id: epic.id,
      title: epic.title,
      status: epic.status,
      tasks: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        owner: task.owner,
        subtasks: (subtasksByTask.get(task.id) ?? []).map((subtask) => ({
          id: subtask.id,
          title: subtask.title,
          status: subtask.status,
        })),
      })),
    };
  }

  buildTaskTreeDetailed(taskId: string): TaskTreeDetailed {
    const task: TaskRecord = this.getTaskOrThrow(taskId);
    const subtasks: readonly SubtaskRecord[] = this.listSubtasksByTaskIds([task.id]).get(task.id) ?? [];

    return {
      id: task.id,
      epicId: task.epicId,
      title: task.title,
      description: task.description,
      status: task.status,
      owner: task.owner,
      subtasks: subtasks.map((subtask) => ({
        id: subtask.id,
        taskId: subtask.taskId,
        title: subtask.title,
        description: subtask.description,
        status: subtask.status,
      })),
    };
  }

  buildEpicTreeDetailed(epicId: string): EpicTreeDetailed {
    const epic: EpicRecord = this.getEpicOrThrow(epicId);
    const tasks: readonly TaskRecord[] = this.listTasks(epic.id);
    const subtasksByTaskId = this.listSubtasksByTaskIds(tasks.map((task) => task.id));

    return {
      id: epic.id,
      title: epic.title,
      description: epic.description,
      status: epic.status,
      tasks: tasks.map((task) => ({
        id: task.id,
        epicId: task.epicId,
        title: task.title,
        description: task.description,
        status: task.status,
        owner: task.owner,
        subtasks: (subtasksByTaskId.get(task.id) ?? []).map((subtask) => ({
          id: subtask.id,
          taskId: subtask.taskId,
          title: subtask.title,
          description: subtask.description,
          status: subtask.status,
        })),
      })),
    };
  }

  planStatusCascade(rootKind: StatusCascadeRootKind, rootId: string, targetStatus: string): StatusCascadePlan {
    return planStatusCascadeImpl(
      {
        buildEpicTreeDetailed: (id) => this.buildEpicTreeDetailed(id),
        buildTaskTreeDetailed: (id) => this.buildTaskTreeDetailed(id),
        listDependenciesBySourceIds: (ids) => this.listDependenciesBySourceIds(ids),
        loadDependencyTargetStatuses: (ids) => loadCascadeDependencyTargetStatuses(this.#db, ids),
      },
      rootKind,
      rootId,
      targetStatus,
    );
  }

  collectEpicSearchScope(epicId: string): readonly SearchNode[] {
    const tree = this.buildEpicTreeDetailed(epicId);

    return [
      {
        kind: "epic",
        id: tree.id,
        title: tree.title,
        description: tree.description,
      },
      ...tree.tasks.flatMap((task) => [
        {
          kind: "task" as const,
          id: task.id,
          title: task.title,
          description: task.description,
        },
        ...task.subtasks.map((subtask) => ({
          kind: "subtask" as const,
          id: subtask.id,
          title: subtask.title,
          description: subtask.description,
        })),
      ]),
    ];
  }

  collectTaskSearchScope(taskId: string): readonly SearchNode[] {
    const tree = this.buildTaskTreeDetailed(taskId);

    return [
      {
        kind: "task",
        id: tree.id,
        title: tree.title,
        description: tree.description,
      },
      ...tree.subtasks.map((subtask) => ({
        kind: "subtask" as const,
        id: subtask.id,
        title: subtask.title,
        description: subtask.description,
      })),
    ];
  }

  collectSubtaskSearchScope(subtaskId: string): readonly SearchNode[] {
    const subtask = this.getSubtaskOrThrow(subtaskId);

    return [
      {
        kind: "subtask",
        id: subtask.id,
        title: subtask.title,
        description: subtask.description,
      },
    ];
  }

  searchEpicScope(epicId: string, searchText: string, fields: readonly SearchField[]): { readonly matches: readonly SearchEntityMatch[]; readonly summary: SearchSummary } {
    const matches = this.collectSearchMatches(this.collectEpicSearchScope(epicId), searchText, fields);
    return {
      matches,
      summary: summarizeMatches(matches),
    };
  }

  searchTaskScope(taskId: string, searchText: string, fields: readonly SearchField[]): { readonly matches: readonly SearchEntityMatch[]; readonly summary: SearchSummary } {
    const matches = this.collectSearchMatches(this.collectTaskSearchScope(taskId), searchText, fields);
    return {
      matches,
      summary: summarizeMatches(matches),
    };
  }

  searchSubtaskScope(subtaskId: string, searchText: string, fields: readonly SearchField[]): { readonly matches: readonly SearchEntityMatch[]; readonly summary: SearchSummary } {
    const matches = this.collectSearchMatches(this.collectSubtaskSearchScope(subtaskId), searchText, fields);
    return {
      matches,
      summary: summarizeMatches(matches),
    };
  }

  resolveNodeKind(id: string): "task" | "subtask" {
    const task = this.getTask(id);
    if (task) {
      return "task";
    }

    const subtask = this.getSubtask(id);
    if (subtask) {
      return "subtask";
    }

    throw new DomainError({
      code: "not_found",
      message: `node not found: ${id}`,
      details: { id, expectedKinds: ["task", "subtask"] },
    });
  }

  addDependency(sourceId: string, dependsOnId: string): DependencyRecord {
    this.#assertInTransaction("addDependency");
    const normalizedSourceId: string = assertNonEmpty("sourceId", sourceId);
    const normalizedDependsOnId: string = assertNonEmpty("dependsOnId", dependsOnId);

    if (normalizedSourceId === normalizedDependsOnId) {
      throw new DomainError({
        code: "invalid_dependency",
        message: "dependency cycle detected",
        details: { sourceId: normalizedSourceId, dependsOnId: normalizedDependsOnId },
      });
    }

    const sourceKind = this.resolveNodeKind(normalizedSourceId);
    const dependsOnKind = this.resolveNodeKind(normalizedDependsOnId);

    const existing = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE source_id = ? AND depends_on_id = ?;",
      )
      .get(normalizedSourceId, normalizedDependsOnId) as DependencyRow | null;

    if (existing) {
      return mapDependency(existing);
    }

    if (this.wouldCreateCycle(normalizedSourceId, normalizedDependsOnId)) {
      throw new DomainError({
        code: "invalid_dependency",
        message: "dependency cycle detected",
        details: { sourceId: normalizedSourceId, dependsOnId: normalizedDependsOnId },
      });
    }

    const id: string = randomUUID();
    const now: number = Date.now();

    this.#db
      .query(
        "INSERT INTO dependencies (id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, 1);",
      )
      .run(id, normalizedSourceId, sourceKind, normalizedDependsOnId, dependsOnKind, now, now);

    return this.getDependencyOrThrow(id);
  }

  addDependencyBatch(input: { specs: readonly CompactDependencySpec[] }): CompactDependencyBatchAddResult {
    this.#assertInTransaction("addDependencyBatch");
    const resolutions = input.specs.map((spec, index) => this.#resolveDependencyBatchSpec(index, spec));
    const resolvedSpecs = resolutions.flatMap((resolution) => (resolution.spec === undefined ? [] : [resolution.spec]));
    const issues = resolutions.flatMap((resolution) => resolution.issues).concat(this.#collectDependencyBatchIssues(resolvedSpecs));
    if (issues.length > 0) {
      const orderedIssues = issues.sort((left, right) => left.index - right.index || left.type.localeCompare(right.type));
      const firstIssue = orderedIssues[0] ?? null;
      throw new DomainError({
        code: "invalid_dependency",
        message:
          firstIssue?.type === "missing_id"
            ? "dependency batch contains missing ids"
            : firstIssue?.type === "duplicate"
              ? "dependency batch contains duplicate edges"
              : "dependency batch contains cycles",
        details: {
          issues: orderedIssues,
          firstIssue,
        },
      });
    }

    // Batch-fetch all existing edges with a single prepared statement instead
    // of one #getDependencyByEdge call per spec (eliminates N+1 pattern).
    const edgeLookupStmt = this.#db.query(
      "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE source_id = ? AND depends_on_id = ?;",
    );
    const existingEdgeMap = new Map<string, DependencyRecord>();
    for (const spec of resolvedSpecs) {
      const edgeKey = `${spec.sourceId}\0${spec.dependsOnId}`;
      if (!existingEdgeMap.has(edgeKey)) {
        const row = edgeLookupStmt.get(spec.sourceId, spec.dependsOnId) as DependencyRow | null;
        if (row) {
          existingEdgeMap.set(edgeKey, mapDependency(row));
        }
      }
    }

    const dependencies: DependencyRecord[] = [];
    const newRows: Array<{
      id: string;
      sourceId: string;
      sourceKind: string;
      dependsOnId: string;
      dependsOnKind: string;
    }> = [];
    const batchNow: number = Date.now();

    for (const spec of resolvedSpecs) {
      const edgeKey = `${spec.sourceId}\0${spec.dependsOnId}`;
      const existing = existingEdgeMap.get(edgeKey);
      if (existing) {
        dependencies.push(existing);
        continue;
      }

      newRows.push({
        id: randomUUID(),
        sourceId: spec.sourceId,
        sourceKind: spec.sourceKind,
        dependsOnId: spec.dependsOnId,
        dependsOnKind: spec.dependsOnKind,
      });
    }

    // Chunked multi-row INSERT. Each row binds 7 parameters (the trailing
    // `version` literal stays in the VALUES tuple to mirror the createTaskBatch
    // shape). Cap the chunk size by the global SQLite bound-parameter limit so
    // a 200-edge batch produces ~ceil(200/142) = 2 statements rather than 200.
    // Per-edge canonical `dependency.added` events are still emitted upstream
    // (mutation-service) — this only collapses the SQL writes, never the
    // event-row contract.
    const DEP_COLS_PER_ROW = 7; // id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at (version is literal 1)
    const WRITE_CHUNK_SIZE: number = Math.floor(SQLITE_MAX_VARIABLES / DEP_COLS_PER_ROW);
    const newIds: string[] = newRows.map((row) => row.id);

    for (let offset = 0; offset < newRows.length; offset += WRITE_CHUNK_SIZE) {
      const chunk = newRows.slice(offset, offset + WRITE_CHUNK_SIZE);
      const placeholders: string = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, 1)").join(", ");
      const params: Array<string | number> = [];
      for (const row of chunk) {
        params.push(row.id, row.sourceId, row.sourceKind, row.dependsOnId, row.dependsOnKind, batchNow, batchNow);
      }
      this.#db
        .query(
          `INSERT INTO dependencies (id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at, version) VALUES ${placeholders};`,
        )
        .run(...params);
    }

    // Batch-fetch all newly inserted dependencies instead of one getDependencyOrThrow per row.
    for (let offset = 0; offset < newIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = newIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");
      const rows = this.#db
        .query(
          `SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE id IN (${inPlaceholders});`,
        )
        .all(...chunkIds) as DependencyRow[];
      const rowMap = new Map(rows.map((row) => [row.id, row]));
      for (const id of chunkIds) {
        const row = rowMap.get(id);
        if (!row) {
          throw new DomainError({ code: "not_found", message: `dependency not found: ${id}`, details: { entity: "dependency", id } });
        }
        dependencies.push(mapDependency(row));
      }
    }

    return {
      dependencies,
      result: { mappings: [] },
    };
  }

  removeDependency(sourceId: string, dependsOnId: string): number {
    this.#assertInTransaction("removeDependency");
    const normalizedSourceId: string = assertNonEmpty("sourceId", sourceId);
    const normalizedDependsOnId: string = assertNonEmpty("dependsOnId", dependsOnId);
    const result = this.#db
      .query("DELETE FROM dependencies WHERE source_id = ? AND depends_on_id = ?;")
      .run(normalizedSourceId, normalizedDependsOnId);

    return result.changes;
  }

  /**
   * Bulk delete dependency rows by primary key, chunked to respect
   * {@link SQLITE_MAX_VARIABLES}. Used by the epic-cascade deletion path:
   * SQLite ON DELETE CASCADE covers tasks/subtasks but NOT the dependencies
   * table (no FK exists) — without this, dep rows touching cascaded
   * tasks/subtasks are left orphaned after `deleteEpic`.
   *
   * Returns the total number of rows actually deleted across all chunks.
   * Empty input is a no-op and returns 0 without touching the database.
   */
  removeDependenciesByIds(ids: readonly string[]): number {
    if (ids.length === 0) {
      return 0;
    }
    this.#assertInTransaction("removeDependenciesByIds");
    const normalized: string[] = ids.map((id) => assertNonEmpty("id", id));
    let totalChanges = 0;
    for (const chunk of chunkValues(normalized, SQLITE_MAX_VARIABLES)) {
      const placeholders = chunk.map(() => "?").join(", ");
      const result = this.#db
        .query(`DELETE FROM dependencies WHERE id IN (${placeholders});`)
        .run(...chunk);
      totalChanges += result.changes;
    }
    return totalChanges;
  }

  getDependency(id: string): DependencyRecord | null {
    const row = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE id = ?;",
      )
      .get(id) as DependencyRow | null;
    return row ? mapDependency(row) : null;
  }

  listDependencies(sourceId: string): readonly DependencyRecord[] {
    const normalizedSourceId: string = assertNonEmpty("sourceId", sourceId);
    this.resolveNodeKind(normalizedSourceId);

    const rows = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE source_id = ? ORDER BY created_at ASC, id ASC;",
      )
      .all(normalizedSourceId) as DependencyRow[];

    return rows.map(mapDependency);
  }

  listDependenciesBySourceIds(sourceIds: readonly string[]): Map<string, readonly DependencyRecord[]> {
    const dependencyMap = new Map<string, DependencyRecord[]>();

    if (sourceIds.length === 0) {
      return dependencyMap;
    }

    const normalizedIds = sourceIds.map((sourceId) => assertNonEmpty("sourceId", sourceId));
    for (const sourceId of normalizedIds) {
      this.resolveNodeKind(sourceId);
      dependencyMap.set(sourceId, []);
    }

    for (let offset = 0; offset < normalizedIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = normalizedIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");
      const rows = this.#db
        .query(
          `SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at
           FROM dependencies
           WHERE source_id IN (${inPlaceholders})
           ORDER BY created_at ASC, id ASC;`,
        )
        .all(...chunkIds) as DependencyRow[];

      for (const row of rows) {
        const existing = dependencyMap.get(row.source_id) ?? [];
        existing.push(mapDependency(row));
        dependencyMap.set(row.source_id, existing);
      }
    }

    return dependencyMap;
  }

  listSubtasksByTaskIds(taskIds: readonly string[]): Map<string, readonly SubtaskRecord[]> {
    const subtaskMap = new Map<string, SubtaskRecord[]>();

    if (taskIds.length === 0) {
      return subtaskMap;
    }

    const normalizedIds = taskIds.map((taskId) => assertNonEmpty("taskId", taskId));
    for (const taskId of normalizedIds) {
      this.getTaskOrThrow(taskId);
      subtaskMap.set(taskId, []);
    }

    for (let offset = 0; offset < normalizedIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = normalizedIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");
      const rows = this.#db
        .query(
          `SELECT id, task_id, title, description, status, owner, created_at, updated_at, version
           FROM subtasks
           WHERE task_id IN (${inPlaceholders})
           ORDER BY created_at ASC, id ASC;`,
        )
        .all(...chunkIds) as SubtaskRow[];

      for (const row of rows) {
        const existing = subtaskMap.get(row.task_id) ?? [];
        existing.push(mapSubtask(row));
        subtaskMap.set(row.task_id, existing);
      }
    }

    return subtaskMap;
  }

  /**
   * Resolves dependency statuses for multiple tasks using chunked
   * WHERE source_id IN (?...) queries — the same pattern as
   * #collectStatusCascadeBlockers.  This reduces N queries to
   * ceil(N/999), eliminating the previous per-ID N+1 loop.
   */
  batchResolveDependencyStatuses(
    taskIds: readonly string[],
  ): Map<string, ResolvedPrerequisites> {
    type DepStatusRow = {
      source_id: string;
      depends_on_id: string;
      depends_on_kind: "task" | "subtask";
      dep_status: string | null;
    };

    const result = new Map<string, ResolvedPrerequisites>();

    if (taskIds.length === 0) {
      return result;
    }

    // Pre-populate so every requested ID has an entry, even with no deps.
    for (const taskId of taskIds) {
      result.set(taskId, { totalDependencies: 0, completedIds: [], blockers: [] });
    }

    // Batch-fetch all dependency rows with their target statuses using chunked
    // IN queries with JOINs.  ceil(N/999) queries instead of N.
    for (let offset = 0; offset < taskIds.length; offset += SQLITE_MAX_VARIABLES) {
      const chunkIds = taskIds.slice(offset, offset + SQLITE_MAX_VARIABLES);
      const inPlaceholders: string = chunkIds.map(() => "?").join(", ");

      const rows = this.#db
        .query(
          `SELECT d.source_id, d.depends_on_id, d.depends_on_kind,
                  COALESCE(t.status, s.status) AS dep_status
           FROM dependencies d
           LEFT JOIN tasks t ON d.depends_on_kind = 'task' AND d.depends_on_id = t.id
           LEFT JOIN subtasks s ON d.depends_on_kind = 'subtask' AND d.depends_on_id = s.id
           WHERE d.source_id IN (${inPlaceholders})
           ORDER BY d.created_at ASC, d.id ASC;`,
        )
        .all(...chunkIds) as DepStatusRow[];

      for (const row of rows) {
        const entry = result.get(row.source_id);
        if (entry === undefined) {
          continue;
        }

        entry.totalDependencies += 1;

        // Skip orphaned dependency rows (target deleted).
        if (row.dep_status === null) {
          continue;
        }

        if (row.dep_status === "done") {
          entry.completedIds.push(row.depends_on_id);
        } else {
          entry.blockers.push({
            id: row.depends_on_id,
            kind: row.depends_on_kind,
            status: row.dep_status,
          });
        }
      }
    }

    return result;
  }

  /** A blocked planning item may never have been claimed. Read its recorded execution states. */
  previouslyStartedNodes(ids: readonly string[]): Set<string> {
    const started = new Set<string>();
    for (const chunk of chunkValues(ids, SQLITE_MAX_VARIABLES)) {
      const placeholders = chunk.map(() => "?").join(",");
      for (const table of ["events", "event_archive"] as const) {
        const rows = this.#db.query<{ entity_id: string }, string[]>(`
          SELECT DISTINCT entity_id FROM ${table}
          WHERE entity_kind IN ('task', 'subtask') AND entity_id IN (${placeholders})
            AND operation IN ('task.created', 'task.updated', 'subtask.created', 'subtask.updated')
            AND json_valid(payload) AND json_extract(payload, '$.fields.status') IN ('in_progress', 'done')
        `).all(...chunk);
        for (const row of rows) started.add(row.entity_id);
      }
    }
    return started;
  }

  listReverseDependencies(nodeId: string): readonly ReverseDependencyNode[] {
    const normalizedNodeId: string = assertNonEmpty("nodeId", nodeId);
    this.resolveNodeKind(normalizedNodeId);

    const rows = this.#db
      .query(
        `
        WITH RECURSIVE reverse_paths(node_id, node_kind, distance, visited) AS (
          SELECT d.source_id, d.source_kind, 1, ',' || d.source_id || ','
          FROM dependencies d
          WHERE d.depends_on_id = ?
          UNION ALL
          SELECT d.source_id, d.source_kind, rp.distance + 1, rp.visited || d.source_id || ','
          FROM dependencies d
          INNER JOIN reverse_paths rp ON d.depends_on_id = rp.node_id
          WHERE instr(rp.visited, ',' || d.source_id || ',') = 0
        )
        SELECT node_id, node_kind, MIN(distance) AS min_distance
        FROM reverse_paths
        GROUP BY node_id, node_kind
        ORDER BY min_distance ASC, node_kind ASC, node_id ASC;
        `,
      )
      .all(normalizedNodeId) as ReverseDependencyRow[];

    return rows.map((row) => ({
      id: row.node_id,
      kind: row.node_kind,
      distance: row.min_distance,
      isDirect: row.min_distance === 1,
    }));
  }

  private getDependencyOrThrow(id: string): DependencyRecord {
    const row = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE id = ?;",
      )
      .get(id) as DependencyRow | null;

    if (!row) {
      throw new DomainError({
        code: "not_found",
        message: `dependency not found: ${id}`,
        details: { entity: "dependency", id },
      });
    }

    return mapDependency(row);
  }

  #getDependencyByEdge(sourceId: string, dependsOnId: string): DependencyRecord | null {
    const row = this.#db
      .query(
        "SELECT id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at FROM dependencies WHERE source_id = ? AND depends_on_id = ?;",
      )
      .get(sourceId, dependsOnId) as DependencyRow | null;

    return row ? mapDependency(row) : null;
  }

  #resolveDependencyBatchSpec(index: number, spec: CompactDependencySpec): DependencyBatchResolution {
    return resolveDependencyBatchSpecFn(index, spec, this.#makeBatchValidationReader());
  }

  #resolveEpicExpandSubtaskSpecs(
    specs: readonly CompactSubtaskSpec[],
    mappings: readonly { tempKey: string; id: string; kind: "task" | "subtask" }[],
  ): CompactSubtaskSpec[] {
    return resolveEpicExpandSubtaskSpecsFn(specs, mappings, this.#makeBatchValidationReader());
  }

  #resolveEpicExpandDependencySpecs(
    specs: readonly CompactDependencySpec[],
    mappings: readonly { tempKey: string; id: string; kind: "task" | "subtask" }[],
  ): CompactDependencySpec[] {
    return resolveEpicExpandDependencySpecsFn(specs, mappings, this.#makeBatchValidationReader());
  }

  #collectDependencyBatchIssues(specs: readonly ResolvedDependencyBatchSpec[]): DependencyBatchValidationIssue[] {
    return collectDependencyBatchIssuesFn(specs, this.#makeBatchValidationReader());
  }

  private collectSearchMatches(
    nodes: readonly SearchNode[],
    searchText: string,
    fields: readonly SearchField[],
  ): readonly SearchEntityMatch[] {
    return collectSearchMatches(nodes, searchText, fields);
  }

  private wouldCreateCycle(sourceId: string, dependsOnId: string): boolean {
    const row = this.#db
      .query(
        `
        WITH RECURSIVE reachable(id) AS (
          SELECT ?
          UNION
          SELECT d.depends_on_id
          FROM dependencies d
          INNER JOIN reachable r ON d.source_id = r.id
        )
        SELECT 1 AS has_cycle
        FROM reachable
        WHERE id = ?
        LIMIT 1;
        `,
      )
      .get(dependsOnId, sourceId) as { has_cycle: number } | null;

    return row !== null;
  }

  assertNoUnresolvedDependenciesForStatusTransition(
    id: string,
    kind: DependencyNodeKind,
    existingStatus: string,
    nextStatus: string,
  ): void {
    if (existingStatus === nextStatus) {
      return;
    }

    if (!DEPENDENCY_GATED_STATUSES.has(nextStatus)) {
      return;
    }

    const unresolvedDependencies = this.listUnresolvedDependencyBlockers(id);
    if (unresolvedDependencies.length === 0) {
      return;
    }
    // Reopening rolls back a pilot verdict, even if its producer was reopened first.
    if (kind === "task" && existingStatus === "done" && nextStatus === "in_progress" &&
        this.#db.query(`SELECT 1 FROM tasks t JOIN pilot_epics p ON p.epic_id=t.epic_id
          JOIN pilot_write_scope s ON s.id=1 WHERE t.id=?`).get(id)) return;

    throw new DomainError({
      code: "dependency_blocked",
      message: `${kind} cannot transition to ${nextStatus} while dependencies are unresolved`,
      details: {
        entity: kind,
        id,
        status: nextStatus,
        unresolvedDependencyCount: unresolvedDependencies.length,
        unresolvedDependencyIds: unresolvedDependencies.map((dependency) => dependency.id),
        unresolvedDependencies,
      },
    });
  }

  private listUnresolvedDependencyBlockers(sourceId: string): readonly UnresolvedDependencyBlocker[] {
    const dependencies = this.listDependencies(sourceId);
    const unresolved: UnresolvedDependencyBlocker[] = [];

    for (const dependency of dependencies) {
      const dependencyNode =
        dependency.dependsOnKind === "task"
          ? this.getTask(dependency.dependsOnId)
          : this.getSubtask(dependency.dependsOnId);

      // Skip orphaned dependency rows where the referenced node no longer exists.
      if (!dependencyNode) {
        continue;
      }

      if (dependencyNode.status === "done") {
        continue;
      }

      unresolved.push({
        id: dependency.dependsOnId,
        kind: dependency.dependsOnKind,
        status: dependencyNode.status,
      });
    }

    return unresolved;
  }
}

export function parseNodeKind(kind: string): NodeKind {
  if (kind === "epic" || kind === "task" || kind === "subtask") {
    return kind;
  }

  throw new DomainError({
    code: "invalid_input",
    message: `unsupported node kind: ${kind}`,
    details: { kind },
  });
}
