# Machine contracts

Use `--toon` for compact agent replies or `--json` for JSON. Both accept the same JSON input files. Piped output defaults to JSON. In `quickstart`, `data.requiresToonForAgents` is false and `data.acceptedAliases` lists `update` for `skills update`.

## Base envelope

Every machine response uses the same top-level shape:

```text
ok: true|false
command: <stable command id>
data: <payload>
```

Most subcommand IDs are dot-namespaced (`task.list`, `sync.pull`). Root-level
commands use single tokens (`help`, `init`, `quickstart`, `wipe`, `version`).

`trekoon help <command>` and `trekoon <command> --help` return `data.topic`, `data.text` and `data.version`. Root help uses `topic: null`. An unknown topic returns `ok: false` and `error.code: unknown_command`.

`meta.storageRootDiagnostics` can appear even at the repository root. Check it for warnings, legacy databases and `recoveryRequired`. If recovery is required, stop writes and follow `operatorAction`. These diagnostics are independent of `--verbose`.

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

Omit `--verbose` for the default envelope. The CLI rejects the retired global `--compact` option.

Pass option values as separate arguments. When reporting an unknown option like `--typo=value`, the CLI shows `--typo=REDACTED`. This applies to messages and structured option fields, including commands that return `invalid_args` or `invalid_input`.

## Skills

`quickstart` lists one-time global skill installation, repository initialization and status in `data.bootstrapChecklist`. Both `machineExamples` and `powerUserCommands` include alternative install and update commands. The `alignedSkill` path is relative to the home directory or project root.

`skills.status` is read-only. Its `data` contains `cliVersion`, the bundled skill's `sourceDir`, `detectedAgents[]` and `entries[]`. A successful inspection can include conflicts or broken links. Check each entry separately.

| Entry fields | Meaning |
| --- | --- |
| `scope`, `label`, `path` | `global` or `local`, the shared directory (`anchor`) or an [agent name](commands.md#skills), and its absolute path. Legacy paths can repeat a label. |
| `kind`, `currentTarget` | `directory`, `link`, `other` or `missing`. The immediate link target is an absolute path, otherwise `null`. |
| `manager` | `trekoon`, `skills.sh`, `user` or `null` if no owner is known. |
| `status` | `ok`, `missing`, `broken`, `stale` or `conflict`. |
| `inSync`, `modified` | Does the full directory match the bundle? Has the project copy changed since Trekoon installed it? Each is a boolean or `null` if unavailable. |
| `version`, `cliMajor` | Skill version and supported CLI major from `SKILL.md`, each a string or `null`. |
| `compatibility` | `unknown` for missing or invalid metadata, `incompatible` for an unsupported CLI major. With a supported major, matching versions are `current` and different versions are `compatible`. |
| `older`, `fixes[]` | The older component (`cli` or `skill`), or `null` for equal or unknown versions. Suggested commands account for scope and manager. An empty list means no automatic suggestion. |

`skills.install` returns `sourcePath`, `selectedAgents[]` and `editorLinks[]`. Each link reports `editor`, `linkPath`, `linkTarget` and `action` (`created`, `refreshed` or `already_ok`). Agents that read the shared directory directly may have no link. Global installs include `global: true`, `sourceDir`, `globalAnchorPath` and `globalAnchorAction`. Project installs include `installedDir`, `installedPath`, `linked`, the first `linkPath` and `linkTarget` (or `null`), `outsideRepoLink`, `outsideRepoOverrideUsed` and `outsideRepoOverrideFlag`.

`skills.update` (also `trekoon update`) returns `sourceDir` and `entries[]`. Each entry includes `scope`, `label`, `path`, `manager`, `currentTarget`, `expectedTarget`, the pre-update `status` (including `not_installed` or `legacy`) and `action` (`ok`, `created`, `repointed`, `migrated` or `skipped`). With `--local` or a project CLI, entries cover the project only.

On `skill_conflict`, check `error.message` and any `data.path`, `kind`, `manager`, `modified` and `currentTarget` before retrying. For `outside_home_target` or `outside_repo_target`, inspect `linkRoot`, `effectiveTargetRoot`, `repoRoot` and `overrideFlag`. Only a project editor link can have a non-null override.

## Ideas

| Command | Success payload |
| --- | --- |
| `idea.create`, `idea.edit`, `idea.archive` | `data.idea` |
| `idea.list` | `data.ideas[]` for one status, newest creation first. Defaults to `open`. |
| `idea.show` | `data.idea` with `comments[]` in chronological order |
| `idea.comment` | `data.comment` with `id`, `ideaId`, `author`, `text` and `createdAt` |

An idea has `id`, `title`, `description`, `status`, `createdAt`, `updatedAt`, `revision`, `commentCount`, `epicId` and `taskIds`. Times are Unix milliseconds. Open ideas have `epicId: null` and `taskIds: []`. Ideas archived with an epic retain both links. Archiving an open idea leaves it unlinked. Only `open` ideas accept changes. `--clear-description` sets `description` to `""`. Idea commands mask credentials and private links but keep local paths, so planners can see the files people mention. Import errors also mask local paths.

The revision starts at 1. Each edit that changes a field, new comment, archive, release to Open or successful planning import increments it. Read `idea.show` after commenting to get the current revision. A stale `--revision` on edit or archive of an open idea returns `precondition_failed`. A closed idea returns `invalid_state` with its status and links.

To make a create or comment safe to repeat, pass a `--request-id`. Retrying the same input returns the existing idea or comment without another event. Create keys belong to the repository. Comment keys belong to an idea and author. Reusing a key for different input returns `invalid_input`.

## Lead-reviewed pilot epics

Full imports and `epic show` include `data.pilot` and `data.readiness` for a reviewed epic. In `epic show`, `data.pilot.tasks[key]` reports the task ID, current criteria, and `revision`. The plan keeps answered questions, readiness reports remaining holds, and `pilot resume` (with a role) shows current decisions and assignments.

In the default `epic show` overview, `data.tasks[].state` tracks the review workflow. If someone changed the status on the board, `manualStatus` reports that choice alongside it. A task can have `manualStatus: "accepted"` while its `state` is still `"review"`.

For [amendments](commands.md#amend-a-saved-pilot), pass `data.version` from the default `epic show` as `--ref` (`--view compact` exposes `data.epic.version` and `data.epic.status`). Every view includes `data.archived` for board archive state. A lead's `pilot history` (without `--task`) returns `data.planHistory[]` with prior plans, reasons, answers, and closure proof when present.

A pilot action uses the existing CLI envelope. `command` is `pilot.<verb>`.
Role issuance returns assignment information and writes the credential to a
new private file. A worker's `submit` names the current criteria revision
and includes an evidence map keyed by criterion ID. Use the returned
submission ID when recording a review, return or acceptance. See the
[pilot command guide](commands.md#pilot) for input shapes.

`epic.create` returns the saved ID in `data.epic.id`. A successful `pilot.submit` returns `data.submission`. Pass that value as `--ref` when reviewing the revision. Independent review requires `--decision approve` or `--decision request-changes --criterion <id>`. Reuse `--request-id` only for identical writes by the same participant. For closure supply `version`, `revision`, `observed` and `proof` keyed by feature criterion ID. Resume returns the original `featureProof` map and a `closure` record for new completions.

`pilot self --summary` returns the task ID, revision, state, claim flag, guidance, next action and inbox. Unflagged self-assignment and claim keep the full brief.

On `pilot brief` with lead action `verify`, `data.template` contains `submissionId` and a `checks` map. Replace every null with one `{"pass":"observed result"}` or `{"fix":"failure and correction"}`. Pass the same ID as `--ref`. The resulting state is `accepted` or `returned`. History retains the checks. On return, use `worker` and `handoff` to resume the assigned agent through the host.

Follow `data.guidance` on claim, brief and resume. For submission, subtask verification or closure, `data.template` contains the current revision and proof keys. Replace nulls with verified results. Add `--view guided` to brief or resume for `steps`.

On those three commands, `--summary` omits the legacy `next` label, reference commands, recent activity, the full plan and empty optional fields. It preserves current criteria, dependencies, blockers, inbox messages, evidence and templates. When `submission` is present, read `submission.id` and `submission.artifact` there. Empty board inboxes and unused optional reviews are omitted. Omit the flag for the full reply.

An epic without `data.pilot` is an earlier tracker record. Its saved tree and dependencies remain available through `epic show <id> --all` and `epic waves`. See [earlier epics and scripts](commands.md#earlier-epics-and-scripts) when updating an integration.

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

The unscoped queue considers reviewed tasks. The queue skips explicitly archived epics and manually accepted tasks. Manual holds never make a task ready. Reviewed epics also return `inFlight` for assigned work and pending review. When inspecting an earlier epic by ID, `nextCommand` points to its saved record.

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

By default, `epic list`, `task list` and `subtask list` return up to 10
items. They list `in_progress` first, then `todo`. Other statuses, when
requested, share the last group. Within each group, older items come
first, with ID as the tiebreaker.

All three lists exclude explicitly archived epics and their children before pagination unless you pass `--all`. Each row includes `archived`.

Task records in list, show, epic trees and waves use the board's status buckets. For a manual acceptance during review, the task reports `status: "done"`, `manualStatus: "accepted"` and `workflowState: "review"`. Briefs and pilot responses keep the review state in `state` alongside `manualStatus`. Both wave summaries and Markdown exports count this task as done. Check `archived` on the wave or export response and in the Markdown front matter.

Use `--cursor` as a zero-based offset. While `meta.pagination.hasMore` is
true, pass `meta.pagination.nextCursor` to the same query. On the last
page, `nextCursor` is `null`. To get all statuses in one response, use `--all` and omit
`--cursor`, `--limit` and `--status`.

Machine output also reports which defaults applied in `meta.defaults`,
the effective filters in `meta.filters` and the page size and number
returned in `meta.truncation`.

```text
ok: true
command: task.list
data:
  tasks[]: ...
meta:
  pagination: { hasMore, nextCursor }
```

## Reviewed plan import

`epic.create` requires `--from-file` and a top-level `pilot` object. Compare `data.fingerprint` between dry run and import. A successful `--summary` import returns the epic ID and version, fingerprint, counts, readiness with unresolved holds, warning and error counts, and next command. Dry runs and errors retain their details. The full import returns `epic`, `tasks`, `subtasks`, `dependencies`, `result.mappings`, `result.counts`, `pilot` and `readiness` in `data`. A dry-run returns `data.dryRun: true` and a preview without writing the plan. With `--quality warn|strict`, the preview and full import include the quality report. See the [plan file options](commands.md#structured-plans---from-file).

For [selected ideas](commands.md#plan-selected-ideas), `data.ideas` sits beside `data.pilot`. Plans without sources omit `data.ideas`.

- `--expect-ideas A,B` verifies the requested IDs against `selectedIds` in any order (each ID once). It is optional on create and required on `pilot amend` when adding sources; amendments accept only new IDs and keep all prior sources.
- Preview returns `selectedIds` and `sources[]` with `ideaId`, `revision` and `taskKeys`. Each selected ID must appear exactly once in each list. Every source needs at least one task key. The selection, revisions and mapping affect the fingerprint.
- Saving requires `data.readiness.status: ready`. Full import, `--summary` and `epic show` include `taskIds` on each source in `taskKeys` order. The source revision identifies the discussion used for planning. These original sources remain on the epic after release or replanning. Use `idea show` for current links and the latest revision.
- `precondition_failed` means a discussion changed. Reread it, confirm the revised scope and preview again. Missing, closed or invalid sources fail the entire import. A retry after a successful save reports the existing links. The epic, task links and idea changes commit together.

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
  archived: <boolean>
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

## Session

```bash
trekoon --toon session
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

With `--epic <id>`, a reviewed epic returns `epicId`, `archived`, `goal`, `tasks` and `next`. For an ordinary epic, read its status and blocked tasks from `epic` or, if explicitly archived, `archivedEpic`. With `--item <id>`, reviewed work returns `data.item` with `id`, `kind`, `parentEpicId`, `archived`, `entity` and `suggestedNext`. The entity is an epic overview or a task brief. Earlier work includes readiness.

In an unscoped session, `suggestions` lists up to three next actions based
on recovery, sync and task readiness. `sync.git` contains only `branchName`
and `headSha`. `sync.pendingConflicts` is scoped to the current branch and worktree.

The `next` task and its subtasks show the first line of each description,
up to 200 Unicode code points. A longer line ends in an ellipsis.
`descriptionTruncated` is true if the preview omits text or a line break.
The same limits apply to tasks and subtasks in an earlier epic's
`session --item <epic-id>` tree.

## Ideas on the board

The authenticated [board API](commands.md#board-api) includes `repositoryId` in snapshots, deltas and idea reads. Send it as `x-trekoon-repository-id` after bootstrap. The server rejects a mismatch with `409 repository_mismatch`.

`GET /api/ideas`, snapshots and live deltas use `ideas[]` summaries. They replace `description` with an optional `descriptionPreview` and omit comment bodies. Fetch `GET /api/ideas/{id}` for `data.idea` with its comments and optional `maskedFields`. The preview is a sibling field on this response. Omit masked fields from PATCH requests. Use `If-Match` with the revision you read.

Successful writes return `data.idea` or `data.comment` and `data.snapshotDelta`. A stale PATCH returns `409 precondition_failed` with `currentVersion`, `providedVersion` and `snapshotDelta` in `error.details`. Posting to a closed discussion returns `400 invalid_state` with a fresh delta. Keep the draft and check the latest discussion before retrying.

## Board status and archive

Both [board PATCH requests](commands.md#board-api) below require `If-Match` and an `x-trekoon-idempotency-key` header or `clientRequestId` body field. Keep the key for retries of the same request. Successful responses include `data.snapshotDelta`. Replaying the same request returns current data without publishing another change.

### Manual status

Send `{"status":"accepted"}` to `PATCH /api/tasks/{id}/status` for a reviewed task. Use its snapshot `revision` in `If-Match`. Reviewed values are `ready`, `in_progress`, `blocked` (Waiting), `review`, `returned`, `accepted` and `reopened`. For ordinary tasks use `version` and a [tracker status](commands.md#status-machine). A stale request returns `409 precondition_failed` with a fresh `error.details.snapshotDelta`.

On a reviewed epic, `pilot.tasks[]` exposes the override in `manualStatus` and `state` and keeps the underlying state in `workflowState`. The corresponding `progress.tasks[id]` includes `manualStatus`. Manual acceptance counts as done in task totals. Inspect review rounds for actual checks and the lead's verdict. Manual activity entries include `manual: true`, `previousStatus` and the actor `board user`.

### Epic archive

Read `epics[].archived` for board membership. The board groups completed and explicitly archived epics together. In the CLI, `epic show` sets `data.archived` only for explicit archiving. Archiving alone leaves `status`, `progress.phase` and the pilot review unchanged.

1. `GET /api/epics/{id}/archive` returns `data.epicId`, `version`, `fingerprint`, `tasks`, `finishedIdeas`, `unfinishedIdeas` and `unlinkedTasks`. Task rows contain `id`, `title`, `status` and `revision`. Unfinished idea summaries include `unfinishedTaskIds`. The unlinked list includes only unfinished tasks.
2. Send the preview's `version` in `If-Match` and a body such as `{"fingerprint":"<preview fingerprint>","releaseIdeaIds":["<unfinished idea ID>"]}` to `PATCH /api/epics/{id}/archive`. Omit `releaseIdeaIds` or send `[]` to keep all unfinished ideas linked.
3. The server checks the preview again in the write transaction. A task change can invalidate the fingerprint even if the epic version matches. On `409 precondition_failed`, fetch a fresh preview and ask for a new selection. Duplicate or ineligible IDs return `400 invalid_input`. A rejection leaves the epic and all ideas unchanged.

## Board history and proof

The authenticated [board API](commands.md#board-api) exposes public history.
Treat these fields as optional when reading older records.

- In `conversation`, an activity entry can include `submissionNumber`,
  `relatedTaskId`, `progress` and a `checks` map of criterion IDs to text.
  Use the recorded submission number to open a revision. Gaps in the
  history can leave the revision or progress unknown.
- In task `reviews`, each round keeps the recorded review and lead verdict.
  A structured verdict has `reason: null` and lists `pass` or `fix` text in
  `checks`. The board omits `checks` from verdicts and activity entries when
  no public checks remain. A linked reopening has `reopenedBy` with `actor`, `at`
  and `reason`. `resolvedBy` gives the accepted submission number or `null`.
- For task evidence and closure proof, download only when `status` is
  `available` and use the returned `href`. Board responses mask sensitive
  text and omit private criterion keys. The tracker keeps the original proof.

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

For a reviewed task, `data` contains the task criteria, revision, dependencies, state, holds and a `nextCommand` to resume with a matching role or inspect the public graph.

For an earlier task, the brief returns the recorded task and its blockers.

```text
ok: true
command: task.brief
data:
  task: { id, title, description, status, owner }
  epic: { id, title }
  blockedBy[]: { id, kind, title, status }
  nextCommand: trekoon --toon epic show <epic-id>
  standards: <contents of .trekoon/standards.md> | null
```

Use `--owner` to include the named owner’s board questions for this task.

## Migrations and backups

- `migrate.status` returns `currentVersion`, `latestVersion`, `applied[]` and `pending[]`. Use the length of `pending` for the count.
- `migrate.backup` returns `backupPath`, `bytes`, `timestamp`, `migrationVersion`, `latestVersion`, `retain`, `retainedCount` and `prunedPaths[]`. The [backup lock](commands.md#migrate-backup) can cause `database_busy` before any snapshot is created.
- `migrate.rollback` returns `fromVersion`, `toVersion`, `rolledBack` and `rolledBackMigrations[]`.

## Event pruning and wipe

`events.prune` reports `retentionDays`, `cutoffTimestamp`, `dryRun`, `archive`, `candidateCount`, `archivedCount`, `deletedCount` and `staleCursorCount`. On a dry run, check `candidateCount`. Both write counts stay zero even with `--archive`.

`wipe` without `--yes` returns `confirmation_required` and `data.storageDir`. With confirmation, `data.wiped` tells you whether the directory existed. The [deletion](commands.md#destructive-commands) includes backups in that directory.

## Sync status and pull

- `sync.status` returns `sourceBranch`, `sameBranch`, `ahead`, `behind`, `pendingConflicts` and `git` (`worktreePath`, `branchName`, `headSha`). Across branches, `ahead` counts events on the current branch and `behind` counts source events after this worktree's cursor. Both are zero on the same branch. Pending conflicts belong to the current branch and worktree.
- `sync.pull` returns `sourceBranch`, `sameBranch`, `scannedEvents`, `appliedEvents`, `createdConflicts`, `cursorToken` and `diagnostics`. Check `diagnostics.errorHints`, `staleCursor` and `quarantinedEvents` even on success.
- `sync.conflicts.list` returns `mode` and `conflicts[]` with fields such as `entity_id`, `field_name` and `resolution`. Use `--mode all` to see invalid events. `sync.conflicts.show` returns one `conflict` with `entityId`, `fieldName`, parsed values and the original `event` if available.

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
  oursValue: <local value recorded when the conflict was detected>
  theirsValue: <source branch value>
  wouldWrite: <theirsValue for theirs, oursValue for ours>
  dryRun: true
```

The conflict stays pending. `ours` leaves the live entity untouched, even if it has changed since the conflict was recorded.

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

An empty match returns `no_matching_conflicts`. A preview does not reserve the IDs. A later `--all` command evaluates the filters again. To apply only the IDs in `matchedIds`, resolve them individually.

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

Returned if the conflict is no longer pending when a single resolution runs.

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
  reason: unsupported_entity_kind | disallowed_field
  ...details
error:
  code: unsupported_entity_kind | disallowed_field
  message: <stable human-readable message>
```

Per-code details:

- `unsupported_entity_kind`
  - `data.entityKind`
- `disallowed_field`
  - `data.tableName`
  - `data.fieldName`
Older replies can include `row_not_found` with `tableName`, `entityKind` and `entityId`. A missing target row no longer prevents resolution.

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
| `backup_already_exists` | A snapshot already exists at that timestamp. Retry with a new timestamp. |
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
| `inspection_failed` | Trekoon couldn't inspect a skill, receipt or installer lock. |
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
| `migration_down_unsupported` | A rollback step is irreversible or would remove protected data or safeguards. See [rollback limits](commands.md#migrate-rollback). |
| `missing_asset` | Expected bundled asset (skill file, template) was not found. |
| `no_matching_conflicts` | `sync resolve --all` filters matched zero pending conflicts. |
| `not_found` | Requested entity (idea, epic, task, subtask, dependency) does not exist. |
| `orphaned_external_node` | Dependency graph contains a node that belongs to a different epic. |
| `outside_home_target` | A global skill destination resolves outside the home directory. |
| `outside_repo_target` | A project skill destination resolves outside the repository. |
| `permission_denied` | The scoped role cannot perform the requested action, or file-system access was denied. |
| `plan_decision_unresolved` | Historical plan check. An implementation task leaves a choice unresolved instead of resolving it or creating a blocking decision task. |
| `plan_epic_contract_missing` | Plan quality: the epic lacks a required outcome or proof. |
| `plan_source_not_durable` | Plan quality: a description depends on a temporary or machine-local source path. |
| `plan_subtask_not_closeable` | Historical plan check. A subtask lacks an explicit artifact or observable completion condition. |
| `plan_task_contract_missing` | Plan quality: a task lacks an outcome, proof or prerequisite result. |
| `plan_task_not_decomposed` | Historical plan check. A behavior-changing task has no closeable subtask decomposition. |
| `plan_verification_not_runnable` | Historical plan check. Verification lacked a command, manual steps or a reference to the parent task’s proof. |
| `precondition_failed` | The supplied version or discussion revision is stale. Check `currentVersion` and `providedVersion`. |
| `precondition_required` | `If-Match` header is required on a PATCH route but was omitted. |
| `repository_mismatch` | The board request names another repository. Reopen the original project's board. |
| `row_not_found` | Historical sync error for a missing target row. |
| `skill_conflict` | Skill setup would overwrite protected files or links, or destinations overlap. |
| `status_transition_invalid` | Requested status transition is not permitted by the status machine. |
| `stream_unavailable` | SSE snapshot stream is not available (board not initialised or shutting down). |
| `sync_failed` | A sync command failed. |
| `tracked_ignored_mismatch` | Worktree is tracked by Trekoon but its path is in `.gitignore`, or vice-versa. |
| `unauthorized` | Request lacks valid authentication credentials. |
| `unhandled_command` | Reserved for compatibility with earlier CLI versions. |
| `unknown_command` | Top-level command token is not recognised. |
| `unknown_option` | The command doesn't recognise the option. |
| `unsupported_entity_kind` | Sync resolve encountered an entity kind that the writer does not handle. |
| `update_failed` | Trekoon couldn't read, copy or relink the skill during an update. |
| `wrong_entity_type` | Operation requires a specific entity kind but a different kind was supplied. |

## Related docs

- [Quickstart](quickstart.md)
- [Command reference](commands.md)
- [AI agents and the Trekoon skill](ai-agents.md)
