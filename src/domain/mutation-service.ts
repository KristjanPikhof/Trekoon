import { createHash } from "node:crypto";

import { type Database } from "bun:sqlite";

import { boardPilotState } from "../pilot/workflow";
import { pilotReadiness, resolveIdeaSources, type IdeaSelection, type PilotPlan, type PilotPlanInput } from "../planning/pilot-plan";
import { withPilotWrite } from "../storage/pilot-guards";
import { enrollPilotPlan } from "../storage/pilot-plan";
import { writeTransaction } from "../storage/database";
import { appendEventWithGitContext, withTransactionEventContext } from "../sync/event-writes";
import { resolveGitContext } from "../sync/git-context";
import { applyIdeaArchive, assessIdeaCoverage, linkIdeasToEpic, listIdeas, type EpicArchiveAssessment } from "./ideas";
import { ENTITY_OPERATIONS } from "./mutation-operations";
import { TrackerDomain, validateStatusTransition } from "./tracker-domain";
import {
  type CompactEpicCreateResult,
  type CompactDependencySpec,
  type CompactSubtaskSpec,
  type CompactTaskSpec,
  type DependencyRecord,
  type EpicRecord,
  type StatusCascadeBlocker,
  type StatusCascadePlan,
  type SubtaskRecord,
  type TaskRecord,
  DomainError,
  VALID_STATUSES,
} from "./types";
import { assertNonEmpty, normalizeOwner } from "./validation";

interface EpicGraphInput {
  pilot?: PilotPlanInput | undefined;
  title: string;
  description: string;
  status?: string | undefined;
  taskSpecs: readonly CompactTaskSpec[];
  subtaskSpecs: readonly CompactSubtaskSpec[];
  dependencySpecs: readonly CompactDependencySpec[];
}

interface CreatedEpicGraph extends CompactEpicCreateResult {
  readonly pilot?: PilotPlan;
}

/**
 * Thrown by the *WithIfMatch CAS variants when the supplied `If-Match`
 * version token does not match the row currently in the database.
 *
 * The error is **not** a `DomainError` so the generic `toBoardRouteError`
 * fall-through doesn't accidentally surface it as a 400 — route handlers
 * catch it explicitly and emit the canonical 409 `precondition_failed`
 * payload (with `currentVersion` fetched inside the same transaction
 * that observed the mismatch).
 */
export class PreconditionFailedError extends Error {
  readonly entityKind: "epic" | "task" | "subtask";
  readonly entityId: string;
  readonly currentVersion: number;
  readonly providedVersion: number;

  constructor(input: {
    entityKind: "epic" | "task" | "subtask";
    entityId: string;
    currentVersion: number;
    providedVersion: number;
  }) {
    super("If-Match version does not match current version");
    this.name = "PreconditionFailedError";
    this.entityKind = input.entityKind;
    this.entityId = input.entityId;
    this.currentVersion = input.currentVersion;
    this.providedVersion = input.providedVersion;
  }
}

interface ArchivePreview extends EpicArchiveAssessment {
  epicId: string;
  version: number;
  fingerprint: string;
}

interface AtomicIdempotencyClaim {
  readonly scope: "epic_archive" | "task_status" | "subtask" | "dependency" | "deleted_subtask" | "deleted_dependency";
  readonly idempotencyKey: string;
  readonly requestFingerprint: string;
  readonly conflictMessage: string;
}

interface AtomicIdempotencyReplayResult {
  readonly state: "replay";
  readonly status: number;
  readonly responseData: Record<string, unknown>;
}

interface AtomicIdempotencyCompletedResult {
  readonly state: "completed";
  readonly status: number;
  readonly responseData: Record<string, unknown>;
}

type AtomicIdempotentMutationResult =
  | AtomicIdempotencyReplayResult
  | AtomicIdempotencyCompletedResult;

const BOARD_IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// Throttle window for idempotency-key garbage collection. The previous
// implementation ran a DELETE on every claim which wasted IO under bursts
// (System Hardening 0.4.2, finding 27). Keys live for
// BOARD_IDEMPOTENCY_RETENTION_MS (7 days), so a once-per-minute sweep more
// than keeps up with expiration.
const BOARD_IDEMPOTENCY_PRUNE_INTERVAL_MS = 60 * 1000;

const idempotencyPruneByDatabase = new Map<string, number>();
let memoryDatabasePruneKeys = new WeakMap<Database, string>();
let nextMemoryDatabasePruneId = 0;

class DryRunRollback extends Error {
  readonly result: CompactEpicCreateResult;

  constructor(result: CompactEpicCreateResult) {
    super("dry-run rollback");
    this.name = "DryRunRollback";
    this.result = result;
  }
}

/**
 * Test hook: resets the module-level prune throttle so a fresh test run
 * always observes the first call as un-throttled. Production code paths
 * never invoke this.
 */
export function __resetIdempotencyPruneThrottleForTests(): void {
  idempotencyPruneByDatabase.clear();
  memoryDatabasePruneKeys = new WeakMap<Database, string>();
  nextMemoryDatabasePruneId = 0;
}

function idempotencyPruneKeyForDatabase(db: Database): string {
  const rows = db.query("PRAGMA database_list;").all() as Array<{ name: string; file: string }>;
  const main = rows.find((row) => row.name === "main");
  if (main?.file) {
    return main.file;
  }

  const existing = memoryDatabasePruneKeys.get(db);
  if (existing) {
    return existing;
  }
  nextMemoryDatabasePruneId += 1;
  const next = `:memory:${nextMemoryDatabasePruneId}`;
  memoryDatabasePruneKeys.set(db, next);
  return next;
}

export class MutationService {
  readonly #db: Database;
  readonly #cwd: string;
  readonly #domain: TrackerDomain;

  constructor(db: Database, cwd: string) {
    this.#db = db;
    this.#cwd = cwd;
    this.#domain = new TrackerDomain(db);
  }

  #writeTransaction<T>(fn: () => T): T {
    // Resolve git context BEFORE acquiring the SQLite write lock. Cold-cache
    // resolution spawns `git branch` / `git rev-parse` subprocesses; doing
    // that inside BEGIN IMMEDIATE would serialize concurrent writers behind
    // git invocations rather than just the lock-promotion itself.
    //
    // withTransactionEventContext still computes the event timestamp lazily
    // AFTER BEGIN IMMEDIATE is issued by writeTransaction so concurrent
    // writers cannot collide on (created_at, id).
    const git = resolveGitContext(this.#cwd);
    try {
      return writeTransaction(this.#db, (): T => withTransactionEventContext(this.#db, git, fn));
    } catch (error: unknown) {
      if (error instanceof DryRunRollback) {
        return error.result as T;
      }
      throw error;
    }
  }

  #dependencyEventEntityId(input: {
    sourceId: string;
    sourceKind: string;
    dependsOnId: string;
    dependsOnKind: string;
  }): string {
    return `${input.sourceKind}:${input.sourceId}->${input.dependsOnKind}:${input.dependsOnId}`;
  }

  #dependencyEventFields(input: {
    dependencyId?: string | undefined;
    sourceId: string;
    sourceKind?: string | undefined;
    dependsOnId: string;
    dependsOnKind?: string | undefined;
    sourceEventId?: string | undefined;
  }): Record<string, string> {
    const fields: Record<string, string> = {
      source_id: input.sourceId,
      depends_on_id: input.dependsOnId,
    };

    if (input.dependencyId) {
      fields.dependency_id = input.dependencyId;
    }

    if (input.sourceKind) {
      fields.source_kind = input.sourceKind;
    }

    if (input.dependsOnKind) {
      fields.depends_on_kind = input.dependsOnKind;
    }

    if (input.sourceEventId) {
      fields.source_event_id = input.sourceEventId;
    }

    return fields;
  }

  createEpic(input: { title: string; description: string; status?: string | undefined }): EpicRecord {
    return this.createEpicGraph({ ...input, taskSpecs: [], subtaskSpecs: [], dependencySpecs: [] }).epic;
  }

  createEpicGraph(input: EpicGraphInput): CreatedEpicGraph {
    return this.#writeEpicGraph(input, false);
  }

  validateEpicGraph(input: EpicGraphInput): CreatedEpicGraph {
    return this.#writeEpicGraph(input, true);
  }

  linkPlanIdeas(epicId: string, plan: PilotPlan, ideas: IdeaSelection): ReturnType<typeof resolveIdeaSources> {
    const readiness = pilotReadiness(plan);
    if (readiness.status !== "ready") {
      throw new DomainError({
        code: "invalid_input", message: "Complete the pilot plan and resolve open questions before planning ideas.",
        details: { readiness },
      });
    }
    const sources = resolveIdeaSources(ideas, plan.tasks);
    linkIdeasToEpic(this.#db, this.#cwd, epicId, sources);
    return sources;
  }

  #writeEpicGraph(input: EpicGraphInput, dryRun: boolean): CreatedEpicGraph {
    if (input.pilot && process.env.TREKOON_PILOT_ENROLL === "off") {
      throw new DomainError({ code: "permission_denied", message: "New pilot enrollment is disabled by TREKOON_PILOT_ENROLL." });
    }
    const write = (): CreatedEpicGraph => {
      const graph = this.#createEpicGraphInCurrentTransaction(input);
      const { pilot } = graph;
      // Link events refer to the graph, so preview the same event sequence before rolling it back.
      if (!dryRun || pilot?.ideas) this.#emitEpicGraphCreated(graph);
      if (pilot?.ideas) {
        const sources = this.linkPlanIdeas(graph.epic.id, pilot, pilot.ideas);
        // Only a committed graph can expose durable task IDs alongside the reviewed keys.
        if (!dryRun) {
          const ideas = { ...pilot.ideas, sources };
          return { ...graph, pilot: { ...pilot, ideas } };
        }
      }
      if (dryRun) throw new DryRunRollback(graph);
      return graph;
    };
    return this.#writeTransaction(() => input.pilot ? withPilotWrite(this.#db, write) : write());
  }

  #emitEpicGraphCreated({ epic, tasks, subtasks, dependencies }: CreatedEpicGraph): void {
    this.#emitEpicCreated(epic);
    for (const task of tasks) this.#emitTaskCreated(task);
    for (const subtask of subtasks) this.#emitSubtaskCreated(subtask);
    for (const dependency of dependencies) {
      this.#appendEntityEvent(
        "dependency",
        this.#dependencyEventEntityId(dependency),
        ENTITY_OPERATIONS.dependency.added,
        this.#dependencyEventFields({
          dependencyId: dependency.id,
          sourceId: dependency.sourceId,
          sourceKind: dependency.sourceKind,
          dependsOnId: dependency.dependsOnId,
          dependsOnKind: dependency.dependsOnKind,
        }),
      );
    }
  }

  #createEpicGraphInCurrentTransaction(input: EpicGraphInput): CreatedEpicGraph {
    const epic = this.#domain.createEpic(input);
    try {
      const created = this.#domain.expandEpic({
        epicId: epic.id,
        taskSpecs: input.taskSpecs,
        subtaskSpecs: input.subtaskSpecs,
        dependencySpecs: input.dependencySpecs,
      });

      return {
        ...(input.pilot ? { pilot: enrollPilotPlan(this.#db, epic.id, input.pilot, created.result.mappings) } : {}),
        epic,
        tasks: created.tasks,
        subtasks: created.subtasks,
        dependencies: created.dependencies,
        result: created.result,
      };
    } catch (error: unknown) {
      if (error instanceof DomainError && (error.code === "invalid_dependency" || error.code === "not_found")) {
        throw new DomainError({
          code: "invalid_input",
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        });
      }
      throw error;
    }
  }

  assessEpicArchive(epicId: string): EpicArchiveAssessment {
    return this.#db.transaction(() => {
      const pilot = this.#domain.readPilotOverview(epicId, true);
      const reviewed = new Map(pilot?.tasks.map(task => [task.id, task]));
      const tasks = this.#domain.listTasks(epicId).map(({ id, title, status, version }) => {
        const work = reviewed.get(id);
        return { id, title, status: work ? boardPilotState(work) : status, revision: work?.revision ?? version };
      });
      return assessIdeaCoverage(listIdeas(this.#db, { epicId }), tasks);
    })();
  }

  previewEpicArchive(epicId: string): ArchivePreview {
    return this.#domain.readTransaction(() => {
      const { version } = this.#domain.getEpicOrThrow(epicId);
      const assessment = this.assessEpicArchive(epicId);
      // Ordinary task changes do not necessarily bump the epic version.
      const fingerprint = createHash("sha256").update(JSON.stringify([epicId, version, assessment])).digest("hex");
      return { epicId, version, fingerprint, ...assessment };
    });
  }

  archiveEpic(epicId: string, version: number, fingerprint: string, releaseIdeaIds: readonly string[],
    requestId: string): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation({
      scope: "epic_archive", idempotencyKey: requestId,
      requestFingerprint: JSON.stringify([epicId, version, fingerprint, releaseIdeaIds]),
      conflictMessage: "This request ID already identifies a different archive decision.",
    }, () => {
      const current = this.previewEpicArchive(epicId);
      if (current.version !== version || current.fingerprint !== fingerprint) {
        throw new DomainError({
          code: "precondition_failed", message: "This epic changed. Review the latest archive preview.",
          details: { entityKind: "epic", entityId: epicId, currentVersion: current.version, providedVersion: version },
        });
      }
      const ideas = applyIdeaArchive(this.#db, this.#cwd, current, releaseIdeaIds);
      const saved = this.#db.query("INSERT INTO epic_archives(epic_id) VALUES (?) ON CONFLICT DO NOTHING").run(epicId);
      const changed = saved.changes > 0 || ideas.length > 0;
      if (changed) {
        // Bump the board version without changing the epic status or any review state.
        const touch = () => this.#emitEpicUpdated(this.#domain.updateEpic(epicId, {}));
        if (this.#db.query("SELECT 1 FROM pilot_epics WHERE epic_id=?").get(epicId)) withPilotWrite(this.#db, touch);
        else touch();
      }
      return { state: "completed", status: 200, responseData: { changed, ideaIds: ideas.map(idea => idea.id) } };
    });
  }

  #archiveCompletedIdeas(epicId: string): void {
    applyIdeaArchive(this.#db, this.#cwd, this.assessEpicArchive(epicId));
  }

  updateEpic(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined },
  ): EpicRecord {
    return this.#writeTransaction((): EpicRecord => {
      if (input.status !== undefined) {
        const existing = this.#domain.getEpicOrThrow(id);
        validateStatusTransition(existing.status, input.status, "epic", id);
      }
      const epic = this.#domain.updateEpic(id, input);
      this.#emitEpicUpdated(epic);
      if (input.status === "done") this.#archiveCompletedIdeas(id);
      return epic;
    });
  }

  /**
   * Atomic If-Match CAS variant of {@link updateEpic}.
   *
   * The `If-Match` precondition is enforced INSIDE the write transaction
   * via a SQL compare-and-swap (`UPDATE ... WHERE id = ? AND version = ?`).
   * If zero rows are affected we determine whether the row is missing
   * (→ `DomainError(not_found)`) or merely stale (→ {@link PreconditionFailedError}
   * with the freshly-fetched `currentVersion`).
   *
   * This eliminates the read-check-then-write race the previous route-level
   * check had: a concurrent writer could land between `parseIfMatchHeader`'s
   * read and `mutations.updateEpic`'s BEGIN IMMEDIATE, allowing the second
   * PATCH to silently overwrite the first.
   *
   * Input validation (non-empty / status transition) mirrors
   * `domain.updateEpic` — it runs inside the same transaction so a
   * malformed PATCH never observes the CAS branch.
   */
  updateEpicWithIfMatch(
    id: string,
    ifMatchVersion: number,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined },
  ): EpicRecord {
    return this.#writeTransaction((): EpicRecord => {
      // Resolve the current row first inside the tx so we can (1) surface
      // `not_found` before the CAS and (2) materialise the per-field
      // defaults that domain.updateEpic computes from the current row.
      // Holding the BEGIN IMMEDIATE write lock guarantees no other writer
      // mutates the row between this read and the CAS UPDATE.
      const existing = this.#domain.getEpicOrThrow(id);

      const nextTitle = input.title !== undefined
        ? assertNonEmpty("title", input.title)
        : existing.title;
      const nextDescription = input.description !== undefined
        ? assertNonEmpty("description", input.description)
        : existing.description;
      const nextStatus = input.status !== undefined
        ? assertNonEmpty("status", input.status)
        : existing.status;

      if (input.status !== undefined) {
        validateStatusTransition(existing.status, nextStatus, "epic", id);
      }

      const now: number = Date.now();
      const result = this.#db
        .query(
          `UPDATE epics
              SET title = ?, description = ?, status = ?, updated_at = ?, version = version + 1
            WHERE id = ?
              AND version = ?
           RETURNING id`,
        )
        .get(nextTitle, nextDescription, nextStatus, now, id, ifMatchVersion) as { id: string } | null;

      if (result === null) {
        // Zero rows changed. We already proved the row exists via
        // getEpicOrThrow, so the only remaining failure mode is a stale
        // precondition. Re-fetch version inside the same tx so the
        // caller's 409 carries the freshest value.
        const current = this.#domain.getEpicOrThrow(id);
        throw new PreconditionFailedError({
          entityKind: "epic",
          entityId: id,
          currentVersion: current.version,
          providedVersion: ifMatchVersion,
        });
      }

      const epic = this.#domain.getEpicOrThrow(id);
      this.#emitEpicUpdated(epic);
      if (input.status === "done") this.#archiveCompletedIdeas(id);
      return epic;
    });
  }

  /**
   * Cascades touch many rows so a row-level SQL CAS isn't a natural fit;
   * instead the precondition is enforced inside the same writeTransaction
   * as the cascade plan. The BEGIN IMMEDIATE write lock guarantees no
   * other writer mutates the epic between the precondition read and the
   * cascade application — eliminating the same race the per-row CAS
   * variants close.
   */
  updateEpicStatusCascadeWithIfMatch(
    id: string,
    ifMatchVersion: number,
    status: string,
  ): StatusCascadePlan {
    return this.#writeTransaction((): StatusCascadePlan => {
      const existing = this.#domain.getEpicOrThrow(id);
      if (existing.version !== ifMatchVersion) {
        throw new PreconditionFailedError({
          entityKind: "epic",
          entityId: id,
          currentVersion: existing.version,
          providedVersion: ifMatchVersion,
        });
      }
      const plan = this.#domain.planStatusCascade("epic", id, status);
      this.#assertCascadeNotBlocked(plan);
      this.#applyStatusCascadePlan(plan);
      // The cascade may write the epic before its tasks.
      if (status === "done") this.#archiveCompletedIdeas(id);
      return plan;
    });
  }

  createTask(input: { epicId: string; title: string; description: string; status?: string | undefined; owner?: string | undefined }): TaskRecord {
    return this.#writeTransaction((): TaskRecord => {
      const task = this.#domain.createTask(input);
      this.#emitTaskCreated(task);
      return task;
    });
  }

  updateTask(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): TaskRecord {
    return this.#writeTransaction((): TaskRecord => {
      if (input.status !== undefined) {
        const existing = this.#domain.getTaskOrThrow(id);
        validateStatusTransition(existing.status, input.status, "task", id);
      }
      const task = this.#domain.updateTask(id, input);
      this.#emitTaskUpdated(task);
      return task;
    });
  }

  /**
   * Atomic If-Match CAS variant of {@link updateTask}.  See
   * {@link updateEpicWithIfMatch} for the rationale; the key difference is
   * that tasks also enforce dependency-gating via
   * `assertNoUnresolvedDependenciesForStatusTransition` for status
   * transitions and may set/clear `owner`.
   */
  updateTaskWithIfMatch(
    id: string,
    ifMatchVersion: number,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): TaskRecord {
    return this.#writeTransaction((): TaskRecord => {
      const existing = this.#domain.getTaskOrThrow(id);

      const nextTitle = input.title !== undefined
        ? assertNonEmpty("title", input.title)
        : existing.title;
      const nextDescription = input.description !== undefined
        ? assertNonEmpty("description", input.description)
        : existing.description;
      const nextStatus = input.status !== undefined
        ? assertNonEmpty("status", input.status)
        : existing.status;
      const normalizedOwner = normalizeOwner(input.owner);
      const nextOwner = normalizedOwner === undefined ? existing.owner : normalizedOwner;

      if (input.status !== undefined) {
        validateStatusTransition(existing.status, nextStatus, "task", id);
      }
      // Dependency gating mirrors domain.updateTask. Even when the status
      // is unchanged this is a no-op because
      // assertNoUnresolvedDependenciesForStatusTransition short-circuits
      // when from === to.
      this.#domain.assertNoUnresolvedDependenciesForStatusTransition(id, "task", existing.status, nextStatus);

      const now: number = Date.now();
      const result = this.#db
        .query(
          `UPDATE tasks
              SET title = ?, description = ?, status = ?, owner = ?, updated_at = ?, version = version + 1
            WHERE id = ?
              AND version = ?
           RETURNING id`,
        )
        .get(nextTitle, nextDescription, nextStatus, nextOwner, now, id, ifMatchVersion) as { id: string } | null;

      if (result === null) {
        const current = this.#domain.getTaskOrThrow(id);
        throw new PreconditionFailedError({
          entityKind: "task",
          entityId: id,
          currentVersion: current.version,
          providedVersion: ifMatchVersion,
        });
      }

      const task = this.#domain.getTaskOrThrow(id);
      this.#emitTaskUpdated(task);
      return task;
    });
  }

  setManualTaskStatus(id: string, status: string, revision: number, actor: string, requestId: string,
    changeReviewed: (epicId: string, previous: string) => void): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation({
      scope: "task_status", idempotencyKey: requestId, requestFingerprint: JSON.stringify({ id, status, revision }),
      conflictMessage: "This request ID already identifies a different status change.",
    }, () => {
      const task = this.#domain.getTaskOrThrow(id);
      const pilot = this.#domain.readPilotOverview(task.epicId, true);
      const work = pilot?.tasks.find(item => item.id === id);
      const currentVersion = work?.revision ?? task.version;
      if (currentVersion !== revision) {
        throw new PreconditionFailedError({ entityKind: "task", entityId: id, currentVersion, providedVersion: revision });
      }
      if (work) {
        const previous = boardPilotState(work);
        if (previous !== status) changeReviewed(task.epicId, previous);
      } else {
        if (!VALID_STATUSES.some(value => value === status)) {
          throw new DomainError({ code: "invalid_input", message: "Choose a valid task status." });
        }
        // Only this explicit board decision can skip intermediate states and pending dependencies.
        if (task.status !== status) {
          this.#db.query("UPDATE tasks SET status=?, updated_at=?, version=version+1 WHERE id=?")
            .run(status, Date.now(), id);
          this.#emitTaskUpdated(this.#domain.getTaskOrThrow(id), { actor, previousStatus: task.status });
        }
      }
      return { state: "completed", status: 200, responseData: {} };
    });
  }

  deleteTask(id: string): { deletedSubtaskIds: string[]; deletedDependencyIds: string[] } {
    return this.#writeTransaction((): { deletedSubtaskIds: string[]; deletedDependencyIds: string[] } => {
      const plan = this.#domain.planTaskDeletion(id);
      const { epicId } = this.#domain.getTaskOrThrow(id);
      this.#domain.deleteTask(id);
      const taskDeleteEventId = this.#appendEntityEvent("task", id, ENTITY_OPERATIONS.task.deleted, { epic_id: epicId });

      for (const subtaskId of plan.subtaskIds) {
        this.#emitSubtaskDeleted(subtaskId, { taskId: id, sourceEventId: taskDeleteEventId });
      }

      for (const dependency of plan.touchingDependencies) {
          this.#appendEntityEvent(
            "dependency",
            this.#dependencyEventEntityId(dependency),
            ENTITY_OPERATIONS.dependency.removed,
            this.#dependencyEventFields({
              dependencyId: dependency.id,
              sourceId: dependency.sourceId,
              sourceKind: dependency.sourceKind,
              dependsOnId: dependency.dependsOnId,
              dependsOnKind: dependency.dependsOnKind,
              sourceEventId: taskDeleteEventId,
            }),
          );
      }

      return {
        deletedSubtaskIds: [...plan.subtaskIds],
        deletedDependencyIds: plan.touchingDependencies.map((dependency) => dependency.id),
      };
    });
  }

  createSubtask(input: {
    taskId: string;
    title: string;
    description?: string | undefined;
    status?: string | undefined;
  }): SubtaskRecord {
    return this.#writeTransaction((): SubtaskRecord => {
      const subtask = this.#domain.createSubtask(input);
      this.#emitSubtaskCreated(subtask);
      return subtask;
    });
  }

  createSubtaskAtomicallyWithIdempotency(input: {
    taskId: string;
    title: string;
    description?: string | undefined;
    status?: string | undefined;
    claim: AtomicIdempotencyClaim;
    buildResponseData: (result: { subtask: SubtaskRecord; domain: TrackerDomain }) => Record<string, unknown>;
  }): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation(input.claim, (): AtomicIdempotencyCompletedResult => {
      const subtask = this.#domain.createSubtask(input);
      this.#emitSubtaskCreated(subtask);
      return {
        state: "completed",
        status: 201,
        responseData: input.buildResponseData({ subtask, domain: this.#domain }),
      };
    });
  }

  updateSubtask(
    id: string,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): SubtaskRecord {
    return this.#writeTransaction((): SubtaskRecord => {
      if (input.status !== undefined) {
        const existing = this.#domain.getSubtaskOrThrow(id);
        validateStatusTransition(existing.status, input.status, "subtask", id);
      }
      const subtask = this.#domain.updateSubtask(id, input);
      this.#emitSubtaskUpdated(subtask);
      return subtask;
    });
  }

  /**
   * Atomic If-Match CAS variant of {@link updateSubtask}. Mirrors
   * {@link updateTaskWithIfMatch} except subtask `description` may be
   * empty (matches `normalizeSubtaskDescription` semantics).
   */
  updateSubtaskWithIfMatch(
    id: string,
    ifMatchVersion: number,
    input: { title?: string | undefined; description?: string | undefined; status?: string | undefined; owner?: string | null | undefined },
  ): SubtaskRecord {
    return this.#writeTransaction((): SubtaskRecord => {
      const existing = this.#domain.getSubtaskOrThrow(id);

      const nextTitle = input.title !== undefined
        ? assertNonEmpty("title", input.title)
        : existing.title;
      // Subtask description allows empty strings — mirror
      // normalizeSubtaskDescription rather than asserting non-empty.
      const nextDescription = input.description !== undefined
        ? input.description.trim()
        : existing.description;
      const nextStatus = input.status !== undefined
        ? assertNonEmpty("status", input.status)
        : existing.status;
      const normalizedOwner = normalizeOwner(input.owner);
      const nextOwner = normalizedOwner === undefined ? existing.owner : normalizedOwner;

      if (input.status !== undefined) {
        validateStatusTransition(existing.status, nextStatus, "subtask", id);
      }
      this.#domain.assertNoUnresolvedDependenciesForStatusTransition(id, "subtask", existing.status, nextStatus);

      const now: number = Date.now();
      const result = this.#db
        .query(
          `UPDATE subtasks
              SET title = ?, description = ?, status = ?, owner = ?, updated_at = ?, version = version + 1
            WHERE id = ?
              AND version = ?
           RETURNING id`,
        )
        .get(nextTitle, nextDescription, nextStatus, nextOwner, now, id, ifMatchVersion) as { id: string } | null;

      if (result === null) {
        const current = this.#domain.getSubtaskOrThrow(id);
        throw new PreconditionFailedError({
          entityKind: "subtask",
          entityId: id,
          currentVersion: current.version,
          providedVersion: ifMatchVersion,
        });
      }

      const subtask = this.#domain.getSubtaskOrThrow(id);
      this.#emitSubtaskUpdated(subtask);
      return subtask;
    });
  }

  deleteSubtask(id: string): { deletedDependencyIds: string[] } {
    return this.#writeTransaction((): { deletedDependencyIds: string[] } => {
      const touchingDependencies = this.#domain.listDependenciesTouchingNode(id);
      // Capture the parent task id BEFORE delete so the canonical
      // subtask.deleted event can fan-in to the parent task in the WAL
      // watcher event-cursor path. Without this the watcher cannot
      // reconstruct the parent task change (subtasks list / searchText /
      // counts) from the event stream — domain.getSubtask(id) returns null
      // post-delete.
      const existing = this.#domain.getSubtaskOrThrow(id);
      const parentTaskId = existing.taskId;
      this.#domain.deleteSubtask(id);
      const subtaskDeleteEventId = this.#emitSubtaskDeleted(id, { taskId: parentTaskId });
      for (const dependency of touchingDependencies) {
        this.#appendEntityEvent(
          "dependency",
          this.#dependencyEventEntityId(dependency),
          ENTITY_OPERATIONS.dependency.removed,
          this.#dependencyEventFields({
            dependencyId: dependency.id,
            sourceId: dependency.sourceId,
            sourceKind: dependency.sourceKind,
            dependsOnId: dependency.dependsOnId,
            dependsOnKind: dependency.dependsOnKind,
            sourceEventId: subtaskDeleteEventId,
          }),
        );
      }
      return {
        deletedDependencyIds: touchingDependencies.map((dependency) => dependency.id),
      };
    });
  }

  deleteSubtaskAtomicallyWithIdempotency(input: {
    id: string;
    claim: AtomicIdempotencyClaim;
    buildResponseData: (result: {
      subtaskId: string;
      deletedDependencyIds: string[];
      domain: TrackerDomain;
      taskId: string;
      epicId: string;
    }) => Record<string, unknown>;
  }): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation(input.claim, (): AtomicIdempotencyCompletedResult => {
      const existingSubtask = this.#domain.getSubtaskOrThrow(input.id);
      const task = this.#domain.getTaskOrThrow(existingSubtask.taskId);
      const touchingDependencies = this.#domain.listDependenciesTouchingNode(input.id);
      this.#domain.deleteSubtask(input.id);
      // Emit task_id on the canonical subtask.deleted event so the WAL
      // watcher's event-cursor path can fan-in the parent task without a
      // post-delete domain lookup (which returns null). Same field shape as
      // the cascade path's emitter call, minus source_event_id.
      const subtaskDeleteEventId = this.#emitSubtaskDeleted(input.id, { taskId: existingSubtask.taskId });
      for (const dependency of touchingDependencies) {
        this.#appendEntityEvent(
          "dependency",
          this.#dependencyEventEntityId(dependency),
          ENTITY_OPERATIONS.dependency.removed,
          this.#dependencyEventFields({
            dependencyId: dependency.id,
            sourceId: dependency.sourceId,
            sourceKind: dependency.sourceKind,
            dependsOnId: dependency.dependsOnId,
            dependsOnKind: dependency.dependsOnKind,
            sourceEventId: subtaskDeleteEventId,
          }),
        );
      }

      return {
        state: "completed",
        status: 200,
        responseData: input.buildResponseData({
          subtaskId: input.id,
          deletedDependencyIds: touchingDependencies.map((dependency) => dependency.id),
          domain: this.#domain,
          taskId: task.id,
          epicId: task.epicId,
        }),
      };
    });
  }

  addDependency(sourceId: string, dependsOnId: string): DependencyRecord {
    return this.#writeTransaction((): DependencyRecord => {
      const dependency = this.#domain.addDependency(sourceId, dependsOnId);
      this.#appendEntityEvent(
        "dependency",
        this.#dependencyEventEntityId(dependency),
        ENTITY_OPERATIONS.dependency.added,
        this.#dependencyEventFields({
          dependencyId: dependency.id,
          sourceId: dependency.sourceId,
          sourceKind: dependency.sourceKind,
          dependsOnId: dependency.dependsOnId,
          dependsOnKind: dependency.dependsOnKind,
        }),
      );
      return dependency;
    });
  }

  addDependencyAtomicallyWithIdempotency(input: {
    sourceId: string;
    dependsOnId: string;
    claim: AtomicIdempotencyClaim;
    buildResponseData: (result: { dependency: DependencyRecord; domain: TrackerDomain }) => Record<string, unknown>;
  }): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation(input.claim, (): AtomicIdempotencyCompletedResult => {
      const dependency = this.#domain.addDependency(input.sourceId, input.dependsOnId);
      this.#appendEntityEvent(
        "dependency",
        this.#dependencyEventEntityId(dependency),
        ENTITY_OPERATIONS.dependency.added,
        this.#dependencyEventFields({
          dependencyId: dependency.id,
          sourceId: dependency.sourceId,
          sourceKind: dependency.sourceKind,
          dependsOnId: dependency.dependsOnId,
          dependsOnKind: dependency.dependsOnKind,
        }),
      );
      return {
        state: "completed",
        status: 201,
        responseData: input.buildResponseData({ dependency, domain: this.#domain }),
      };
    });
  }

  removeDependency(sourceId: string, dependsOnId: string): number {
    return this.#writeTransaction((): number => {
      const existingDependency = this.#domain.listDependencies(sourceId)
        .find((dependency) => dependency.dependsOnId === dependsOnId);
      const removed = this.#domain.removeDependency(sourceId, dependsOnId);
      if (removed > 0) {
        this.#appendEntityEvent("dependency", this.#dependencyEventEntityId({
          sourceId,
          sourceKind: existingDependency?.sourceKind ?? "task",
          dependsOnId,
          dependsOnKind: existingDependency?.dependsOnKind ?? "task",
        }), ENTITY_OPERATIONS.dependency.removed, this.#dependencyEventFields({
          dependencyId: existingDependency?.id,
          sourceId,
          sourceKind: existingDependency?.sourceKind,
          dependsOnId,
          dependsOnKind: existingDependency?.dependsOnKind,
        }));
      }
      return removed;
    });
  }

  removeDependencyAtomicallyWithIdempotency(input: {
    sourceId: string;
    dependsOnId: string;
    claim: AtomicIdempotencyClaim;
    buildResponseData: (result: {
      sourceId: string;
      dependsOnId: string;
      removed: number;
      existingDependencyIds: string[];
      domain: TrackerDomain;
    }) => Record<string, unknown>;
  }): AtomicIdempotentMutationResult {
    return this.#completeAtomicIdempotentMutation(input.claim, (): AtomicIdempotencyCompletedResult => {
      const existingDependencies = this.#domain.listDependencies(input.sourceId)
        .filter((dependency) => dependency.dependsOnId === input.dependsOnId);
      const existingDependencyIds = existingDependencies.map((dependency) => dependency.id);
      const existingDependency = existingDependencies[0];
      const removed = this.#domain.removeDependency(input.sourceId, input.dependsOnId);
      if (removed === 0) {
        throw new DomainError({
          code: "not_found",
          message: "Dependency edge not found",
          details: {
            sourceId: input.sourceId,
            dependsOnId: input.dependsOnId,
          },
        });
      }
      this.#appendEntityEvent("dependency", this.#dependencyEventEntityId({
        sourceId: input.sourceId,
        sourceKind: existingDependency?.sourceKind ?? "task",
        dependsOnId: input.dependsOnId,
        dependsOnKind: existingDependency?.dependsOnKind ?? "task",
      }), ENTITY_OPERATIONS.dependency.removed, this.#dependencyEventFields({
        dependencyId: existingDependency?.id,
        sourceId: input.sourceId,
        sourceKind: existingDependency?.sourceKind,
        dependsOnId: input.dependsOnId,
        dependsOnKind: existingDependency?.dependsOnKind,
      }));
      return {
        state: "completed",
        status: 200,
        responseData: input.buildResponseData({
          sourceId: input.sourceId,
          dependsOnId: input.dependsOnId,
          removed,
          existingDependencyIds,
          domain: this.#domain,
        }),
      };
    });
  }

  describeError(error: unknown): string | undefined {
    if (!(error instanceof DomainError)) {
      return undefined;
    }

    if (error.code === "status_transition_invalid") {
      return error.message;
    }

    if (error.code !== "dependency_blocked") {
      return undefined;
    }

    const details = error.details as Record<string, unknown> | undefined;
    const unresolvedDependencies = Array.isArray(details?.unresolvedDependencies)
      ? details.unresolvedDependencies
      : [];
    if (unresolvedDependencies.length > 0) {
      const blockers = unresolvedDependencies
        .map((dependency) => {
          if (!dependency || typeof dependency !== "object") {
            return null;
          }

          const id = typeof dependency.id === "string" ? dependency.id : "unknown";
          const kind = typeof dependency.kind === "string" ? dependency.kind : "dependency";
          const status = typeof dependency.status === "string" ? dependency.status : "unknown";
          return `${kind} ${id} is still ${status}`;
        })
        .filter((value): value is string => value !== null);

      if (blockers.length > 0) {
        return `Resolve dependencies first: ${blockers.join("; ")}.`;
      }
    }

    const cascadeBlockers = Array.isArray(details?.blockers) ? details.blockers as StatusCascadeBlocker[] : [];
    if (cascadeBlockers.length > 0) {
      const blockers = cascadeBlockers.map((blocker) =>
        `${blocker.sourceKind} ${blocker.sourceId} is blocked by ${blocker.dependsOnKind} ${blocker.dependsOnId} (${blocker.dependsOnStatus})`
      );
      return `Resolve dependencies first: ${blockers.join("; ")}.`;
    }

    return undefined;
  }

  #appendEntityEvent(
    entityKind: "epic" | "task" | "subtask" | "dependency",
    entityId: string,
    operation: string,
    fields: Record<string, unknown>,
    manualStatus?: { actor: string; previousStatus: string },
  ): string {
    return appendEventWithGitContext(this.#db, this.#cwd, {
      manualStatus,
      entityKind,
      entityId,
      operation,
      fields,
    });
  }

  // -- Centralized event-emission helpers ------------------------------------
  // Each helper builds the payload for a single (entity, op) pair from the
  // entity record. Payload shapes here MUST match the historical inline
  // construction byte-for-byte: sync correctness depends on it.

  #emitEpicCreated(epic: EpicRecord): string {
    return this.#appendEntityEvent("epic", epic.id, ENTITY_OPERATIONS.epic.created, {
      title: epic.title,
      description: epic.description,
      status: epic.status,
    });
  }

  #emitEpicUpdated(epic: EpicRecord): string {
    return this.#appendEntityEvent("epic", epic.id, ENTITY_OPERATIONS.epic.updated, {
      title: epic.title,
      description: epic.description,
      status: epic.status,
    });
  }

  #emitTaskCreated(task: TaskRecord): string {
    return this.#appendEntityEvent("task", task.id, ENTITY_OPERATIONS.task.created, {
      epic_id: task.epicId,
      title: task.title,
      description: task.description,
      status: task.status,
    });
  }

  #emitTaskUpdated(task: TaskRecord, manualStatus?: { actor: string; previousStatus: string }): string {
    return this.#appendEntityEvent("task", task.id, ENTITY_OPERATIONS.task.updated, {
      epic_id: task.epicId,
      title: task.title,
      description: task.description,
      status: task.status,
      owner: task.owner,
    }, manualStatus);
  }

  #emitSubtaskCreated(subtask: SubtaskRecord): string {
    return this.#appendEntityEvent("subtask", subtask.id, ENTITY_OPERATIONS.subtask.created, {
      task_id: subtask.taskId,
      title: subtask.title,
      description: subtask.description,
      status: subtask.status,
    });
  }

  #emitSubtaskUpdated(subtask: SubtaskRecord): string {
    return this.#appendEntityEvent("subtask", subtask.id, ENTITY_OPERATIONS.subtask.updated, {
      task_id: subtask.taskId,
      title: subtask.title,
      description: subtask.description,
      status: subtask.status,
      owner: subtask.owner,
    });
  }

  #emitSubtaskDeleted(
    subtaskId: string,
    options?: { taskId?: string | undefined; sourceEventId?: string | undefined } | undefined,
  ): string {
    const fields: Record<string, unknown> = {};
    if (options?.taskId) {
      fields.task_id = options.taskId;
    }
    if (options?.sourceEventId) {
      fields.source_event_id = options.sourceEventId;
    }
    return this.#appendEntityEvent("subtask", subtaskId, ENTITY_OPERATIONS.subtask.deleted, fields);
  }

  #completeAtomicIdempotentMutation(
    claim: AtomicIdempotencyClaim,
    mutate: () => AtomicIdempotencyCompletedResult,
  ): AtomicIdempotentMutationResult {
    return this.#writeTransaction((): AtomicIdempotentMutationResult => {
      this.#pruneExpiredIdempotencyKeys();
      const inserted = this.#db.query(
        `
        INSERT INTO board_idempotency_keys (
          scope,
          idempotency_key,
          request_fingerprint,
          state,
          response_status,
          response_body,
          created_at
        ) VALUES (?, ?, ?, 'pending', 0, '{}', ?)
        ON CONFLICT(scope, idempotency_key) DO NOTHING
        `,
      ).run(claim.scope, claim.idempotencyKey, claim.requestFingerprint, Date.now());

      if (inserted.changes === 0) {
        const row = this.#db.query(
          `
          SELECT request_fingerprint, response_status, response_body
          FROM board_idempotency_keys
          WHERE scope = ? AND idempotency_key = ?
          `,
        ).get(claim.scope, claim.idempotencyKey) as {
          request_fingerprint: string;
          response_status: number;
          response_body: string;
        } | null;

        if (!row) {
          throw new DomainError({
            code: "invalid_input",
            message: "Idempotency claim changed while processing request; retry the request",
          });
        }

        if (row.request_fingerprint !== claim.requestFingerprint) {
          throw new DomainError({
            code: "invalid_input",
            message: claim.conflictMessage,
            details: { field: "clientRequestId" },
          });
        }

        if (row.response_status === 0) {
          throw new DomainError({
            code: "invalid_input",
            message: "Idempotency record is incomplete; retry the request with a new idempotency key",
            details: { field: "clientRequestId" },
          });
        }

        return {
          state: "replay",
          status: row.response_status,
          responseData: JSON.parse(row.response_body) as Record<string, unknown>,
        };
      }

      const result = mutate();
      this.#db.query(
        `
        UPDATE board_idempotency_keys
        SET state = 'completed',
            response_status = ?,
            response_body = ?,
            created_at = ?
        WHERE scope = ?
          AND idempotency_key = ?
          AND request_fingerprint = ?
        `,
      ).run(result.status, JSON.stringify(result.responseData), Date.now(), claim.scope, claim.idempotencyKey, claim.requestFingerprint);
      return result;
    });
  }

  #pruneExpiredIdempotencyKeys(now: number = Date.now()): void {
    // Skip if we swept recently — see BOARD_IDEMPOTENCY_PRUNE_INTERVAL_MS
    // for rationale. The throttle is per database file so long-running
    // processes serving several workspaces do not suppress each other's cleanup.
    const pruneKey = idempotencyPruneKeyForDatabase(this.#db);
    const lastPrunedAt = idempotencyPruneByDatabase.get(pruneKey) ?? 0;
    if (now - lastPrunedAt < BOARD_IDEMPOTENCY_PRUNE_INTERVAL_MS) {
      return;
    }

    const cutoff: number = now - BOARD_IDEMPOTENCY_RETENTION_MS;
    this.#db.query(
      `
      DELETE FROM board_idempotency_keys
      WHERE state = 'completed'
        AND created_at < ?;
      `,
    ).run(cutoff);
    idempotencyPruneByDatabase.set(pruneKey, now);
  }

  #assertCascadeNotBlocked(plan: StatusCascadePlan): void {
    if (plan.blockers.length === 0) {
      return;
    }

    throw new DomainError({
      code: "dependency_blocked",
      message: `${plan.rootKind} cascade cannot transition to ${plan.targetStatus} while dependencies are unresolved`,
      details: {
        entity: plan.rootKind,
        id: plan.rootId,
        status: plan.targetStatus,
        atomic: plan.atomic,
        changedIds: plan.changedIds,
        unchangedIds: plan.unchangedIds,
        blockerCount: plan.blockers.length,
        blockers: plan.blockers,
        blockedNodeIds: [...new Set(plan.blockers.map((blocker) => blocker.sourceId))],
        unresolvedDependencyIds: [...new Set(plan.blockers.map((blocker) => blocker.dependsOnId))],
      },
    });
  }

  #applyStatusCascadePlan(plan: StatusCascadePlan): void {
    for (const change of plan.orderedChanges) {
      if (change.kind === "epic") {
        const epic = this.#domain.updateEpic(change.id, { status: change.nextStatus });
        this.#emitEpicUpdated(epic);
        continue;
      }

      if (change.kind === "task") {
        const task = this.#domain.updateTask(change.id, { status: change.nextStatus });
        this.#emitTaskUpdated(task);
        continue;
      }

      const subtask = this.#domain.updateSubtask(change.id, { status: change.nextStatus });
      this.#emitSubtaskUpdated(subtask);
    }
  }
}
