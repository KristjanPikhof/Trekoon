# Command reference

Flags, defaults, and behavior for every Trekoon command. If you're looking for
the quickest way to get started, read [Quickstart](quickstart.md) first.

## Command surface

- `trekoon init`
- `trekoon board <open>`
- `trekoon help [command]`
- `trekoon quickstart`
- `trekoon epic <create|expand|list|show|search|replace|update|delete|waves|export|reply>`
- `trekoon pilot <action> <epic-id>` (see [Pilot](#pilot) for roles and actions)
- `trekoon session [--epic <epic-id> [--owner <name>]] [--item <id>]`
- `trekoon task <create|create-many|list|show|brief|ready|done|search|replace|update|delete|claim>`
- `trekoon subtask <create|create-many|list|show|search|replace|update|delete|claim>`
- `trekoon dep <add|add-many|remove|list|reverse>`
- `trekoon events prune [--dry-run] [--archive] [--retention-days <n>]`
- `trekoon migrate <status|rollback|backup> [--to-version <n>] [--retain <n>]`
- `trekoon sync status [--from <branch>]`
- `trekoon sync pull --from <branch>`
- `trekoon sync resolve <conflict-id> --use ours|theirs [--dry-run]`
- `trekoon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>] [--dry-run]`
- `trekoon sync conflicts <list|show> [--mode pending|all]`
- `trekoon skills install [--link --editor opencode|claude|codex|pi] [--to <path>] [--allow-outside-repo]`
- `trekoon skills install -g|--global [--editor opencode|claude|codex|pi]`
- `trekoon skills update`
- `trekoon wipe --yes`

## Global options

- `--json` — structured JSON output; also the default for non-TTY stdout when no explicit machine mode is passed
- `--toon` — TOON-encoded output (explicit opt-in, preferred for agent loops)
- `--verbose` — include envelope metadata (`contractVersion`, `requestId`) in machine output; omitted by default
- `--compact` — deprecated no-op alias (slim output is now the default), kept for one release
- `--help` — root and command help
- `--version` — CLI version

Global options work before or after the command:

```bash
trekoon --toon quickstart
trekoon quickstart --toon
```

Trekoon uses long-form flags for commands and subcommands. Root help and version
also accept `-h` and `-v`. Use canonical long option names such as
`--description` and `--dep` in prompts, scripts, docs, and reusable examples.

## Pilot

Use `trekoon pilot <action> <epic-id>` after importing a plan with a
top-level `pilot` object. Supply a private role with `TREKOON_ROLE_FILE`.
The role file belongs outside Git and is created at a new path. Each
worker receives only the path for its own assignment. Task references
accept the saved task ID or its plan key.

The [planning example](../.agents/skills/trekoon/reference/planning.md) creates a task with key `ui`. In the commands below, set `epic` to the ID returned by the import. Issue the lead role once. Keep the directory for future check-ins.

```sh
roles=$(mktemp -d)
trekoon pilot lead "$epic" --name lead --role-out "$roles/lead"
TREKOON_ROLE_FILE="$roles/lead" trekoon pilot resume "$epic"
TREKOON_ROLE_FILE="$roles/lead" trekoon pilot assign "$epic" --task ui --name reader-ui --role-out "$roles/worker"
```

The worker uses its own role to get the brief. After implementing and verifying the change, the worker submits the evidence.

```sh
TREKOON_ROLE_FILE="$roles/worker" trekoon pilot claim "$epic" --task ui
TREKOON_ROLE_FILE="$roles/worker" trekoon pilot submit "$epic" --task ui --file submission.json
```

For the example plan, a worker in a Git project could submit the following file. Use the current criteria revision from the brief, the real implementation commit, and the paths to the artifact and evidence you checked.

```json
{
  "criteriaRevision": 1,
  "summary": "Renewing the session retried the saved request once.",
  "artifact": "./renewal-trace.json",
  "evidence": {"resume": "./request-count.log"},
  "commits": ["<full implementation commit SHA>"],
  "gaps": []
}
```

Set `submission` to the returned submission ID (`data.submission` in machine output). The lead inspects that revision. To request a correction, use `pilot return` with the criterion and reason. After resubmission, use the new ID. Once the proof checks out:

```sh
TREKOON_ROLE_FILE="$roles/lead" trekoon pilot accept "$epic" --task ui --ref "$submission" --text "Checked the trace and counted one retry."
TREKOON_ROLE_FILE="$roles/lead" trekoon pilot close "$epic" --file proof.json
```

For this plan, `proof.json` maps the feature criterion `journey` to the evidence from a complete renewal journey, for example `{"journey":"./renewal-journey.log"}`. When another task needs the accepted result, include a delivery target at acceptance or use `pilot deliver` before assigning the dependent work.

For `submit`, the JSON object contains `criteriaRevision`, `summary`,
`artifact`, `evidence` keyed by criterion ID, `commits` and `gaps`. Use
full Git commit IDs, or a stable revision or snapshot in a non-Git project.
If the host forbids commits, explain the restriction in `commitException`.
A submission can name a gap so the lead can return the exact criterion.

| Action | Arguments and result |
| --- | --- |
| `lead`, `transfer`, `recover` | `--name <lead> --role-out <new-file>`. Transfer uses the current lead role. A local operator recovers a lost role by entering the epic ID in an interactive terminal. |
| `assign`, `reviewer` | `--task <id> --name <person> --role-out <new-file>`. To replace a worker or reviewer, pass the task revision from `pilot brief` with `--ref <revision>`. The old role loses access when the replacement succeeds. |
| `self`, `claim` | `--task <id>`. The lead can assign itself. The current assignee claims the task. |
| `resume`, `brief`, `history` | Resume with the current role. Use `--task <id>` to inspect one assignment, its expected result or earlier submissions and verdicts. |
| `submit` | `--task <id> --file <submission.json>`. Use the submission ID for subsequent review. |
| `review` | Independent reviewer records `--task <id> --ref <submission-id> --text <proof>`. |
| `return` | Lead records `--task <id> --ref <submission-id> --criterion <criterion-id> --text <correction>`. |
| `accept`, `deliver` | Accept with `--task <id> --ref <submission-id> --text <review-note>`. Supply `--target <accessible-revision-or-location>` at acceptance or publish it later with `deliver --task <id> --ref <submission-id> --target <location>`. |
| `resolve` | `--ref <zero-based-plan-question-index> --text <answer>`. The lead records the decision. |
| `criteria` | `--task <id> --file <criteria.json> --text <reason>`. The file contains an array of `{id,outcome,proof}` entries. |
| `subtask` | `--task <id> --ref <subtask-id> --text <verification>`. |
| `reopen`, `continue` | `--task <id> --text <reason>`. Continue a board pause without `--ref`. For a reopened prerequisite, pass `--ref <producer-id>` and record why its consumer can proceed. |
| `send` | `--target lead\|<task-id> --request-id <stable-id> --text <message>`. Select `--criterion question` or `--criterion handoff`. Reuse the same request ID for a retry. |
| `answer`, `ack` | Use the addressed message ID as `--ref`. Give the answer with `--text`. Acknowledging a question leaves it open. |
| `close` | `--file <proof.json>`. The lead supplies a map from feature criterion ID to verified proof. |

Trekoon records a digest for local artifact and evidence files present at submission. A changed or missing file requires resubmission. Use an absolute path, a path starting with `./`, or a `file:` URL to require a local file. For a remote or manual observation, record its stable revision and the evidence the lead can inspect.

A delivery target can be a readable file or a full commit from the submission. Trekoon checks the file digest or commit again when a consumer starts. For an external artifact, provide a stable HTTP(S) URL and a JSON file with `revision` matching the submitted artifact and `accessProof` explaining how the consumer’s access was verified.

Operators can set `TREKOON_PILOT_ENROLL=off` to disable new lead-reviewed imports while keeping existing epics available.

### Amend a saved pilot

The lead can finish a draft or revise the task graph with `pilot amend <epic-id> --file revised.json --ref <epic-version> --text "Reason and scope approval"`. Read the current version with `epic show`. Use the same file format as creation. Keep the keys of tasks that continue. Omit ordinary subtasks in the amendment, since existing steps stay with their parent. Removing a task from the file removes it from the active graph. Lead history retains the previous plan and the reason. A changed result requires fresh review for the task and its consumers.

## Board commands

`trekoon board open` starts a loopback-only server on `127.0.0.1` with a
random port, opens the browser, and returns the board URL plus a manual
fallback URL. An epic, task, or subtask link opens the linked item. On a
fresh visit the board opens the only current epic. If several are current,
it reopens your last active selection or asks you to choose. With no current
work it shows planned epics and recent completions. Search Archive to find
older work.

Board code (HTML, JS, CSS, fonts) comes from the running Trekoon install —
a global install serves the global package assets; a project-local install
serves the project-local package assets. Board data comes from the repo where
`trekoon board open` is invoked. Updating Trekoon updates the board bundle;
no per-repo asset copy is needed.

Security model:

- Every `board open` session gets a unique token
- Initial board HTML bootstrap accepts `?token={token}` once, sets an
  HttpOnly `trekoon_board_session` cookie, and redirects to the same URL
  without the token query parameter
- Board API requests must authenticate with the session cookie,
  `Authorization: Bearer {token}`, or `x-trekoon-token` header
- API routes reject token query parameters
- `/api/snapshot/stream` is authenticated by the session cookie
- Invalid tokens return `401`
- Static responses use `cache-control: no-store`

The board is a self-hosted single-page app (vanilla JS, bundled CSS and fonts,
no framework or CDN dependencies). Works fully offline. It is a human review
and correction console for active agent work, not the execution surface agents
should drive. Agents use the CLI to assign work, submit evidence, review revisions, and close the epic.

An epic opens with its goal, progress and conversation. The plan shows each
task’s owner and any unfinished prerequisite. Select a task to read its brief
and messages. On a phone, open Plan to choose a task, then use Back to plan
to return to its row. Board tools provide the list, Kanban and editing views.

You can read without posting. **Post comment** adds a note. Select **Ask a
question** to see who will receive it. The recipient sees the question at
their next check-in and can reply in the same conversation.

Board API endpoints (all require token authentication):

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/snapshot` | Full board state (epics, tasks, subtasks, deps, counts) |
| `GET` | `/api/snapshot/stream` | Server-sent events stream of `snapshot` and `snapshotDelta` events for live updates |
| `GET` | `/api/epics/{id}/conversation` | Read board-visible messages and recorded status changes |
| `POST` | `/api/epics/{id}/conversation` | Add a comment or ask a question about the epic or one of its tasks |
| `PATCH` | `/api/epics/{id}` | Update epic title, description, or status |
| `PATCH` | `/api/epics/{id}/cascade` | Atomically cascade an epic status update through descendants |
| `PATCH` | `/api/tasks/{id}` | Update task title, description, status, or owner |
| `PATCH` | `/api/subtasks/{id}` | Update subtask title, description, status, or owner |
| `POST` | `/api/subtasks` | Create subtask (requires taskId, title) |
| `DELETE` | `/api/subtasks/{id}` | Delete subtask |
| `POST` | `/api/dependencies` | Add dependency edge (sourceId, dependsOnId) |
| `DELETE` | `/api/dependencies?sourceId=...&dependsOnId=...` | Remove dependency |

To post, send `kind` (either `comment` or `question`), `text`, and an
optional `taskId`. Use the same `x-trekoon-idempotency-key` when retrying
a post. For a question, send the displayed `expectedRecipient`, for
example `{"kind":"owner","name":"Mira"}`. If the owner changes before the
post arrives, the server returns `409` so the sender can check the new recipient.

Board mutations from any source — board UI, CLI in another shell, or another
worktree — propagate to every connected client through the SSE stream. The CLI
side is driven by a WAL-watcher that diffs the snapshot when
`.trekoon/trekoon.db-wal` changes; in-process mutations publish deltas
directly. PATCH endpoints require `If-Match: <version>` for optimistic concurrency; RFC
7232 strong or `W/`-prefixed weak ETag forms are accepted, but the `*`
wildcard is not. A stale value returns `409` with `currentVersion` and
`providedVersion`. A missing `If-Match` header returns `428 Precondition
Required` with error code `precondition_required`.

Repos that already have an ignored `.trekoon/board` directory keep those files
on disk, but current Trekoon versions no longer read, create, refresh, or
delete them. Remove that directory manually only if you want to clean up the
old copied board bundle.

`trekoon board open` accepts `--reveal-token` to include the raw tokenized URL,
server token, and browser launch arguments in machine output. Other board
subcommands and flags are rejected. `TREKOON_BOARD_ASSET_ROOT` overrides the
asset source for tests and local development.

```bash
trekoon init
trekoon board open
trekoon --json board open
```

## Human views

List and show commands default to table output in human mode. Use
`--view compact` for pipe-friendly output.

- `epic list`, `task list`, `subtask list` support `--view table|compact`
- `epic show`, `task show` support `--view table|compact|tree|detail`

## List defaults and filters

These apply to `epic list`, `task list`, and `subtask list`:

- Default scope: open work only (`in_progress`, `todo`)
- Default limit: `10`
- Status filter: `--status in_progress,todo`
- Custom limit: `--limit <n>`
- Cursor pagination: `--cursor <n>`
- All rows and statuses: `--all`
- `--all` is mutually exclusive with `--status`, `--limit`, and `--cursor`

## Update modes

These direct mutations apply to ordinary tracker records. For a lead-reviewed epic, use [pilot actions](#pilot) for assignment, review, delivery, and closure.

`epic update`, `task update`, and `subtask update` support two modes depending
on whether you pass a positional ID.

### Bulk mode (no positional ID)

Target multiple rows directly with `--all` or `--ids`:

```bash
trekoon task update --all --status in_progress
trekoon task update --ids <task-1>,<task-2> --append "\nFollow-up note"
trekoon subtask update --all --status done
trekoon epic update --ids <epic-1>,<epic-2> --status done
```

Rules:

- `--all` and `--ids` are mutually exclusive
- Epics and subtasks support `--append`, `--status`, or both
- Tasks additionally support `--owner` (any combination of the three; at least one required)
- `--append` and `--description` are mutually exclusive
- Not one atomic transaction

### Cascade mode (with positional ID)

Close or reopen a whole tree from one root:

```bash
trekoon epic update <epic-id> --all --status done
trekoon epic update <epic-id> --all --status todo
trekoon task update <task-id> --all --status done
trekoon task update <task-id> --all --status todo
```

Rules:

- Updates the entity and all descendants atomically
- Only `--status done|todo` is supported
- Don't combine with `--ids`, `--append`, `--description`, or `--title`
- Unresolved external dependencies abort the whole update (`dependency_blocked`)
- Subtask cascade is accepted for consistency but just updates one subtask
- Success response includes `data.cascade` with changed/unchanged IDs and counts

## Epic create and expand

### Structured plans (`--from-file`)

Use the [complete plan example](../.agents/skills/trekoon/reference/planning.md). Include the top-level `pilot` object with the agreed outcome, feature criteria, and task criteria. Save the JSON in `.trekoon/plans/plan.json`, then check it before importing the same file.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --dry-run
trekoon --toon epic create --from-file .trekoon/plans/plan.json
```

Inspect `data.pilot` and `data.readiness` on the dry-run. An unanswered question with an empty or omitted `tasks` list holds the whole plan. A question naming task keys holds just those tasks. For each task dependency, record the graph edge and the result that the consumer needs. Incomplete plans can be saved with holds. Use [pilot amend](#amend-a-saved-pilot) to revise a saved plan.

File imports also support an optional text-quality report. If you use `--quality`, pass the same mode on the dry-run and import.

| Mode | Behavior |
|---|---|
| Omitted | Runs structural graph validation with no `data.quality` field. |
| `warn` | Adds the quality report and proceeds to dry-run validation or creation even when it contains errors. |
| `strict` | Rejects error-level findings before rows or events are written; warnings are reported and creation continues. |

The `data.quality` report contains `mode`, `handoffReady`, summary and coverage
counts, and path-specific `issues` with a code, severity, evidence, and
remediation. Checks cover required epic sections, owned task contracts,
behavior-task decomposition, runnable verification, closeable subtasks,
unresolved implementation choices, and temporary source paths. Stable issue
codes are `plan_epic_contract_missing`, `plan_task_contract_missing`,
`plan_task_not_decomposed`, `plan_subtask_not_closeable`,
`plan_verification_not_runnable`, `plan_decision_unresolved`, and
`plan_source_not_durable`. A requested report remains in failure data when
structural graph validation also fails. `--quality` requires `--from-file`;
missing or unsupported values return `invalid_input`.

`tasksWithSubtasks` in coverage makes behavior-task decomposition visible;
atomic docs, review, fixes, decision, research, and spike tasks are exempt.
Verification commands use explicit syntax rather than an executable allowlist:
wrap the command in backticks, prefix it with `$`, or introduce it with `run`,
then state the expected result.

The plan and task IDs live together in the repository's SQLite database.
Reopening Trekoon or switching to a linked worktree reads the same plan.
Pruning events preserves it. A `migrate backup` snapshot includes it. To
recover it in a separate checkout, restore the complete backup as described
under [migrate backup](#migrate-backup).

If validation fails, edit the reported field and repeat the dry-run. `--from-file <path>` accepts a regular file and enforces the plan-size cap. To read the same JSON through capped stdin, use `trekoon --toon epic create --from-file - < .trekoon/plans/plan.json`.

References: `@key` resolves a temp key declared in the same plan; any other
string is treated as an existing UUID. Temp keys share one flat namespace per
plan — prefix subtask keys with the parent task key to keep them unique (e.g.
`task-a-sub-1` under `task-a`). Unknown keys, missing fields, and invalid
statuses are rejected with per-path issues. `--from-file` is mutually exclusive
with the inline `--title/--description/--status/--task/--subtask/--dep`
options. Task owner is included in `session`, `task ready`, `task show`,
`epic show`, and `epic waves` outputs when present.

Machine-mode create/expand responses preserve stable
`EpicRecord`/`TaskRecord`/`SubtaskRecord` shapes, including `description`, plus
mappings and counts. File-plan create responses also include `data.quality`
when `--quality warn|strict` is requested.

### Inline specs

Inline pipe-delimited `--task`/`--subtask`/`--dep` specs still exist for tiny
graphs (`trekoon --toon epic create --title "..." --description "..." --task
"key|Title|Description"`), but they are not recommended — use `--from-file`,
which needs no escaping.

### Dry run (`--dry-run`)

Add `--dry-run` to either create form to validate without writing:

```bash
trekoon --toon epic create --from-file .trekoon/plans/plan.json --dry-run
```

On failure, fix the reported line in the plan file and rerun — issues are
reported per path (`$.tasks[3].status: ...`), so retries are one-line edits.

Dry-run validates the same graph as real create, including required fields,
existing refs, unknown `@temp-key` refs, duplicate edges, and cycles. With
`--quality`, it also returns the semantic quality report. It returns per-spec
`tempKey`/`title`/`status`/`owner`/`descriptionChars` plus total counts, and
writes no rows or events.

## Epic waves

```bash
trekoon epic waves <epic-id>
trekoon epic waves <epic-id> --summary
```

One-call graph validation after create/expand. Groups the epic's tasks into
topological waves (wave 1 has no in-epic prerequisites; wave N+1 depends only
on earlier waves) and returns, per task: `blockedBy` ids, `owner`,
`status`, and a `ready` flag. Also returns summary counts (`taskCount`,
`readyCount`, `blockedCount`, `doneCount`, `blockedStatusCount`) and graph
warnings
(`dependency_cycle`, `cross_granularity_dependencies`,
`external_dependencies`). Wave layering ignores statuses so it stays stable
mid-execution and matches the handoff wave-table structure.

`--summary` returns a counts-only progress view — `{ epicId, title, waveCount,
summary }` with no per-task arrays. It replaces the removed `epic progress`
command.

Boundary: layering and warnings only consider dependencies that touch the
epic's task ids. Pure subtask-to-subtask dependencies are not surfaced here;
per-task `ready` flags still account for them via readiness checks.

## Status machine

These transitions describe tracker status. Lead-reviewed tasks also require a role, a submission and a verdict before completion.

Statuses: `todo`, `in_progress`, `done`, `blocked`. The hyphenated `in-progress`
is no longer accepted.

| From | Allowed targets |
| --- | --- |
| `todo` | `in_progress`, `blocked` |
| `in_progress` | `done`, `blocked` |
| `blocked` | `in_progress`, `todo` |
| `done` | `in_progress` |

Invalid transitions return `status_transition_invalid` with the current status,
target status, and allowed transitions.

**Upgrading from 0.3.0:** Entities with legacy statuses like `in-progress` can
transition to any valid status without error.

## Owner field

Tasks and subtasks have an optional `owner` field. For tasks it can be set at
creation time, per task, or in bulk for ordinary records. On a lead-reviewed epic, issue the assignment with `pilot assign`.

```bash
trekoon task create --epic <epic-id> --title "..." --description "..." --owner "<lane>"
trekoon epic create ... --task "task-a|Title|Description||<lane>"
trekoon task update <task-id> --owner "<owner>"
trekoon task update --ids <task-1>,<task-2> --owner "<lane>"
trekoon subtask update <subtask-id> --owner "agent-2"
```

Owner values are trimmed; whitespace-only owner writes clear the owner to `null`. `task update <id> --all --status done|todo --owner <lane>` and `subtask update <id> --all --status done|todo --owner <lane>` are rejected because positional cascade syntax supports status only. Owner is also accepted on `PATCH /api/tasks/{id}` and `PATCH /api/subtasks/{id}`.

## Task claim

For a lead-reviewed epic, use `pilot claim`. The command below describes the ordinary tracker operation.

```bash
trekoon task claim <task-id> --owner <owner>
trekoon subtask claim <subtask-id> --owner <owner>
```

Atomically claim a task (or subtask) using a SQL compare-and-swap. Sets
`status=in_progress` and `owner=<owner>` only when:

- The task is in `todo` or `blocked` status, **and**
- The `owner` column is `NULL` or already equal to `<owner>` (re-entrant claim)

Two concurrent `task claim` calls racing on the same task return exactly one
`claimed: true`. The loser gets `claimed: false` with `currentOwner` and
`currentStatus` reflecting the winner's write.

`--owner` is required.

Response envelope:

```text
ok: true
command: task.claim | subtask.claim
data:
  claimed: true | false
  currentOwner: <owner> | null
  currentStatus: in_progress | todo | blocked | done
  task | subtask: { ...full record... }   # present only when claimed=true
```

When `claimed` is false, `task`/`subtask` is absent. `currentOwner` tells you
who holds the lock. `currentStatus` tells you why the claim failed (already
`done`, or `in_progress` by another owner).

## Task done

For a lead-reviewed epic, use `pilot accept`. The command below describes the ordinary tracker operation.

`trekoon task done <task-id>` marks a task complete and returns the next ready
candidate.

- Auto-transitions through `in_progress` when current status is `todo` or
  `blocked`, emitting two sync events for the intermediate step
- Reports newly unblocked downstream tasks (`data.unblocked`)
- Warns about incomplete subtasks (`data.warning`, `data.openSubtaskIds`)
- Returns `data.nextCandidate` as `{ id, title }` (or `null`); read the next
  task's full brief with `task show <id> --all` or `task brief <id>`

## Task brief

For a lead-reviewed epic, use `pilot brief`. The command below describes the ordinary tracker operation.

```bash
trekoon task brief <task-id> [--owner <lane>]
```

Generates a paste-ready subagent handoff brief for one task: full title and
description, epic context, direct blockers with statuses, and the exact
claim/append/done command sequence. `--owner` substitutes the lane name into
the commands; when omitted, the literal placeholder `<owner>` is used. When
`.trekoon/standards.md` exists, its verbatim contents are included (machine
`data.standards`; `null` when the file is absent).

## Subtask show

```bash
trekoon subtask show <subtask-id>
```

Returns the subtask record plus its parent task's `id` and `title`. Human mode
renders SUBTASK and PARENT TASK tables. Unknown ids return `not_found`; task or
epic ids return `wrong_entity_type` with a hint.

## Epic export

```bash
trekoon epic export <epic-id> [--path <path>] [--overwrite]
```

Writes a Markdown snapshot of the epic including tasks, subtasks, dependencies,
external node stubs, and warnings. The output is a point-in-time artifact; the
database remains the source of truth.

- Default path: `<worktree-root>/plans/<slugified-title>.md`
- `--path` with a file extension (e.g. `docs/plan.md`) creates that exact file
- `--path` without an extension (e.g. `docs/plans`) creates the default-named file inside that directory
- `--overwrite` resaves when the file already exists

Returns `epicId`, `path`, `overwritten`, and `summary` counts in structured
output.

## Session scoping

```bash
trekoon session --epic <epic-id>
```

Scopes readiness and opens the lead inbox for an ordinary epic. Add
`--owner <name>` to read that owner’s questions. `task brief <task-id> --owner <name>`
shows questions for just that assignment. In a pilot, use `pilot resume` or
`pilot brief` with your current role file.

## Reply to a board question

```sh
trekoon epic reply "$epic" --ref "$question" --text "The guide is ready." --request-id guide-ready
```

Run this command with your assigned `TREKOON_ROLE_FILE`. On older ordinary epics, supply `--owner <name>` or `--lead` instead. Use the question ID from your inbox and reuse the same request ID
when retrying. The board shows the reply under the question. If ownership
changed, the lead inbox identifies the original addressee. Reading or
answering a board question leaves the task’s execution status alone.

## Session item resolve

```bash
trekoon --toon session --item <id>
```

Resolves any epic/task/subtask id in one call. Returns
`item: { id, kind, parentEpicId, entity, readiness, suggestedNext }` where
`kind` is one of `epic|task|subtask`. Epic and task entities match the full
`epic show --all` / `task show --all` payloads (for a single subtask,
`subtask show <id>` is the narrower read). `readiness` is scoped to
`parentEpicId`. Replaces legacy show fallback cascades.

`session` also returns `data.suggestions` — up to 3 priority-ranked next
actions, each `{ command, reason }`, based on recovery state, sync status, and
task readiness. It replaces the removed `suggest` command and honors `--epic`
scoping.

## Sync commands

### `sync status`

```bash
trekoon --toon sync status [--from <branch>]
```

Reports ahead/behind counts and pending conflicts against a source branch.
Defaults to `--from main`.

### `sync pull`

```bash
trekoon --toon sync pull --from <branch>
```

Pulls tracker events from the source branch into the current worktree. Creates
conflicts when the same field was modified on both sides. `--from` is required.

### `sync resolve`

```bash
trekoon --toon sync resolve <conflict-id> --use ours|theirs [--dry-run]
trekoon --toon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>] [--dry-run]
```

Resolves a pending conflict. `--use ours` keeps the current DB value.
`--use theirs` applies the source-branch value (or deletes the entity for
delete conflicts).

- `--dry-run` previews the resolution without mutating the database
- In human mode, `--use theirs` shows a 30-second confirmation prompt. Single-
  conflict prompts include the field, current value, and incoming value.
- In human mode, batch `sync resolve --all --use theirs` shows a count-only
  confirmation prompt (`Resolve N conflict(s) using ...? [y/N]`). `--use ours`
  does not prompt. Toon mode skips all confirmation prompts.
- `--all` batch-resolves all pending conflicts. `--entity` and `--field` narrow
  the batch. `--all` and a positional conflict ID are mutually exclusive.

### `sync conflicts`

```bash
trekoon --toon sync conflicts list [--mode pending|all]
trekoon --toon sync conflicts show <conflict-id>
```

`list` defaults to `--mode pending`. Use `--mode all` to include resolved
conflicts.

## Migrate commands

### `migrate status`

```bash
trekoon --toon migrate status
```

Reports `currentVersion`, `latestVersion`, and pending migration count.

### `migrate rollback`

```bash
trekoon --toon migrate rollback [--to-version <n>]
```

Rolls back schema migrations one version (default) or down to `--to-version`.
Migrations 0004, 0005, and 0006 are irreversible (ALTER TABLE plus dependency
data cleanup). Rolling back below those versions errors with code
`migration_down_unsupported`. Take a backup first; restore by copying the
backup over `.trekoon/trekoon.db`.

### `migrate backup`

```bash
trekoon --toon migrate backup
trekoon --toon migrate backup --retain 5
```

Snapshots `.trekoon/trekoon.db` to a timestamped sibling file
(`trekoon.db.backup-<ISO8601>`) using SQLite `VACUUM INTO`. The source database
is opened read-only, so a backup never mutates live state. Returns
`backupPath`, `bytes`, `migrationVersion`, and `latestVersion` for machine
consumers. Backups stay inside `.trekoon/` and are gitignored along with the
rest of the directory.

`--retain <n>` keeps the last `n` timestamped backups; older siblings are
pruned in the same call. Default is `10`. Backups created within the same
millisecond produce a deterministic collision error that names the existing
file so operators can identify it.

To restore from a backup: stop any process holding the DB, then copy the
backup file over `.trekoon/trekoon.db`.

## Storage and durability

Trekoon stores all state in `.trekoon/trekoon.db` (SQLite, WAL mode). The
database file lives outside the git object store; never commit it. Open-time
PRAGMAs are tuned for read+write throughput:

- `journal_mode = WAL` — required for concurrent readers + a single writer.
- `synchronous = NORMAL` — paired with WAL per the
  [SQLite recommendation](https://www.sqlite.org/wal.html#performance_considerations).
  On a hard kernel/OS crash, the last few unfsynced transactions may be lost,
  but the database file itself never corrupts. To restore the pre-tuning
  behaviour (`synchronous = FULL`), set `TREKOON_SQLITE_DURABILITY=full`
  before invoking any `trekoon` command.
- `temp_store = MEMORY`, `mmap_size = 256 MiB`, `wal_autocheckpoint = 1000` —
  keep hot reads in-process and bound the WAL size under sustained writes.
- `cache_size` — defaults to 64 MiB per connection. Override with
  `TREKOON_SQLITE_CACHE_MIB=<N>` (non-negative integer) when memory is
  constrained.

These pragmas apply per open connection. Recovery path on suspected
corruption: `trekoon migrate backup`, then copy a known-good backup over
`.trekoon/trekoon.db`.

### Storage location edge cases

Storage resolves to `<shared-storage-root>/.trekoon`, where the shared root is
the parent of `git rev-parse --git-common-dir`. For normal repos that is the
primary worktree root, and all linked worktrees share it. Three layouts behave
differently:

- **Bare repos** — the shared root is the *parent directory of the bare
  directory*, so storage lands next to (not inside) the bare repo. Two bare
  repos in the same parent directory would share one Trekoon database; keep
  bare repos in separate parent directories.
- **Submodules** — `--git-common-dir` points into the superproject's
  `.git/modules/<name>`, so submodule storage lands inside the superproject's
  `.git` directory and is shared by that superproject's direct submodules.
- **Detached-HEAD worktrees** — mutations work normally, but their events
  record no branch name, so `sync status`/`sync pull` ahead/behind counts and
  conflict detection never see that work. Check out a branch in worktrees
  whose Trekoon activity you want to sync across branches.

## Related docs

- [Quickstart](quickstart.md)
- [AI agents and the Trekoon skill](ai-agents.md)
- [Machine contracts](machine-contracts.md)
