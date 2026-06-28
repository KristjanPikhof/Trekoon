# Command reference

Flags, defaults, and behavior for every Trekoon command. If you're looking for
the quickest way to get started, read [Quickstart](quickstart.md) first.

## Command surface

- `trekoon init`
- `trekoon board <open>`
- `trekoon help [command]`
- `trekoon quickstart`
- `trekoon epic <create|expand|list|show|search|replace|update|delete|progress|waves|export>`
- `trekoon session [--epic <epic-id>] [--item <id>]`
- `trekoon suggest [--epic <epic-id>]`
- `trekoon task <create|create-many|list|show|ready|next|done|search|replace|update|delete|claim>`
- `trekoon subtask <create|create-many|list|search|replace|update|delete|claim>`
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
- `trekoon serve` (experimental)

## Global options

- `--json` — structured JSON output; also the default for non-TTY stdout when no explicit machine mode is passed
- `--toon` — TOON-encoded output (explicit opt-in, preferred for agent loops)
- `--compact` — strips contract metadata from TOON/JSON envelopes
- `--compat <mode>` — explicit machine compatibility behavior
- `--daemon` — (experimental) route the call through a running `trekoon serve` daemon over a Unix socket; transparently falls back to the in-process CLI when no daemon is reachable. Equivalent to `TREKOON_DAEMON=1`.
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

## Board commands

`trekoon board open` starts a loopback-only server on `127.0.0.1` with a
random port, opens the browser, and returns the board URL plus a manual
fallback URL. When tracker data exists, the startup URL opens the epic with
the latest epic, task, or subtask activity.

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
should drive. Agents should continue to use Trekoon CLI commands and workflow
prompts for planning, claiming, status changes, and completion.

The board presents active work first: epics and per-epic tasks are grouped as
Todo, In Progress, and Blocked, then Recently Done appears below with four
items by default and Load more. Search includes active and completed matches.
UUID copy remains one-click but quiet, task details open as read-first work
briefs, and status correction is per item. Bulk workflow changes remain
CLI-first.

Board API endpoints (all require token authentication):

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/snapshot` | Full board state (epics, tasks, subtasks, deps, counts) |
| `GET` | `/api/snapshot/stream` | Server-sent events stream of `snapshot` and `snapshotDelta` events for live updates |
| `PATCH` | `/api/epics/{id}` | Update epic title, description, or status |
| `PATCH` | `/api/epics/{id}/cascade` | Atomically cascade an epic status update through descendants |
| `PATCH` | `/api/tasks/{id}` | Update task title, description, status, or owner |
| `PATCH` | `/api/subtasks/{id}` | Update subtask title, description, status, or owner |
| `POST` | `/api/subtasks` | Create subtask (requires taskId, title) |
| `DELETE` | `/api/subtasks/{id}` | Delete subtask |
| `POST` | `/api/dependencies` | Add dependency edge (sourceId, dependsOnId) |
| `DELETE` | `/api/dependencies?sourceId=...&dependsOnId=...` | Remove dependency |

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

### Temp-key rules

Temp keys in `--task` and `--subtask` share one flat namespace per `epic create` / `epic expand` invocation — reusing a key across any two records in the same call fails the batch. Prefix subtask keys with the parent task key to keep them unique (e.g. `task-a-sub-1` under `task-a`).

`task create-many` and `subtask create-many` use their own scoped namespaces, independent of each other and of `epic create`.

Compact shapes:

- `--task <temp-key>|<title>|<description>[|<status>[|<owner>]]`
- `epic create/expand --subtask <parent-ref>|<temp-key>|<title>|<description>[|<status>]`
- `subtask create-many --subtask <temp-key>|<title>|<description>[|<status>]`
- `--dep <source-ref>|<depends-on-ref>`

Task status defaults to `todo`; leave the field empty to set an owner with the
default status (`task-a|Title|Desc||<lane>`). A non-empty status must be one of
`todo`, `in_progress`, `done`, `blocked` — anything else fails fast, which also
catches fields shifted by an unescaped pipe.

For `epic create` / `epic expand`, never collapse a subtask into
`@parent|key|long title`. The fourth description field is required.

Escape any literal `|` inside field values as `\|`. A single bare `|` in a spec without an explicit `|<status>` field pushes trailing text into the status slot; invalid shifted statuses fail fast instead of creating bad records. Multi-pipe constructs like `||` fail loudly on the field-count check. See the planning skill for the full pipe-escape rules.

```bash
trekoon epic create \
  --title "Launch" \
  --task "task-a|First task|Description|todo|<lane>" \
  --task "task-b|Second task|Description|todo" \
  --subtask "@task-a|task-a-sub-1|First subtask|Description|todo" \
  --subtask "@task-b|task-b-sub-1|Second subtask|Description|todo"
```

Machine-mode create/expand responses preserve stable `EpicRecord`/`TaskRecord`/`SubtaskRecord` shapes, including `description`, plus mappings and counts.

### Structured plans (`--from-file`)

For large plans, skip compact specs entirely. Write the plan JSON to the
gitignored `.trekoon/plans/` directory with a timestamped name — the CLI
only reads the path you give it, and stray `plan.json` files do not belong
anywhere else in the repository:

```bash
mkdir -p .trekoon/plans
PLAN=.trekoon/plans/plan-$(date +%Y%m%d-%H%M%S).json
# write the plan JSON to $PLAN
trekoon --toon epic create --from-file "$PLAN" --dry-run
trekoon --toon epic create --from-file "$PLAN"
```

If validation fails, fix the offending line in the file and rerun the
dry-run — no need to rewrite the plan. The directory is gitignored and safe
to clean once the epic exists. `--from-file <path>` requires a regular file and enforces the plan-size cap before parsing; `--from-file -` reads the plan from stdin through the same capped reader:

```bash
trekoon --toon epic create --from-file - <<'EOF'
{ "title": "...", "description": "...", "tasks": [...] }
EOF
```

JSON shape (field values are passed verbatim — pipes, regex characters, and
newlines need no escaping):

```json
{
  "title": "Launch",
  "description": "Goal and scope...",
  "tasks": [
    { "key": "task-a", "title": "First task", "description": "...", "owner": "<lane>" },
    { "key": "task-b", "title": "Second task", "description": "...", "status": "todo" }
  ],
  "subtasks": [
    { "parent": "@task-a", "key": "task-a-sub-1", "title": "First subtask", "description": "..." }
  ],
  "deps": [{ "source": "@task-b", "dependsOn": "@task-a" }]
}
```

References use the same convention as compact specs: `@key` resolves a temp
key declared in the same plan; any other string is treated as an existing
UUID. Unknown keys, missing fields, and invalid statuses are rejected with
per-path issues. `--from-file` is mutually exclusive with the inline
`--title/--description/--status/--task/--subtask/--dep` options. Task owner is
included in `session`, `task ready`, `task next`, `task show`, `epic show`, and
`epic waves` outputs when present.

### Dry run (`--dry-run`)

Add `--dry-run` to either create form to validate without writing:

```bash
trekoon --toon epic create --from-file .trekoon/plans/plan-<datetime>.json --dry-run
```

On failure, fix the reported line in the plan file and rerun — issues are
reported per path (`$.tasks[3].status: ...`), so retries are one-line edits.

Dry-run validates the same graph as real create, including required fields, existing refs, unknown `@temp-key` refs, duplicate edges, and cycles. It returns per-spec `tempKey`/`title`/`status`/`owner`/`descriptionChars` plus total counts, and writes no rows or events.

## Epic waves

```bash
trekoon epic waves <epic-id>
```

One-call graph validation after create/expand. Groups the epic's tasks into
topological waves (wave 1 has no in-epic prerequisites; wave N+1 depends only
on earlier waves) and returns, per task: `blockedBy`/`blocks` ids, `owner`,
`status`, and a `ready` flag. Also returns summary counts (`taskCount`,
`readyCount`, `blockedCount`, `doneCount`) and graph warnings
(`dependency_cycle`, `cross_granularity_dependencies`,
`external_dependencies`). Wave layering ignores statuses so it stays stable
mid-execution; replaces the `epic progress` + `suggest` + `task ready`
validation sequence and matches the handoff wave-table structure.

Boundary: layering and warnings only consider dependencies that touch the
epic's task ids. Pure subtask-to-subtask dependencies are not surfaced here;
per-task `ready` flags still account for them via readiness checks.

## Status machine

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
creation time, per task, or in bulk:

```bash
trekoon task create --epic <epic-id> --title "..." --description "..." --owner "<lane>"
trekoon epic create ... --task "task-a|Title|Description||<lane>"
trekoon task update <task-id> --owner "<owner>"
trekoon task update --ids <task-1>,<task-2> --owner "<lane>"
trekoon subtask update <subtask-id> --owner "agent-2"
```

Owner values are trimmed; whitespace-only owner writes clear the owner to `null`. `task update <id> --all --status done|todo --owner <lane>` and `subtask update <id> --all --status done|todo --owner <lane>` are rejected because positional cascade syntax supports status only. Owner is also accepted on `PATCH /api/tasks/{id}` and `PATCH /api/subtasks/{id}`.

## Task claim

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

`trekoon task done <task-id>` marks a task complete and returns the next ready
candidate.

- Auto-transitions through `in_progress` when current status is `todo` or
  `blocked`, emitting two sync events for the intermediate step
- Reports newly unblocked downstream tasks (`data.unblocked`)
- Warns about incomplete subtasks (`data.warning`, `data.openSubtaskCount`)

## Epic progress

```bash
trekoon epic progress <epic-id>
```

Returns status counts (`total`, `doneCount`, `inProgressCount`, `blockedCount`,
`todoCount`), `readyCount`, and `nextCandidate`.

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

Scopes session readiness to a specific epic instead of the full tracker.

## Session item resolve

```bash
trekoon --toon session --item <id>
```

Resolves any epic/task/subtask id in one call. Returns
`item: { id, kind, parentEpicId, entity, readiness, suggestedNext }` where
`kind` is one of `epic|task|subtask`. Epic and task entities match the full
`epic show --all` / `task show --all` payloads; subtask entities are resolved
through this command because subtasks have no separate show command. `readiness`
is scoped to `parentEpicId`. Replaces legacy show fallback cascades.

## Suggest

```bash
trekoon suggest [--epic <epic-id>]
```

Returns up to 3 priority-ranked next-action suggestions based on recovery state,
sync status, task readiness, and epic progress. Categories: `recovery`, `sync`,
`execution`, `planning`. Each suggestion includes `action`, `command`, and
`reason`.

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

## Daemon (experimental)

`trekoon serve` runs Trekoon as a long-lived process listening
on a Unix-domain socket inside `<storage-root>/.trekoon/daemon.sock`. The
daemon holds the SQLite connection in memory, so subsequent invocations skip
Bun startup, module load, migration probes, and database open.

Status: **experimental**. Not on by default. The default one-shot CLI behavior
is unchanged whether or not the daemon is running.

Activate the client with one of:

```bash
TREKOON_DAEMON=1 trekoon session
trekoon --daemon session
```

If no daemon is reachable, the client transparently falls back to the in-process
one-shot path. Calls run against the daemon return envelopes equivalent to the
in-process call modulo:

- The per-request `requestId` and `persistedAt` fields.
- Environment variables. The client's `process.env` is **not** forwarded over
  the socket; the daemon process uses the environment captured at `trekoon
  serve` startup. If a command's behavior depends on an env var (e.g. an
  override flag), set it before launching the daemon — not on the client side.

The daemon request contract is `{argv, cwd}` only — there is no per-call env
channel. This narrows the secret-leak surface area and keeps the equivalence
claim crisp.

Security:

- Socket file mode `0o600`; parent `.trekoon/` directory forced to `0o700`.
- The umask is tightened to `0o077` around `server.listen()` so the socket
  inode is created with restrictive perms (no TOCTOU window before chmod).
- Daemon error envelopes return a sanitized message only — no stack trace,
  which would otherwise leak filesystem paths or secret-bearing error text.
  Stacks are still routed to the daemon's local `console.error` for operator
  debugging.
- Client env is not transmitted over the socket (see equivalence note above).
- Stale sockets from prior crashes are unlinked at startup.
- On `Ctrl-C` / `SIGTERM` the socket is unlinked and the cached database
  connection is closed.

Performance (see `bench/daemon-session.ts`): daemon median < 10 ms,
cold one-shot median > 50 ms — roughly a 5–10× latency reduction for
repeated calls by reusing the held-open SQLite connection.

## Related docs

- [Quickstart](quickstart.md)
- [AI agents and the Trekoon skill](ai-agents.md)
- [Machine contracts](machine-contracts.md)
