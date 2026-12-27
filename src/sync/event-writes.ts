import { randomUUID } from "node:crypto";

import { type Database } from "bun:sqlite";

import { persistGitContext, resolveGitContext, type ResolvedGitContext } from "./git-context";

interface EventRecordInput {
  readonly entityKind: string;
  readonly entityId: string;
  readonly operation: string;
  readonly fields: Record<string, unknown>;
  readonly manualStatus?: { actor: string; previousStatus: string } | undefined;
}

interface EventWriteContext {
  readonly git: ResolvedGitContext;
  nextTimestamp: number;
  /**
   * Transaction-scoped guard: `persistGitContext` upserts the same
   * (worktree_path, branch_name, head_sha) row on every call, so doing it
   * once per appended event row is wasted IO under bulk creates. The first
   * `appendEventWithGitContext` inside the transaction flips this to `true`;
   * subsequent appends within the same write lock skip the upsert. Per-event
   * rows still carry `git_branch` / `git_head` from `context.git`, so the
   * events-table contract is unchanged.
   */
  gitPersisted: boolean;
}

const transactionEventContexts: WeakMap<Database, EventWriteContext> = new WeakMap();

/**
 * Compute the next safe event timestamp INSIDE a write lock.
 *
 * Must only be called after BEGIN IMMEDIATE has been issued on `db`.
 * Reading the max(created_at) while holding the write lock guarantees no
 * concurrent writer can commit a higher timestamp between the read and the
 * subsequent INSERT, preventing (created_at, id) collisions.
 */
export function nextEventTimestamp(db: Database): number {
  // An entity and its event must use the same time even if the clock ticks between writes.
  const context = transactionEventContexts.get(db);
  if (context) return context.nextTimestamp;

  const now: number = Date.now();
  const latestEvent = db
    .query(
      `
      SELECT created_at
      FROM events
      ORDER BY created_at DESC, id DESC
      LIMIT 1;
      `,
    )
    .get() as { created_at: number } | null;

  if (!latestEvent) {
    return now;
  }

  return Math.max(now, latestEvent.created_at + 1);
}

/**
 * Execute `fn` inside a transaction event context, computing the event
 * timestamp AFTER the write lock is held (i.e. after BEGIN IMMEDIATE).
 *
 * The caller MUST resolve the git context BEFORE entering the write
 * transaction and pass it in via `git`. This keeps the (potentially slow)
 * `git branch` / `git rev-parse` subprocesses outside the SQLite write lock,
 * so concurrent writers on a cold git-context cache do not serialize on
 * subprocess invocations behind BEGIN IMMEDIATE.
 *
 * Only `nextEventTimestamp(db)` runs inside the lock — reading
 * `MAX(created_at)` while the write lock is held is what guarantees no
 * concurrent writer can commit a higher timestamp before our INSERT.
 *
 * If a context is already active for this database connection (nested call),
 * `fn` is invoked directly so the outer context's monotonic counter is
 * reused; the supplied `git` argument is ignored in that case.
 *
 * @param db   - The database connection that is already inside BEGIN IMMEDIATE.
 * @param git  - Pre-resolved git context (resolved BEFORE the write lock).
 * @param fn   - The transaction body to run.
 */
export function withTransactionEventContext<T>(db: Database, git: ResolvedGitContext, fn: () => T): T {
  const existingContext: EventWriteContext | undefined = transactionEventContexts.get(db);
  if (existingContext) {
    return fn();
  }

  // Compute the timestamp NOW — the write lock is already held. The git
  // context was resolved by the caller before BEGIN IMMEDIATE, so no
  // subprocess invocations happen here.
  const nextTimestamp: number = nextEventTimestamp(db);
  const resolvedGit: ResolvedGitContext = { ...git, persistedAt: nextTimestamp };
  const context: EventWriteContext = { git: resolvedGit, nextTimestamp, gitPersisted: false };

  transactionEventContexts.set(db, context);

  try {
    return fn();
  } finally {
    transactionEventContexts.delete(db);
  }
}

/** Append a single event to the events table with git context. Returns the event ID. */
export function appendEventWithGitContext(
  db: Database,
  cwd: string,
  input: EventRecordInput,
): string {
  const context: EventWriteContext | undefined = transactionEventContexts.get(db);
  const now: number = context?.nextTimestamp ?? nextEventTimestamp(db);
  const git: ResolvedGitContext = context?.git ?? resolveGitContext(cwd, now);
  const eventId: string = randomUUID();

  // Bulk mutations append many events under one BEGIN IMMEDIATE write lock.
  // persistGitContext upserts the same (worktree_path, branch_name, head_sha)
  // row every call, so we only need it once per transaction. Inside a
  // transaction context the first call flips `gitPersisted` to `true` and
  // subsequent appends skip the redundant upsert. Single-event paths (no
  // active transaction context) still upsert on every call — preserving
  // existing behaviour for direct callers like sync-helpers.
  if (context === undefined) {
    persistGitContext(db, git, now);
  } else if (!context.gitPersisted) {
    persistGitContext(db, git, now);
    context.gitPersisted = true;
  }

  if (context) {
    context.nextTimestamp += 1;
  }

  db.query(
    `
    INSERT INTO events (
      id,
      entity_kind,
      entity_id,
      operation,
      payload,
      git_branch,
      git_head,
      created_at,
      updated_at,
      version
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1);
    `,
  ).run(
    eventId,
    input.entityKind,
    input.entityId,
    input.operation,
    JSON.stringify({ fields: input.fields, manualStatus: input.manualStatus }),
    git.branchName,
    git.headSha,
    now,
    now,
  );

  return eventId;
}
