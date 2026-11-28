# Machine contracts

Use `--toon` for agent loops. Use `--json` only when an integration explicitly
requires JSON.

## Base envelope

Every machine response uses the same top-level shape:

```text
ok: true|false
command: <stable command id>
data: <payload>
```

Most subcommand IDs are dot-namespaced (`task.list`, `sync.pull`). Root-level
commands use single tokens (`help`, `init`, `quickstart`, `wipe`, `version`).

`meta.storageRootDiagnostics` appears when storage resolves from a
non-canonical cwd.

### Envelope metadata (`--verbose`)

Contract metadata is omitted from machine output by default. Pass the global
`--verbose` flag to include it:

```bash
trekoon --toon --verbose task list
```

```text
ok: true
command: task.list
data: ...
metadata:
  contractVersion: "1.0.0"
  requestId: req-<stable-id>
```

`--compact` (the former metadata-stripping opt-in) is a deprecated no-op alias
kept for one release; slim output is now the default.

## Lead-reviewed pilot epics

`epic create --from-file` and `epic show` include `data.pilot` and
`data.readiness` for an enrolled epic. The former preserves the imported
plan with actual task IDs, revision numbers and stable criterion IDs.
The latter describes planning holds. Read `pilot resume` with the
participant's role for current decisions, assignments and next actions.

A pilot action uses the existing CLI envelope. `command` is `pilot.<verb>`.
Role issuance returns assignment information and writes the credential to a
new private file. A worker's `submit` names the current criteria revision
and includes an evidence map keyed by criterion ID. Use the returned
submission ID when recording a review, return or acceptance. See the
[pilot command guide](commands.md#pilot) for input shapes.

`epic.create` returns the saved ID in `data.epic.id`. A successful `pilot.submit` returns `data.submission`. Pass that value as `--ref` when reviewing the revision. To close the epic, pass a JSON object keyed by the feature criterion IDs to `pilot close --file`.

The raw status and ownership commands below also serve older tracker records. For lead-reviewed assignments, read the role-scoped `pilot.brief` and `pilot.resume` responses and act on the submitted revision.

## Ready queue

```bash
trekoon --toon task ready --limit 3
```

```text
ok: true
command: task.ready
data:
  candidates[]:
    task: { id, epicId, title, status, ... }
    readiness: { isReady, reason }
    blockerSummary: { blockedByCount, totalDependencies, blockedBy[] }
    ranking: { rank, blockerCount, statusPriority }
  blocked[]: (same shape, non-ready items)
  summary:
    totalOpenTasks
    readyCount
    returnedCount
    appliedLimit
    blockedCount
    unresolvedDependencyCount
```

## Reverse dependency walk

```bash
trekoon --toon dep reverse <task-or-subtask-id>
```

```text
ok: true
command: dep.reverse
data:
  targetId: <id>
  targetKind: task|subtask
  blockedNodes[]: { id, kind, distance, isDirect }
```

## Pagination

```bash
trekoon --toon task list --status todo --limit 2
trekoon --toon task list --status todo --limit 2 --cursor 2
```

Rules:

- `--cursor <n>` is offset-like pagination for `epic list`, `task list`, and
  `subtask list`
- Don't combine `--all` with `--cursor`
- Page using `meta.pagination.hasMore` and `meta.pagination.nextCursor`

```text
ok: true
command: task.list
data:
  tasks[]: ...
meta:
  pagination: { hasMore, nextCursor }
```

## Descendant cascade update

```bash
trekoon --toon epic update <epic-id> --all --status done
trekoon --toon task update <task-id> --all --status todo
```

Success:

```text
ok: true
command: epic.update | task.update
data:
  epic | task: { ...updated root row... }
  cascade:
    mode: descendants
    root: { kind: epic|task, id: <root-id> }
    targetStatus: done|todo
    atomic: true
    changedIds[]
    unchangedIds[]
    counts:
      scope
      changed
      unchanged
      blockers
      changedEpics
      changedTasks
      changedSubtasks
```

Failure (blocked descendants):

```text
ok: false
error:
  code: dependency_blocked
data:
  entity: epic|task
  id: <root-id>
  status: done|todo
  atomic: true
  changedIds[]
  unchangedIds[]
  blockerCount
  blockedNodeIds[]
  unresolvedDependencyIds[]
  blockers[]:
    sourceId
    sourceKind
    dependsOnId
    dependsOnKind
    dependsOnStatus
    inScope
    willCascade
```

Notes:

- `subtask update <subtask-id> --all --status done|todo` is accepted but
  returns the normal single-subtask payload (no descendants to traverse)
- Cascade is status-only; use separate commands for append/title/description

## Batch create and expand

Lead-reviewed plans use `epic create --from-file` with the [plan schema](commands.md#structured-plans---from-file). The inline examples below show the batch payload shape for ordinary records.

### `epic create` and `epic expand`

```bash
trekoon --toon epic create --title "..." --description "..." \
  --task "task-a|Task title|Task description" \
  --subtask "@task-a|task-a-sub-1|Subtask title|Subtask description"
trekoon --toon epic expand <epic-id> \
  --task "task-b|Task title|Task description" \
  --subtask "@task-b|task-b-sub-1|Subtask title|Subtask description"
```

```text
ok: true
command: epic.create | epic.expand
data:
  epic: { ... }                    # epic.create only
  epicId: <epic-id>                # epic.expand only
  tasks[]
  subtasks[]
  dependencies[]
  result:
    mappings[]: { kind, tempKey, id }
    counts: { tasks, subtasks, dependencies }
```

### `task create-many`

```bash
trekoon --toon task create-many --epic <epic-id> \
  --task "task-a|Task title|Task description"
```

```text
ok: true
command: task.create-many
data:
  epicId: <epic-id>
  tasks[]
  result:
    mappings[]: { kind: task, tempKey, id }
```

### `subtask create-many`

```bash
trekoon --toon subtask create-many --task <task-id> \
  --subtask "sub-a|Subtask title|Subtask description"
```

```text
ok: true
command: subtask.create-many
data:
  taskId: <task-id>
  subtasks[]
  result:
    mappings[]: { kind: subtask, tempKey, id }
```

## Status transition errors

Invalid transitions return:

```text
ok: false
error:
  code: status_transition_invalid
  message: "cannot transition <kind> <id> from '<from>' to '<to>'"
data:
  entity: epic|task|subtask
  id: <entity-id>
  fromStatus: <current-status>
  toStatus: <attempted-status>
  allowedTransitions[]: <valid targets from current status>
```

Transition details are in `data`, not `error.details`. `error` only has `code`
and `message`.

**Allowed bypass:** `task done` performs an atomic single-transaction direct
write to `done` from any non-`done` status (`todo`, `blocked`, `in_progress`),
emitting one `task.updated` event — there is no intermediate `in_progress`
event when starting from `todo`/`blocked`. This is the only sanctioned
bypass of the status-machine checker.

## Epic waves summary

```bash
trekoon --toon epic waves <epic-id> --summary
```

Counts-only progress view with no per-task arrays (replaces the removed
`epic progress` command):

```text
ok: true
command: epic.waves
data:
  epicId: <epic-id>
  title: <epic-title>
  waveCount
  summary:
    taskCount
    readyCount
    blockedCount
    doneCount
    blockedStatusCount
```

Without `--summary`, `epic waves` groups tasks into topological waves. Each
wave entry carries `blockedBy` ids, `owner`, `status`, and a `ready` flag
(there are no per-task `blocks` arrays), plus summary counts and graph
warnings (`dependency_cycle`, `cross_granularity_dependencies`,
`external_dependencies`).

## Task done

```bash
trekoon --toon task done <task-id>
```

```text
ok: true
command: task.done
data:
  completed: { id, epicId, title, status, owner }
  openSubtaskIds[]
  warning: "Warning: N subtask(s) still open." | null
  unblocked[]:
    id
    kind: task
    title
    status
    wasBlockedBy[]
  nextCandidate: { id, title } | null
  readiness:
    readyCount
    blockedCount
```

`nextCandidate` is an id/title pointer, not a full task tree. Read the next
task's brief with `task show <id> --all` (or `task brief <id>`) before
dispatching it.

## Session

```bash
trekoon --toon session [--epic <epic-id>]
```

```text
ok: true
command: session
data:
  diagnostics: { storageMode, recoveryRequired, recoveryStatus }
  sync:
    ahead
    behind
    pendingConflicts
    git: { branchName, headSha }
  next: { ...task preview...; descriptionTruncated } | null
  nextDeps[]
  readiness: { readyCount, blockedCount }
  suggestions[]: { command, reason }
```

`suggestions` holds up to 3 priority-ranked next actions based on recovery
state, sync status, and task readiness (replaces the removed `suggest`
command; honors `--epic` scoping). `sync.git` carries `branchName` and
`headSha` only. `next` descriptions are truncated to a one-line preview with
`descriptionTruncated: true` when clipped; `session --item <id>` epic trees cap
task/subtask descriptions at 200 characters the same way.

## Board question inbox and replies

For lead-reviewed epics, `pilot resume` and `pilot brief` return `data.boardInbox` alongside the private `inbox`.

`session --epic` returns `data.boardInbox` for ordinary epics. Its `label`
is `Lead inbox` by default or `Owner inbox` with `--owner`. Each item in
`questions` carries the original message ID, text, task ID, recipient and
recipient kind. Its `delivery` is `addressed` or `lead_fallback` after an
assignment change. Repeated reads return unanswered questions. A nonempty
inbox includes a `replyCommand` template. An ordinary `task brief` with
`--owner` filters the inbox to that task.

`epic.reply` returns the stored reply in `data.message`. Its `replyTo` identifies
the question. Reusing a request ID with the same actor, question and text
returns the same reply. A different payload with that ID yields `invalid_input`.
A different recipient or a revoked pilot role yields `permission_denied`.

## Subtask show

```bash
trekoon --toon subtask show <subtask-id>
```

```text
ok: true
command: subtask.show
data:
  subtask: { ...full subtask record... }
  parentTask: { id, title }
```

Unknown ids return `not_found`; task or epic ids return `wrong_entity_type`
with a hint.

## Task brief

```bash
trekoon --toon task brief <task-id> [--owner <lane>]
```

Generates a subagent handoff brief for one task. Human mode prints a
paste-ready prompt.

```text
ok: true
command: task.brief
data:
  task: { id, title, description, status, owner }
  epic: { id, title }
  blockedBy[]: { id, title, status }
  commands:
    claim: trekoon --toon task claim <task-id> --owner <lane>
    append: trekoon --toon task update <task-id> --append "<note>"
    done: trekoon --toon task done <task-id>
  standards: <verbatim .trekoon/standards.md contents> | null
```

When `--owner` is omitted, the literal placeholder `<owner>` is substituted
into the command strings. `standards` is `null` when `.trekoon/standards.md`
does not exist.

## Task claim

```bash
trekoon --toon task claim <task-id> --owner <owner>
trekoon --toon subtask claim <subtask-id> --owner <owner>
```

Atomically claims a task or subtask using SQL compare-and-swap. The single
UPDATE predicate ensures exactly one concurrent caller gets `claimed: true`.

Success (claimed):

```text
ok: true
command: task.claim | subtask.claim
data:
  claimed: true
  currentOwner: <owner>
  currentStatus: in_progress
  task | subtask: { ...full record... }
```

Not claimed (another owner holds it, or status is done/in_progress by others):

```text
ok: true
command: task.claim | subtask.claim
data:
  claimed: false
  currentOwner: <string> | null
  currentStatus: in_progress | done | todo | blocked
```

Note: `claimed: false` is a successful response (`ok: true`). The command
reports the current state, not an error condition. Check `data.claimed` to
distinguish the two cases.

Dependency gating on claim (cr-expert hardening): when the task or subtask is
in `blocked` or `todo` and has unresolved dependencies, the claim atomically
fails with `code: dependency_blocked` rather than flipping the row into
`in_progress`. This mirrors `task done` semantics so neither
forward-progress transition (`todo|blocked → in_progress` via claim,
`* → done` via `task done`) can bypass dependency resolution.

```text
ok: false
command: task.claim | subtask.claim
error:
  code: dependency_blocked
  message: "task cannot transition to in_progress while dependencies are unresolved"
data:
  unresolvedDependencyCount: <number>
  unresolvedDependencyIds: [<id>, ...]
  unresolvedDependencies: [{ id, kind, status }, ...]
```

The only intentional direct-status-write exception in the codebase remains
`MutationService.markTaskDoneAtomically`, which bypasses
`validateStatusTransition` for the `* → done` flip but still goes through
`assertNoUnresolvedDependenciesForStatusTransition` before issuing the UPDATE.
No other call site is permitted to write `status` directly without going
through the public transition checker.

## Owner field in updates

Task and subtask update payloads include `owner`:

```text
data:
  task | subtask:
    ...existing fields...
    owner: <string> | null
```

The board API accepts `owner` on `PATCH /api/tasks/{id}` and
`PATCH /api/subtasks/{id}`.

## Sync resolve dry-run

```bash
trekoon --toon sync resolve <conflict-id> --use ours|theirs --dry-run
```

```text
ok: true
command: sync.resolve
data:
  conflictId: <conflict-id>
  resolution: ours|theirs
  entityKind: epic|task|subtask
  entityId: <entity-id>
  fieldName: <conflicted field>
  oursValue: <current DB value>
  theirsValue: <source branch value>
  wouldWrite: <value that would be written>
  dryRun: true
```

No mutation occurs. The conflict stays pending.

## Sync batch resolve

```bash
trekoon --toon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>]
```

```text
ok: true
command: sync.resolve
data:
  resolution: ours|theirs
  resolvedCount: <number>
  resolvedIds: [<conflict-id>, ...]
  filters:
    entity: <entity-id> | null
    field: <field-name> | null
```

Human-mode note: `sync resolve --all --use theirs` asks for confirmation before
execution. Cancellation returns `error.code: cancelled` with the requested
`resolution`, `cancelled: true`, and the normalized `filters`.

When confirmation is required, execution is bound to the previewed conflict ID
set. If another process resolves one of those conflicts before the confirmed
write happens, the command fails with `error.code: conflict_set_changed`
instead of partially resolving a drifted batch.

## Sync batch resolve dry-run

```bash
trekoon --toon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>] --dry-run
```

```text
ok: true
command: sync.resolve
data:
  resolution: ours|theirs
  matchedCount: <number>
  matchedIds: [<conflict-id>, ...]
  filters:
    entity: <entity-id> | null
    field: <field-name> | null
  dryRun: true
```

No mutation occurs. Returns `no_matching_conflicts` error when no pending
conflicts match the filters.

## Sync resolve hardening errors

Recent `sync.resolve` hardening added explicit machine-visible failure modes for
race conditions and invalid persisted conflict targets.

### Single resolve — cancelled

Returned in human mode when the user rejects or times out a confirmation prompt.
Single-conflict prompts only appear for `--use theirs`.

```text
ok: false
command: sync.resolve
data:
  conflictId: <conflict-id>
  resolution: ours|theirs
  cancelled: true
error:
  code: cancelled
  message: "Resolution cancelled by user."
```

### Batch resolve — cancelled

Returned in human mode when the user rejects or times out the batch prompt.

```text
ok: false
command: sync.resolve
data:
  resolution: ours|theirs
  cancelled: true
  filters:
    entity: <entity-id> | null
    field: <field-name> | null
error:
  code: cancelled
  message: "Batch resolution cancelled by user."
```

### Single resolve — already_resolved

Returned when a conflict is still pending at preview time but another process
resolves it before the confirmed write happens.

```text
ok: false
command: sync.resolve
data:
  conflictId: <conflict-id>
  resolution: ours|theirs
  reason: already_resolved
error:
  code: already_resolved
  message: "Conflict '<conflict-id>' already resolved."
```

### Resolve write hardening errors

These surface as domain failures when persisted conflict metadata no longer maps
to a valid writable target.

```text
ok: false
command: sync.resolve
data:
  reason: unsupported_entity_kind | disallowed_field | row_not_found
  ...details
error:
  code: unsupported_entity_kind | disallowed_field | row_not_found
  message: <stable human-readable message>
```

Per-code details:

- `unsupported_entity_kind`
  - `data.entityKind`
- `disallowed_field`
  - `data.tableName`
  - `data.fieldName`
- `row_not_found`
  - `data.tableName`
  - `data.entityKind`
  - `data.entityId`

## Sync batch resolve — no_matching_conflicts error

Applies to both the execute and dry-run variants of `sync resolve --all`.
Returned when the given filters match zero pending conflicts.

```text
ok: false
command: sync.resolve
data:
  filters:
    entity: <entity-id> | null
    field: <field-name> | null
  reason: no_matching_conflicts
error:
  code: no_matching_conflicts
  message: "No pending conflicts match the given filters."
```

## Sync batch resolve — conflict_set_changed error

Returned in human mode when batch confirmation was based on one pending conflict
set but one or more of those conflicts were resolved before the confirmed write
was applied.

```text
ok: false
command: sync.resolve
data:
  filters:
    entity: <entity-id> | null
    field: <field-name> | null
  expectedConflictIds: [<conflict-id>, ...]
  availableConflictIds: [<conflict-id>, ...]
  reason: conflict_set_changed
error:
  code: conflict_set_changed
  message: "Pending conflicts changed before batch resolution could be applied."
```

## Error code registry

All machine-visible error codes emitted by Trekoon. Every `error.code` value in
any `ok: false` response will be one of the following strings. The registry
also covers graph-warning codes surfaced in `epic waves` `warnings[].code` and
plan-quality issue codes surfaced in `epic create` `data.quality.issues[].code`.

| Code | Description |
|---|---|
| `already_done` | Entity is already in `done` status; transition is a no-op. |
| `already_resolved` | Conflict was resolved by another process before this write. |
| `ambiguous_legacy_state` | A legacy (pre-`.trekoon`) worktree-local layout was detected; Trekoon never auto-resolves it. Follow the guidance message (snapshot or remove the stale files, then rerun `init`). |
| `backpressure` | SSE snapshot stream disconnected a slow client whose queued bytes exceeded the hard limit. |
| `backup_already_exists` | A backup file already exists at the target path; overwrite was not requested. |
| `backup_database_missing` | Source database file not found when attempting to create a backup. |
| `backup_failed` | Backup operation failed (I/O or copy error). |
| `cancelled` | Operation was cancelled by the user (e.g. confirmation prompt rejected). |
| `confirmation_required` | Human-mode operation requires explicit confirmation before proceeding. |
| `conflict_set_changed` | Batch conflict set changed between preview and confirmed write. |
| `cross_granularity_dependencies` | Graph warning: dependency edges mix task and subtask granularity; excluded from wave layering. |
| `database_busy` | SQLite database is locked; retry after a short wait. |
| `dependency_blocked` | Cascade update blocked because one or more descendants have unresolved dependencies. |
| `dependency_cycle` | Graph warning: the epic's task dependency graph contains a cycle. |
| `disallowed_field` | Sync resolve attempted to write a field that is not on the allow-list. |
| `external_dependencies` | Graph warning: dependency edges reach outside the epic; excluded from wave layering. |
| `events_failed` | Event log query or export failed. |
| `install_failed` | Skill installation failed (file copy or permission error). |
| `internal_error` | Unexpected internal error; inspect server logs for details. |
| `invalid_args` | Required positional arguments are missing or malformed. |
| `invalid_dependency` | Dependency edge is invalid (self-loop, wrong entity type, or duplicate). |
| `invalid_input` | One or more option values failed validation. |
| `invalid_path` | File path is invalid for the requested operation (e.g. path is a directory). |
| `invalid_source` | Source entity for a dependency or sync operation does not exist or is of wrong kind. |
| `invalid_state` | Entity or system is in a state that does not permit the requested operation. |
| `invalid_subcommand` | Unrecognised subcommand for this command group. |
| `migrate_failed` | Database schema migration failed. |
| `migration_down_unsupported` | Down-migrations are not supported; only forward migrations are allowed. |
| `missing_asset` | Expected bundled asset (skill file, template) was not found. |
| `no_matching_conflicts` | `sync resolve --all` filters matched zero pending conflicts. |
| `not_found` | Requested entity (epic, task, subtask, dependency) does not exist. |
| `orphaned_external_node` | Dependency graph contains a node that belongs to a different epic. |
| `outside_repo_target` | Skill install target path is outside the repository root. |
| `permission_denied` | File-system permission denied for the requested path. |
| `plan_decision_unresolved` | Plan quality: an implementation task leaves a choice unresolved instead of resolving it or creating a blocking decision task. |
| `plan_epic_contract_missing` | Plan quality: the epic description is missing a required execution contract section. |
| `plan_source_not_durable` | Plan quality: a description depends on a temporary or machine-local source path. |
| `plan_subtask_not_closeable` | Plan quality: a subtask lacks an explicit artifact or observable completion condition. |
| `plan_task_contract_missing` | Plan quality: a task lacks an owner or a required execution contract section. |
| `plan_task_not_decomposed` | Plan quality: a behavior-changing task has no closeable subtask decomposition. |
| `plan_verification_not_runnable` | Plan quality: verification is neither runnable nor an explicit manual or parent-linked proof. |
| `precondition_failed` | `If-Match` precondition header did not match the entity's current version. Error details include `currentVersion` and `providedVersion`. |
| `precondition_required` | `If-Match` header is required on a PATCH route but was omitted. |
| `row_not_found` | Sync resolve target row no longer exists in the database. |
| `status_transition_invalid` | Requested status transition is not permitted by the status machine. |
| `stream_unavailable` | SSE snapshot stream is not available (board not initialised or shutting down). |
| `sync_failed` | Sync pull or push operation failed. |
| `tracked_ignored_mismatch` | Worktree is tracked by Trekoon but its path is in `.gitignore`, or vice-versa. |
| `unauthorized` | Request lacks valid authentication credentials. |
| `unhandled_command` | Command matched a known group but no case handled the subcommand. |
| `unknown_command` | Top-level command token is not recognised. |
| `unknown_option` | An option flag passed to the command is not recognised. |
| `unsupported_entity_kind` | Sync resolve encountered an entity kind that the writer does not handle. |
| `update_failed` | Skill update failed (download, copy, or permission error). |
| `wrong_entity_type` | Operation requires a specific entity kind but a different kind was supplied. |

## Related docs

- [Quickstart](quickstart.md)
- [Command reference](commands.md)
- [AI agents and the Trekoon skill](ai-agents.md)
