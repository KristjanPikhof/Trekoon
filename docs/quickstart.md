# Quickstart

Shortest path from zero to a working Trekoon workflow.

## Recommended human workflow

If you are driving Trekoon with an AI agent, the usual path is:

```text
/trekoon brainstorm: <topic>   # optional, design only
/trekoon plan <goal>
/trekoon <epic-id>
/trekoon <epic-id> execute
```

- Use `brainstorm:` when the design is still fuzzy. The agent should explore
  options, recommend a lean path, and wait for acceptance before creating
  Trekoon items.
- Use `plan` after you already have enough context from discussion,
  brainstorming, or research. Trekoon should turn that context into an
  execution-ready epic.
- Use `trekoon <epic-id>` to inspect the created epic, next ready work, and any
  blockers before starting execution.
- Use `execute` when you want the agent to keep working through the epic until
  it is done, all remaining work is blocked, or it needs your input.

The rest of this page is mostly the lower-level command surface that agents and
power users rely on.

## Start a lead-reviewed epic

The skill includes a `pilot` object in every plan. For a manual import,
include that object, dry-run the file, inspect the readiness holds, then import it. The command returns the
epic ID. Issue the first lead role outside the repository and use that role
to resume the epic.

```sh
roles=$(mktemp -d)
trekoon pilot lead "$epic" --name lead --role-out "$roles/lead"
TREKOON_ROLE_FILE="$roles/lead" trekoon pilot resume "$epic"
```

Workers receive a role for an assigned task. They can claim the work, submit
evidence and respond to a return. The lead accepts the exact submission and
identifies where its result is available. See the [pilot command guide](commands.md#pilot).

## Brainstorm before planning

Use the skill's brainstorm mode when you need design help before Trekoon
creates tracked work:

```text
/trekoon brainstorm: <topic>
```

Brainstorming is intentionally not a planning command. The agent should inspect
available context, compare a few approaches, ask focused questions, and preserve
accepted decisions. It should create no epics, tasks, subtasks, dependencies, or
status updates until you accept the design and ask it to plan.

## How storage works

Trekoon keeps one SQLite database per repository at `.trekoon/trekoon.db`. In
worktree setups, all worktrees share the same database because storage resolves
from the repository root.

Key points:

- `.trekoon` is gitignored. It's operational state, not source code.
- Outside git repos, Trekoon falls back to the current working directory.
- `worktreeRoot` is your checkout. `sharedStorageRoot` is the repo root that
  owns `.trekoon`.

## Initialize

```bash
trekoon init
trekoon --version
```

If an agent is driving the workflow:

```bash
trekoon --toon init
trekoon --toon sync status
```

Run `init` once per repository. It creates the shared storage root. If `sync status`
reports `recoveryRequired` or a tracked/ignored mismatch, fix the setup before
continuing.

## Open the board

```bash
trekoon board open
```

Starts a loopback-only server on `127.0.0.1`, opens the browser, and prints a
fallback URL. Board code (HTML, JS, CSS, fonts) comes from the running Trekoon
install; board data comes from the repo where the command is invoked. The board
works fully offline. To get an updated board UI, update Trekoon itself. Old
ignored `.trekoon/board` copies are left on disk but are no longer used.
The board returns to the last current epic you viewed. If there’s only one
current epic, it opens directly. Otherwise, choose an epic from the list.

Read the conversation alongside the plan. On a phone, tap **Plan** to see the
tasks. Select a task to see its owner, brief, and what it’s waiting on.
**Task details** also shows prerequisites, subtasks, and editing controls.

You can follow the work without posting. **Post comment** adds a note to the
conversation. If you want an answer, select **Ask a question**, then use the
button that names the recipient. Epic questions go to the lead. Task questions
go to the owner when available, or to the lead. They see your question at
their next check-in. Their reply appears directly below it.

For an ordinary epic, the lead checks `trekoon session --epic <id>`. A task
owner adds `--owner <name>`. Pilot workers and leads use
`trekoon pilot resume <id>`. Each pending question includes its reply command.

## Create work

```bash
trekoon --toon epic create --title "Agent backlog stabilization" --description "Track stabilization work" --status todo
trekoon task create --title "Implement sync status" --description "Add status reporting" --epic <epic-id> --status todo
trekoon subtask create --task <task-id> --title "Add cursor model" --status todo
```

Browse results:

```bash
trekoon task list
trekoon task list --status done
trekoon task list --limit 25
trekoon task list --all --view compact
```

## One-shot planning

If you already know the full epic tree, write a structured JSON plan file in
the gitignored `.trekoon/plans/` directory — values are passed verbatim
(pipes, regex characters, and newlines need no escaping), and a failed
validation is fixed by editing one line and rerunning:

```bash
mkdir -p .trekoon/plans
PLAN=.trekoon/plans/plan-$(date +%Y%m%d-%H%M%S).json
# write the plan JSON to $PLAN, then:
trekoon --toon epic create --from-file "$PLAN" --quality strict --dry-run
trekoon --toon epic create --from-file "$PLAN" --quality strict
trekoon --toon epic waves <epic-id>                        # wave table + graph warnings
```

Plan quality is opt-in for compatibility. Omitting `--quality` keeps the
existing output, `warn` reports issues and still creates, and `strict` blocks
error-level findings before writes. Reports include readiness, summary and
coverage counts, and path-specific issues. The installed Trekoon skill always
uses `strict` for the dry-run and real create from the same file.

See [Command reference: Structured plans](commands.md#structured-plans---from-file)
for the JSON shape. `--from-file <path>` requires a regular file and enforces the plan-size cap; `--from-file -` reads stdin through a capped reader. Never write
plan files anywhere else in the project. After creation, task owner is visible
in `session`, `task ready`, `task show`, `epic show`, and `epic waves` outputs
when present.

Later records can reference earlier ones with `@temp-key`, and the whole plan
is one atomic operation with mappings and counts in the response. (Inline
pipe-delimited specs still exist for tiny graphs, but plan files are the
recommended path.)

Trekoon accepts common aliases (`--desc` for `--description`, plus
`--deps`, `--dependency`, `--dependencies`, `--dependancy`, and
`--dependancies` for `--dep`). Treat them as recovery paths for agent input.
Use canonical `--description` and `--dep` in reusable prompts and scripts.

## Dependencies

```bash
trekoon dep add <task-id> <depends-on-id>
trekoon dep list <task-id>
```

## Batch commands

For larger updates, use batch commands instead of looping:

| Need | Command |
| --- | --- |
| Multiple tasks under one epic | `trekoon task create-many --epic <epic-id> --task ...` |
| Multiple subtasks under one task | `trekoon subtask create-many <task-id> --subtask ...` |
| Multiple dependency edges | `trekoon dep add-many --dep ...` |
| Expand an existing epic | `trekoon --toon epic expand <epic-id> ...` |

These validate the whole batch before applying, so a bad input fails the entire
operation instead of leaving partial state.

## Close or reopen a whole tree

```bash
trekoon epic update <epic-id> --all --status done
trekoon task update <task-id> --all --status done
```

Cascades atomically through all descendants. If any descendant has an unresolved
external dependency, the whole update fails with no partial writes. Works with
`--status done` and `--status todo` only; cascade mode rejects `--owner`, so use bulk task update for owner writes.

## Export an epic to Markdown

```bash
trekoon epic export <epic-id>
trekoon epic export <epic-id> --path docs/plan.md        # exact file
trekoon epic export <epic-id> --path docs/plans           # default name inside dir
trekoon epic export <epic-id> --overwrite
```

Writes a readable Markdown snapshot under `plans/` by default. With `--path`,
a file extension means "write this file"; no extension means "put the default-
named file in this directory". Use `--overwrite` to resave after the plan state
changes.

## Claim work atomically

When multiple agents or lanes work in parallel, use `claim` to avoid races:

```bash
trekoon task claim <task-id> --owner <owner>
trekoon subtask claim <subtask-id> --owner <owner>
```

Both commands use a SQL compare-and-swap: the claim succeeds only when the item
is `todo` or `blocked` and the owner is `NULL` or already set to `<owner>`.
The response includes `claimed` (true/false), `currentOwner`, `currentStatus`,
and the full entity record on success. Two concurrent claims return exactly one
`claimed=true`.

In Claude Code, keep parallel Trekoon `Bash` calls read-only unless the command
is an atomic `claim`. Run status updates and completion commands sequentially so
a failed transition does not cancel sibling mutations.

## Database backup and migration

Before any manual migration recovery, snapshot the database:

```bash
trekoon migrate backup
trekoon migrate backup --retain 5   # keep last 5 backups (default 10)
```

This writes a timestamped copy of `.trekoon/trekoon.db` next to the live file.
To check the current schema version or roll back:

```bash
trekoon migrate status
trekoon migrate rollback              # one version back
trekoon migrate rollback --to-version 1
```

## Check progress

```bash
trekoon epic waves <epic-id> --summary
trekoon --toon session --epic <epic-id>
```

`epic waves --summary` returns wave and task status counts. For a full
dependency picture — tasks grouped into execution waves with blocked-by links
and graph warnings — use `trekoon epic waves <epic-id>`. `session` includes
`suggestions`: priority-ranked next-action recommendations.

## Status machine

Trekoon enforces status transitions. The statuses are `todo`, `in_progress`,
`done`, and `blocked`.

| From | Allowed targets |
| --- | --- |
| `todo` | `in_progress`, `blocked` |
| `in_progress` | `done`, `blocked` |
| `blocked` | `in_progress`, `todo` |
| `done` | `in_progress` |

Direct jumps like `todo` to `done` are rejected. Use `task done` instead, which
auto-transitions through `in_progress`.

## Install the AI skill

```bash
trekoon skills install                # repo-local (default)
trekoon skills install -g             # global (~/.agents/skills/trekoon)
trekoon skills install --link --editor claude  # repo-local + editor symlink
```

After upgrading Trekoon, refresh installed skills:

```bash
trekoon update                        # alias for: trekoon skills update
```

For agent integration details, see [AI agents and the Trekoon skill](ai-agents.md).

## Pre-merge sync

Before opening or merging a PR:

```bash
trekoon --toon sync status
trekoon --toon sync pull --from main
trekoon --toon sync conflicts list
trekoon --toon sync conflicts show <id>
trekoon --toon sync resolve <id> --use theirs --dry-run
trekoon --toon sync resolve <id> --use ours|theirs
trekoon --toon sync resolve --all --use ours          # batch: all pending at once
trekoon --toon sync status
```

Always run `sync conflicts show` before resolving so you know what you're
overwriting. For uniform conflicts, `--all` resolves every pending conflict in
one command. Optional `--entity <id>` and `--field <name>` narrow the batch.
In human mode, `--use theirs` prompts for both single-conflict and batch
resolve. Single-conflict prompts include field/value details; batch prompts use
a count-only confirmation. All prompts time out after 30 seconds and default to
rejection. Toon mode skips prompts.

## What to read next

- [Command reference](commands.md) for flags, defaults, and behavior
- [AI agents and the Trekoon skill](ai-agents.md) for agent integration
- [Machine contracts](machine-contracts.md) for structured output schemas
