/**
 * WAL watcher.
 *
 * Watches the SQLite WAL sidecar (`<dbfile>-wal`) for mtime changes so
 * mutations issued by another process (e.g. `trekoon pilot claim` running in
 * a different shell) are picked up and pushed to SSE subscribers.
 *
 * The watcher is intentionally _decoupled_ from the in-process MutationService
 * event path: in-process writes already publish their own deltas via the
 * route handler, so we treat WAL mtime changes as a hint that "something
 * changed somewhere" and reconcile by comparing a fresh snapshot against the
 * last snapshot we broadcast. Only entities that actually differ end up in
 * the published delta.
 */

import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { dirname, basename } from "node:path";

import { type Database } from "bun:sqlite";

import { TrackerDomain } from "../domain/tracker-domain";
import { type BoardEventBus } from "./event-bus";
import { buildBoardSnapshot, buildBoardSnapshotDelta, readRecordId, type BoardSnapshot } from "./snapshot";

const IN_PROCESS_WAL_SUPPRESS_MS = 500;

interface CollectionDiff {
  readonly upserted: unknown[];
  readonly deletedIds: string[];
}

/**
 * Extract the (version, updatedAt) tuple used to detect content changes.
 *
 * `updatedAt` is bumped on every domain write; `version` is incremented in
 * lockstep at the SQLite layer. Comparing the tuple lets us bail out cheaply
 * when neither has moved, avoiding the JSON.stringify hot path that fires on
 * every WAL tick — including ticks where only non-content shape changed
 * (e.g. dependency reordering of an unrelated record produced an array
 * identity change but no semantic delta for the entity in question).
 */
function recordChangeKey(value: unknown): { version: number | null; updatedAt: number | null } {
  if (!value || typeof value !== "object") {
    return { version: null, updatedAt: null };
  }
  const row = value as { version?: unknown; revision?: unknown };
  const versionRaw = row.version ?? row.revision;
  const updatedAtRaw = (value as { updatedAt?: unknown }).updatedAt;
  return {
    version: typeof versionRaw === "number" ? versionRaw : null,
    updatedAt: typeof updatedAtRaw === "number" ? updatedAtRaw : null,
  };
}

function changeKeyEqual(
  a: { version: number | null; updatedAt: number | null },
  b: { version: number | null; updatedAt: number | null },
): boolean {
  return a.version === b.version && a.updatedAt === b.updatedAt;
}

/**
 * Test-only call counter for {@link derivedRecordFingerprint}. Tests assert the
 * leaf short-circuit path never enters this function. Production callers ignore
 * the counter entirely.
 */
let derivedFingerprintCalls = 0;

/** @internal — exposed for tests to verify the leaf no-stringify invariant. */
export function __resetDerivedFingerprintCallCount(): void {
  derivedFingerprintCalls = 0;
}

/** @internal — exposed for tests to verify the leaf no-stringify invariant. */
export function __getDerivedFingerprintCallCount(): number {
  return derivedFingerprintCalls;
}

function derivedRecordFingerprint(value: unknown): string {
  derivedFingerprintCalls += 1;
  if (!value || typeof value !== "object") {
    return JSON.stringify(value);
  }

  const record = value as Record<string, unknown>;
  const kind = typeof record.kind === "string" ? record.kind : "";

  if (kind === "task") {
    return JSON.stringify({
      blockedBy: record.blockedBy,
      blocks: record.blocks,
      dependencyIds: record.dependencyIds,
      dependentIds: record.dependentIds,
      subtasks: record.subtasks,
      searchText: record.searchText,
    });
  }

  if (kind === "subtask") {
    return JSON.stringify({
      blockedBy: record.blockedBy,
      blocks: record.blocks,
      dependencyIds: record.dependencyIds,
      dependentIds: record.dependentIds,
      searchText: record.searchText,
    });
  }

  if ("taskIds" in record || "counts" in record) {
    return JSON.stringify({
      archived: record.archived,
      taskIds: record.taskIds,
      pilotVersion: (record.pilot as { version?: number } | undefined)?.version,
      counts: record.counts,
      progress: record.progress,
      conversationVersion: record.conversationVersion,
      searchText: record.searchText,
    });
  }

  return JSON.stringify(record);
}

function recordChanged(
  previousRecord: unknown,
  currentRecord: unknown,
  options: { readonly isLeaf: boolean },
): boolean {
  if (!changeKeyEqual(recordChangeKey(previousRecord), recordChangeKey(currentRecord))) {
    return true;
  }

  // Leaf entities (idea, subtask, dependency) carry only fields that are mutated
  // through their own row writes — and those writes bump (version, updatedAt)
  // in lockstep. Matching tuples therefore mean the leaf row is genuinely
  // unchanged; we can short-circuit without paying the JSON.stringify cost.
  //
  // Subtask derived fields (blockedBy/blocks/dependencyIds/dependentIds) are
  // recomputed by the client from the dependency-row collection (see
  // src/board/assets/state/utils.js), so any dep change reaches subscribers
  // via the dependencies delta even when the subtask short-circuits here.
  if (options.isLeaf) {
    return false;
  }

  // Parent entities (epic, task) carry derived fields (task counts, taskIds,
  // subtasks list, searchText, blocks/blockedBy) that can shift without the
  // parent row's version moving. Keep the fingerprint comparison so child
  // writes still surface through the parent record.
  return derivedRecordFingerprint(previousRecord) !== derivedRecordFingerprint(currentRecord);
}

function diffById(
  previous: readonly unknown[] | undefined,
  current: readonly unknown[] | undefined,
  options: { readonly isLeaf: boolean },
): CollectionDiff {
  const previousIndex = recordsById(previous);
  const upserted: unknown[] = [];
  const seen = new Set<string>();
  for (const record of current ?? []) {
    const id = readRecordId(record);
    if (id === null) {
      continue;
    }

    seen.add(id);
    const previousRecord = previousIndex.get(id);
    if (!previousRecord || recordChanged(previousRecord, record, options)) {
      upserted.push(record);
    }
  }

  const deletedIds: string[] = [];
  for (const id of previousIndex.keys()) {
    if (!seen.has(id)) {
      deletedIds.push(id);
    }
  }

  return { upserted, deletedIds };
}

function recordsById(records: unknown): Map<string, unknown> {
  const index = new Map<string, unknown>();
  if (!Array.isArray(records)) {
    return index;
  }

  for (const record of records) {
    const id = readRecordId(record);
    if (id !== null) {
      index.set(id, record);
    }
  }

  return index;
}

function suppressAlreadyPublishedDiff(
  diff: CollectionDiff,
  published: Record<string, unknown> | null,
  key: "epics" | "tasks" | "subtasks" | "dependencies",
  deletedKey: string,
): CollectionDiff {
  if (!published) return diff;
  const publishedRecords = recordsById(published[key]);
  const ids = published[deletedKey];
  const publishedDeletedIds = new Set(Array.isArray(ids) ? ids : []);
  const options = { isLeaf: key === "subtasks" || key === "dependencies" };
  return {
    upserted: diff.upserted.filter((record) => {
      const id = readRecordId(record);
      if (id === null) {
        return true;
      }

      const publishedRecord = publishedRecords.get(id);
      return publishedRecord === undefined || recordChanged(publishedRecord, record, options);
    }),
    deletedIds: diff.deletedIds.filter((id) => !publishedDeletedIds.has(id)),
  };
}

function hasDiffChanges(...diffs: readonly CollectionDiff[]): boolean {
  return diffs.some((diff) => diff.upserted.length > 0 || diff.deletedIds.length > 0);
}

// -- Event-cursor reconciliation -------------------------------------------
//
// Reads canonical mutation events appended by `appendEventWithGitContext`
// (src/sync/event-writes.ts) and translates them into the minimal set of
// entity IDs whose snapshot rows must be re-read. This lets the watcher avoid
// a full board read on every WAL tick — the dominant cost on large boards.
//
// The full-snapshot diff path is kept as a fallback for cases where the event
// stream is not safely consumable (cursor pruned, parse failure, first-tick
// warm-up, or any unexpected event shape).

interface EventRow {
  readonly id: string;
  readonly entity_kind: string;
  readonly entity_id: string;
  readonly operation: string;
  readonly payload: string;
  readonly created_at: number;
}

interface EventCursor {
  readonly createdAt: number;
  readonly id: string;
}

interface EventCursorDelta {
  readonly ideaIds: string[];
  readonly epicIds: string[];
  readonly taskIds: string[];
  readonly subtaskIds: string[];
  readonly dependencyIds: string[];
  readonly deletedEpicIds: string[];
  readonly deletedTaskIds: string[];
  readonly deletedSubtaskIds: string[];
  readonly deletedDependencyIds: string[];
}

type EventCursorReconcileResult =
  | { readonly kind: "ok"; readonly newCursor: EventCursor; readonly delta: EventCursorDelta }
  | { readonly kind: "fallback"; readonly reason: string };

/** Read the most recent event row to seed the cursor at watcher start. */
function readLatestEventCursor(db: Database): EventCursor | null {
  const row = db
    .query(
      "SELECT id, created_at FROM events ORDER BY created_at DESC, id DESC LIMIT 1;",
    )
    .get() as { id: string; created_at: number } | null;
  if (!row) {
    return null;
  }
  return { createdAt: row.created_at, id: row.id };
}

/**
 * Determine whether a non-null cursor predates the retained-events window —
 * i.e. the event the cursor points at is missing from the live `events` table
 * AND there are older retained events on any branch. When that happens the
 * watcher cannot derive the diff from events alone and must fall back.
 *
 * We avoid the more expensive per-branch retention check that `sync/service.ts`
 * does for sync cursors: the watcher consumes events across all branches, so a
 * single "is this cursor.id still present in events?" check is enough — if the
 * row is gone, the safe move is fallback.
 */
function isCursorStale(db: Database, cursor: EventCursor): boolean {
  const row = db
    .query("SELECT 1 AS hit FROM events WHERE id = ? LIMIT 1;")
    .get(cursor.id) as { hit: number } | null;
  return row === null;
}

/**
 * Read events after `cursor` ordered by (created_at, id). When `cursor` is
 * null the caller must already be on the fallback path; this helper is not
 * invoked.
 */
function readEventsSinceCursor(db: Database, cursor: EventCursor): EventRow[] {
  return db
    .query(
      `SELECT id, entity_kind, entity_id, operation, payload, created_at
       FROM events
       WHERE (created_at > ?) OR (created_at = ? AND id > ?)
       ORDER BY created_at ASC, id ASC;`,
    )
    .all(cursor.createdAt, cursor.createdAt, cursor.id) as EventRow[];
}

/**
 * Translate a list of event rows into per-kind upsert/delete ID sets that
 * can be fed to {@link buildBoardSnapshotDelta}. Returns `null` if any event
 * payload fails to parse or the entity_kind/operation pair is unknown — the
 * caller treats `null` as a signal to fall back to the full-snapshot path.
 *
 * Parent-ascendant fan-in: when a task event fires, the parent epic must also
 * be included so derived fields (taskIds, counts, searchText) reach the
 * client. When a subtask event fires, the parent task and grandparent epic
 * must also be included. We pull payloads (`epic_id`, `task_id`) first and
 * fall back to a domain lookup for deletions or older events without those
 * fields.
 *
 * Dependency events fan in both endpoints' parents so blocked-by/blocks
 * derived arrays on the endpoints' epic/task records stay in sync.
 */
function eventsToCursorDelta(events: readonly EventRow[], domain: TrackerDomain): EventCursorDelta | null {
  const ideaIds = new Set<string>();
  const epicIds = new Set<string>();
  const taskIds = new Set<string>();
  const subtaskIds = new Set<string>();
  const dependencyIds = new Set<string>();
  const deletedEpicIds = new Set<string>();
  const deletedTaskIds = new Set<string>();
  const deletedSubtaskIds = new Set<string>();
  const deletedDependencyIds = new Set<string>();

  const includeTaskAndEpicForTaskId = (taskId: string, payloadEpicId: unknown): void => {
    taskIds.add(taskId);
    if (typeof payloadEpicId === "string" && payloadEpicId.length > 0) {
      epicIds.add(payloadEpicId);
      return;
    }
    const task = domain.getTask(taskId);
    if (task) {
      epicIds.add(task.epicId);
    }
  };

  const includeSubtaskWithAscendants = (subtaskId: string, payloadTaskId: unknown): void => {
    subtaskIds.add(subtaskId);
    let resolvedTaskId: string | null = null;
    if (typeof payloadTaskId === "string" && payloadTaskId.length > 0) {
      resolvedTaskId = payloadTaskId;
    } else {
      resolvedTaskId = domain.getSubtask(subtaskId)?.taskId ?? null;
    }
    if (resolvedTaskId !== null) {
      includeTaskAndEpicForTaskId(resolvedTaskId, undefined);
    }
  };

  const includeDependencyEndpointParents = (sourceId: unknown, sourceKind: unknown, targetId: unknown, targetKind: unknown): void => {
    const endpoints: Array<{ id: string; kind: string }> = [];
    if (typeof sourceId === "string" && sourceId.length > 0) {
      endpoints.push({ id: sourceId, kind: typeof sourceKind === "string" ? sourceKind : "" });
    }
    if (typeof targetId === "string" && targetId.length > 0) {
      endpoints.push({ id: targetId, kind: typeof targetKind === "string" ? targetKind : "" });
    }
    for (const endpoint of endpoints) {
      if (endpoint.kind === "subtask") {
        includeSubtaskWithAscendants(endpoint.id, undefined);
      } else {
        includeTaskAndEpicForTaskId(endpoint.id, undefined);
      }
    }
  };

  for (const event of events) {
    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(event.payload);
    } catch {
      return null;
    }

    const fields = (parsedPayload as { fields?: Record<string, unknown> })?.fields ?? {};

    switch (event.entity_kind) {
      case "idea": {
        // Use event IDs only. Comment payloads never enter the board stream.
        if (!["idea.created", "idea.updated", "idea.archived", "idea.commented", "idea.planned", "idea.released"].includes(event.operation)) return null;
        ideaIds.add(event.entity_id);
        break;
      }
      case "conversation": {
        if (event.operation !== "conversation.created" || typeof fields.epicId !== "string") return null;
        epicIds.add(fields.epicId);
        break;
      }
      case "epic": {
        if (event.operation === "epic.created" || event.operation === "epic.updated") {
          epicIds.add(event.entity_id);
        } else if (event.operation === "epic.deleted") {
          deletedEpicIds.add(event.entity_id);
        } else {
          return null;
        }
        break;
      }
      case "task": {
        if (event.operation === "task.created" || event.operation === "task.updated") {
          includeTaskAndEpicForTaskId(event.entity_id, fields.epic_id);
        } else if (event.operation === "task.deleted") {
          // Non-cascade task deletes carry `epic_id` in fields so the watcher
          // can fan-in the parent epic (taskIds / counts / searchText all
          // change). Cascade deletes omit `epic_id` because the matching
          // `epic.deleted` event already surfaces the epic-level change —
          // including the parent there would emit an upsert for a doomed
          // epic alongside its deletedEpicIds entry.
          if (typeof fields.epic_id === "string" && fields.epic_id.length > 0) {
            epicIds.add(fields.epic_id);
          }
          deletedTaskIds.add(event.entity_id);
        } else {
          return null;
        }
        break;
      }
      case "subtask": {
        if (event.operation === "subtask.created" || event.operation === "subtask.updated") {
          includeSubtaskWithAscendants(event.entity_id, fields.task_id);
        } else if (event.operation === "subtask.deleted") {
          deletedSubtaskIds.add(event.entity_id);
          // Parent task's subtasks list / searchText changed too: re-emit it.
          const parentTaskId = typeof fields.task_id === "string" && fields.task_id.length > 0
            ? fields.task_id
            : domain.getSubtask(event.entity_id)?.taskId ?? null;
          if (parentTaskId !== null) {
            includeTaskAndEpicForTaskId(parentTaskId, undefined);
          }
        } else {
          return null;
        }
        break;
      }
      case "dependency": {
        // Dependency entity_id is the composite "sourceKind:sourceId->dependsOnKind:dependsOnId".
        // The actual dependency row id lives in payload.fields.dependency_id (see
        // mutation-service.#dependencyEventFields). Without that field we cannot
        // safely surface the dependency delta — fall back.
        const dependencyId = fields.dependency_id;
        if (typeof dependencyId !== "string" || dependencyId.length === 0) {
          return null;
        }
        if (event.operation === "dependency.added") {
          dependencyIds.add(dependencyId);
        } else if (event.operation === "dependency.removed") {
          deletedDependencyIds.add(dependencyId);
        } else {
          return null;
        }
        includeDependencyEndpointParents(fields.source_id, fields.source_kind, fields.depends_on_id, fields.depends_on_kind);
        break;
      }
      default:
        return null;
    }
  }

  return {
    ideaIds: [...ideaIds],
    epicIds: [...epicIds],
    taskIds: [...taskIds],
    subtaskIds: [...subtaskIds],
    dependencyIds: [...dependencyIds],
    deletedEpicIds: [...deletedEpicIds],
    deletedTaskIds: [...deletedTaskIds],
    deletedSubtaskIds: [...deletedSubtaskIds],
    deletedDependencyIds: [...deletedDependencyIds],
  };
}

function tryEventCursorReconcile(
  db: Database,
  domain: TrackerDomain,
  cursor: EventCursor | null,
): EventCursorReconcileResult {
  if (cursor === null) {
    return { kind: "fallback", reason: "warm-up" };
  }

  if (isCursorStale(db, cursor)) {
    return { kind: "fallback", reason: "cursor-stale" };
  }

  const events = readEventsSinceCursor(db, cursor);
  if (events.length === 0) {
    return {
      kind: "ok",
      newCursor: cursor,
      delta: {
        ideaIds: [],
        epicIds: [],
        taskIds: [],
        subtaskIds: [],
        dependencyIds: [],
        deletedEpicIds: [],
        deletedTaskIds: [],
        deletedSubtaskIds: [],
        deletedDependencyIds: [],
      },
    };
  }

  const delta = eventsToCursorDelta(events, domain);
  if (delta === null) {
    return { kind: "fallback", reason: "event-parse-or-shape" };
  }

  const lastEvent = events[events.length - 1]!;
  return {
    kind: "ok",
    newCursor: { createdAt: lastEvent.created_at, id: lastEvent.id },
    delta,
  };
}

function readMtime(path: string): number {
  if (!existsSync(path)) {
    return 0;
  }
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export interface WalWatcherOptions {
  readonly db: Database;
  readonly databaseFile: string;
  readonly eventBus: BoardEventBus;
  /**
   * How long to coalesce successive mtime change events. Defaults to 150ms
   * which is small enough to feel real-time and large enough to absorb the
   * burst of write events that SQLite emits within a single transaction.
   */
  readonly debounceMs?: number;
  /**
   * Log every Nth reconcile failure at warn level. Defaults to 5.
   */
  readonly logEveryNthFailure?: number;
  /**
   * Optional logger override; defaults to `console.warn`. Used by tests to
   * assert failure-counter behavior without polluting stderr.
   */
  readonly logger?: (message: string, error: unknown) => void;
  /**
   * Optional snapshot builder override. Defaults to {@link buildBoardSnapshot}.
   * Tests inject a throwing or stubbed builder to exercise failure paths.
   */
  readonly buildSnapshot?: (domain: TrackerDomain) => BoardSnapshot;
  /**
   * When `true`, the watcher always runs the legacy full-snapshot diff path
   * even when a usable event cursor is available. Used by tests that verify
   * the fallback contract is bit-identical to the optimized path.
   */
  readonly forceFullSnapshotReconcile?: boolean;
  /**
   * Optional reconcile observer for tests. Reports which path each tick used,
   * along with the reason for any fallback. Production code ignores this.
   */
  readonly onReconcile?: (info: {
    readonly path: "event-cursor" | "full-snapshot";
    readonly reason?: string;
  }) => void;
  /**
   * Optional safety net for runtimes/filesystems that miss fs.watch events for
   * rapid SQLite WAL create/checkpoint cycles. When set, the watcher runs the
   * same reconcile path on this interval in addition to fs.watch notifications.
   */
  readonly pollIntervalMs?: number;
}

export interface WalWatcher {
  /**
   * Force a reconciliation outside the normal mtime-driven path. Useful for
   * tests and for kicking the watcher after a manual external change.
   */
  reconcile(): void;
  /**
   * Total number of reconcile failures since the watcher started. Exposed for
   * tests and operators; the watcher itself never throws.
   */
  readonly failureCount: () => number;
  close(): void;
}

export function startWalWatcher(options: WalWatcherOptions): WalWatcher {
  const debounceMs = options.debounceMs ?? 150;
  const logEveryNthFailure = Math.max(1, options.logEveryNthFailure ?? 5);
  const logger = options.logger ?? ((message: string, error: unknown): void => {
    // eslint-disable-next-line no-console
    console.warn(message, error);
  });
  const walFile = `${options.databaseFile}-wal`;
  const watchDir = dirname(options.databaseFile);
  const dbBaseName = basename(options.databaseFile);

  // Hoist TrackerDomain construction out of reconcile: build once and reuse
  // across ticks. The domain is a thin wrapper over the bun:sqlite Database
  // handle and holds prepared-statement caches — recreating it per tick burns
  // CPU on large boards. The handle stays valid for the lifetime of the
  // server, so re-binding is unnecessary.
  const domain = new TrackerDomain(options.db);
  const buildSnapshot = options.buildSnapshot ?? buildBoardSnapshot;

  // Read the cursor first so a peer committing during the snapshot is still
  // visible on the next tick. The same ordering matters after event pruning.
  let lastEventCursor: EventCursor | null = readLatestEventCursor(options.db);
  let lastSnapshot = buildSnapshot(domain);

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let failures = 0;
  let lastSuppressedInProcessWriteAt = 0;
  let lastReconcileAt = 0;
  // Tracks the most recently logged reconcile-failure message so the catch
  // block in reconcile() can emit a log on every distinct message even when
  // the modulo counter would otherwise throttle it. Empty string means "no
  // failure logged yet" — the first failure of any kind will surface.
  let lastLoggedFailureMessage = "";

  function publishChanges(changes: {
    ideas: readonly unknown[];
    epics: CollectionDiff;
    tasks: CollectionDiff;
    subtasks: CollectionDiff;
    dependencies: CollectionDiff;
  }, published: Record<string, unknown> | null): void {
    // The bus deduplicates idea revisions across *all* previous writes.
    const epics = suppressAlreadyPublishedDiff(changes.epics, published, "epics", "deletedEpicIds");
    const tasks = suppressAlreadyPublishedDiff(changes.tasks, published, "tasks", "deletedTaskIds");
    const subtasks = suppressAlreadyPublishedDiff(changes.subtasks, published, "subtasks", "deletedSubtaskIds");
    const dependencies = suppressAlreadyPublishedDiff(changes.dependencies, published, "dependencies", "deletedDependencyIds");
    if (!changes.ideas.length && !hasDiffChanges(epics, tasks, subtasks, dependencies)) return;
    options.eventBus.publishSnapshotDelta({
      repositoryId: domain.repositoryId(),
      generatedAt: Date.now(),
      source: "wal-watcher",
      ideas: changes.ideas,
      epics: epics.upserted,
      tasks: tasks.upserted,
      subtasks: subtasks.upserted,
      dependencies: dependencies.upserted,
      deletedEpicIds: epics.deletedIds,
      deletedTaskIds: tasks.deletedIds,
      deletedSubtaskIds: subtasks.deletedIds,
      deletedDependencyIds: dependencies.deletedIds,
    });
  }

  function reconcileChanges(published: Record<string, unknown> | null): void {
    const result = options.forceFullSnapshotReconcile
      ? { kind: "fallback", reason: "forced" } as const
      : tryEventCursorReconcile(options.db, domain, lastEventCursor);
    // Advance the cursor and baseline only after publication succeeds, so a
    // failed tick can retry the same changes on either path.
    if (result.kind === "ok") {
      options.onReconcile?.({ path: "event-cursor" });
      if (Object.values(result.delta).some(ids => ids.length)) {
        const delta = buildBoardSnapshotDelta(domain, result.delta);
        publishChanges({
          ideas: delta.ideas,
          epics: { upserted: delta.epics, deletedIds: delta.deletedEpicIds },
          tasks: { upserted: delta.tasks, deletedIds: delta.deletedTaskIds },
          subtasks: { upserted: delta.subtasks, deletedIds: delta.deletedSubtaskIds },
          dependencies: { upserted: delta.dependencies, deletedIds: delta.deletedDependencyIds },
        }, published);
      }
      lastEventCursor = result.newCursor;
      return;
    }

    options.onReconcile?.({ path: "full-snapshot", reason: result.reason });
    const cursor = readLatestEventCursor(options.db);
    const fresh = buildSnapshot(domain);
    publishChanges({
      ideas: diffById(lastSnapshot.ideas, fresh.ideas, { isLeaf: true }).upserted,
      epics: diffById(lastSnapshot.epics, fresh.epics, { isLeaf: false }),
      tasks: diffById(lastSnapshot.tasks, fresh.tasks, { isLeaf: false }),
      subtasks: diffById(lastSnapshot.subtasks, fresh.subtasks, { isLeaf: true }),
      dependencies: diffById(lastSnapshot.dependencies, fresh.dependencies, { isLeaf: true }),
    }, published);
    lastSnapshot = fresh;
    lastEventCursor = cursor;
  }

  function reconcile(): void {
    if (closed) {
      return;
    }
    lastReconcileAt = Date.now();
    const inProcessWriteAt = options.eventBus.lastInProcessWriteAt;
    const shouldSuppressInProcessTick =
      inProcessWriteAt > lastSuppressedInProcessWriteAt &&
      Date.now() - inProcessWriteAt <= IN_PROCESS_WAL_SUPPRESS_MS;

    try {
      reconcileChanges(shouldSuppressInProcessTick ? options.eventBus.lastInProcessSnapshotDelta : null);
      if (shouldSuppressInProcessTick) lastSuppressedInProcessWriteAt = inProcessWriteAt;
    } catch (error) {
      // Reconciliation must never crash the server. Errors here usually mean
      // the database is mid-write or a downstream snapshot builder threw; the
      // next mtime tick will retry.
      //
      // Logging policy: always log the first occurrence of every distinct
      // failure message so operators see new fault modes immediately, then
      // throttle subsequent identical messages via the modulo counter to
      // keep stderr quiet on persistent faults. Without the first-occurrence
      // guarantee, a transient one-shot failure with `logEveryNthFailure=5`
      // would be silenced entirely until four more identical failures piled
      // up — exactly the wrong signal for an operator.
      failures += 1;
      const failureMessage = error instanceof Error ? error.message : String(error);
      const isNewMessage = failureMessage !== lastLoggedFailureMessage;
      if (isNewMessage || failures % logEveryNthFailure === 0) {
        logger(`wal-watcher: reconcile failed (${failures} total failures)`, error);
        lastLoggedFailureMessage = failureMessage;
      }
    }
  }

  function scheduleReconcile(): void {
    if (closed) {
      return;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      reconcile();
    }, debounceMs);
  }

  // Track WAL mtime when available, so we only react to actual changes rather
  // than spurious watcher fires (e.g. atime-only updates on some filesystems).
  let lastWalMtime: number = readMtime(walFile);

  function maybeScheduleReconcile(): void {
    const currentMtime = readMtime(walFile);
    // mtime can equal 0 when the WAL was just checkpointed and removed; treat
    // any change (including transitions to/from 0) as worth reconciling.
    // Additionally, treat rapid sub-ms writes — where mtime is unchanged but
    // enough wall-clock time has elapsed since the last reconcile — as worth
    // reconciling. This prevents missed updates when two writes land in the
    // same filesystem mtime tick.
    const mtimeChanged = currentMtime !== lastWalMtime;
    const staleEnough = Date.now() - lastReconcileAt > debounceMs;
    if (mtimeChanged || staleEnough) {
      lastWalMtime = currentMtime;
      scheduleReconcile();
    }
  }

  // We watch the directory rather than the WAL file directly because the WAL
  // file can be unlinked (e.g. on checkpoint) which invalidates a direct
  // file watch on some platforms.
  let watcher: FSWatcher | null = null;
  const pollIntervalMs = options.pollIntervalMs;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  try {
    watcher = watch(watchDir, (_eventType, filename) => {
      if (closed) {
        return;
      }
      if (typeof filename === "string" && filename !== `${dbBaseName}-wal` && filename !== dbBaseName) {
        return;
      }
      maybeScheduleReconcile();
    });
    watcher.on("error", () => {
      // Best-effort; ignore transient watcher errors.
    });
  } catch {
    // Filesystem watch is best-effort. If it cannot be set up (e.g. read-only
    // filesystem), the watcher silently degrades and only `reconcile()` calls
    // will publish deltas.
    watcher = null;
  }

  if (typeof pollIntervalMs === "number" && Number.isFinite(pollIntervalMs) && pollIntervalMs > 0) {
    pollTimer = setInterval(() => {
      reconcile();
    }, pollIntervalMs);
  }

  return {
    reconcile,
    failureCount: (): number => failures,
    close(): void {
      closed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // Already closed.
        }
        watcher = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    },
  };
}
