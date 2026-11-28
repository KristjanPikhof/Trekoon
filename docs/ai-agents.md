# AI agents and the Trekoon skill

How to wire an AI agent into Trekoon so it can plan work, execute it, and keep
task state current as it goes.

## What the skill does

The bundled `trekoon` skill is the operating guide for agents. It teaches the
agent to:

- use explicit `--toon` on Trekoon commands (non-TTY without `--json`/`--toon` stays JSON for compatibility)
- prefer the smallest read that answers the question
- treat explicit `brainstorm:` requests as design-only until the user accepts a
  direction
- use batch planning commands when possible
- append progress and blocker notes instead of rewriting descriptions
- preview scoped replace before `--apply`
- treat `.trekoon` as shared repo-scoped state
- use harness-local todo/task tools as a live progress display while keeping
  Trekoon as the durable source of truth
- use subagents by default for meaningful work that can run independently when
  the harness exposes them
- keep small or tightly coupled tasks in the parent agent so the main context
  stays available for orchestration and decisions

The skill ships with reference guides so the agent can handle the full
plan-to-completion workflow from one install:

```
.agents/skills/trekoon/
  SKILL.md                      <- command router and operating contract
  reference/
    harness-primitives.md       <- universal agent/task/question/review primitives
    brainstorming.md            <- design-only exploration before planning
    planning.md                 <- decomposition, writing standard, validation
    execution.md                <- graph reading, lane dispatch via task brief, verification
```

The command shape determines what the agent loads:

| User command | Required references |
| --- | --- |
| `/trekoon brainstorm: <topic>` | `brainstorming.md`; after acceptance, `harness-primitives.md` and `planning.md` |
| `/trekoon plan <goal>` | `harness-primitives.md`, then `planning.md` |
| `/trekoon <id>` | `SKILL.md` only, unless deeper analysis is needed |
| `/trekoon <id> analyze` | `SKILL.md` plus targeted Trekoon reads |
| `/trekoon <id> execute` | `harness-primitives.md`, then `execution.md` |

`brainstorming.md` keeps early design work out of the tracker until the user
accepts a direction. `harness-primitives.md` is loaded before planning or
execution because those modes may need structured questions, local progress
displays, subagent delegation, review agents, and runtime-specific
orchestration.

## Lead and worker roles

For an enrolled epic, pass the worker its epic ID, task ID and the path of
its private role file through `TREKOON_ROLE_FILE`. Run `pilot claim` to
receive its brief. Follow the host project's commit rules and include the
exact commits or versioned artifacts in the submission. A worker who loses
context can run `pilot resume` with the same role. A new assignee receives
a new role and can retrieve earlier feedback with `pilot history`.

The lead checks the specific submission and returns any unmet criterion.
A later acceptance names the corrected submission. Ask the user before
changing an agreed outcome. The [pilot command guide](commands.md#pilot)
covers the assignment and review commands.

## Respond to board questions

At an ordinary epic check-in, read `data.boardInbox` from `session --epic <id>` as the lead or add `--owner <name>` for your own questions. In a pilot, read the same field from `pilot resume` with your assigned role. Use its `replyCommand`, question ID and a stable request ID for retries.

## Install the skill

```bash
trekoon skills install
```

Create a project-local editor link when your agent environment supports it:

```bash
trekoon skills install --link --editor opencode
trekoon skills install --link --editor claude
trekoon skills install --link --editor codex
trekoon skills install --link --editor pi
trekoon skills install --link --editor opencode --to ./.custom-editor/skills
trekoon skills update
```

Path behavior:

- Canonical install: `.agents/skills/trekoon/SKILL.md`
- OpenCode link: `.opencode/skills/trekoon`
- Claude link: `.claude/skills/trekoon`
- Codex link: `.codex/skills/trekoon`
- Pi link: `.pi/skills/trekoon`
- `--to <path>` changes only the editor link root
- `--allow-outside-repo` is for intentional external links

## Using the skill with arguments

The skill accepts an optional entity ID and action text:

```
/trekoon                              -> loads the skill normally
/trekoon brainstorm: <topic>          -> explores design only; creates no Trekoon items
/trekoon <id>                         -> resolves the entity, shows status and next steps
/trekoon <id> analyze                 -> runs epic waves --summary, reports findings
/trekoon <id> execute                 -> starts the execution loop for the entity's epic
/trekoon <id> plan the implementation -> decomposes into tasks/subtasks/deps
```

The skill resolves the ID as an epic, task, or subtask. For tasks and subtasks,
it scopes session and `epic waves --summary` calls to the parent epic
automatically.

## Companion skills

The `trekoon` skill handles the full plan-to-completion workflow on its own.
These optional companions add value for specialized needs:

| Job | Skill | When to use |
| --- | --- | --- |
| Clarify architecture before planning | `architecting-systems` | Boundaries or ownership are still fuzzy |
| Structured code review | `code-review-expert` | Want review before closing an epic |

Typical flow:

1. `/trekoon` to load the skill
2. Brainstorm if the design is unclear (reads `reference/brainstorming.md`)
3. Plan the accepted work (reads `reference/harness-primitives.md` and `reference/planning.md` internally)
4. Create the Trekoon graph
5. Execute the plan (reads `reference/execution.md` internally)
6. Update progress, blockers, and completion state as you go

## Default execution loop

The core loop: **session, work, task done, repeat**.

When you execute an epic, use subagents by default for any meaningful work that
can run independently. Keep small or tightly coupled tasks in the parent agent.
Use `epic waves` to read the Trekoon execution graph, group ready tasks into lanes, keep a local
todo/task display for the user, and synthesize the results. Use the parent
context for dependency decisions and finishing the epic.

Some harnesses have higher-priority rules that require explicit user permission
before spawning subagents. When that happens, say so immediately after
discovering independent lanes and ask for permission before broad execution. Do
not silently default to single-agent execution.

Start with a single orientation call, optionally scoped to an epic:

```bash
trekoon --toon session
trekoon --toon session --epic <epic-id>
```

`session` returns the next candidate's owner, dependencies, a one-line
description preview (`descriptionTruncated: true` when clipped), and
`suggestions` — up to 3 priority-ranked next actions, each `{ command,
reason }`. Read the full brief with `task show <id> --all` after claiming. Task
owner is also included in `task ready`, `task show`, `epic show`, and
`epic waves` outputs when present.

When planning, write the structured plan to the gitignored `.trekoon/plans/`
directory — values are passed verbatim, and a failed preflight is
fixed by editing one line in the file instead of re-emitting the plan:

```bash
mkdir -p .trekoon/plans
PLAN=.trekoon/plans/plan-$(date +%Y%m%d-%H%M%S).json
# write the plan JSON to $PLAN, then:
trekoon --toon epic create --from-file "$PLAN" --quality strict --dry-run
trekoon --toon epic create --from-file "$PLAN" --quality strict
trekoon --toon epic waves <epic-id>                        # wave table + warnings
```

Keep `strict` on both calls and fix reported issues in the same plan file.
`warn` is available to non-skill callers that want a report without a gate;
omitting `--quality` preserves the previous output. The report includes
`handoffReady`, summary and coverage counts, and path-specific issues. Do not
hand off a plan until strict quality and the live wave check both pass.

Never write plan files anywhere else in the project. `--from-file <path>` requires a regular file and enforces the plan-size cap; `--from-file -` reads
stdin through a capped reader.

Plan-file tasks accept `owner` at creation, and bulk owner assignment works
with `task update --ids <csv> --owner <lane>`.

If the session shows you're behind, pull tracker events before claiming work:

```bash
trekoon --toon sync pull --from main
```

Claim work atomically using SQL compare-and-swap (recommended for parallel
agents), then finish or report a block:

```bash
trekoon --toon task claim <task-id> --owner "<owner>"
trekoon --toon task done <task-id>
trekoon --toon task update <task-id> --append "Blocked by <reason>" --status blocked
```

`task claim` is the safe primitive for parallel agents. Two concurrent calls on
the same task return exactly one `claimed: true`. Check `data.claimed` before
proceeding — if false, another agent won the race.

```bash
# Fallback: non-atomic claim (single-agent or sequential workflows only)
trekoon --toon task update <task-id> --status in_progress --owner "<owner>"
```

Use `task done` when the task is actually finished. It marks the task complete,
auto-transitions through `in_progress` if needed, reports newly unblocked
downstream tasks, warns about incomplete subtasks, and returns the next ready
candidate as `nextCandidate: { id, title }`. Envelope metadata is omitted by
default; pass `--verbose` when you need `contractVersion`/`requestId`.

When dispatching a task to a subagent, generate the handoff prompt instead of
writing it by hand:

```bash
trekoon --toon task brief <task-id> --owner <lane>
```

## Status machine

Trekoon enforces valid transitions. Don't try direct jumps like `todo` to
`done`; they fail with `status_transition_invalid`. Use `task done` for
completing tasks (it handles the intermediate step).

See [Command reference: Status machine](commands.md#status-machine) for the
full transition table.

## Cascade mode

When you need to close or reopen an entire epic or task tree, use positional-ID
`update --all` instead of looping one row at a time:

```bash
trekoon --toon epic update <epic-id> --all --status done
trekoon --toon task update <task-id> --all --status done
```

Epic and task cascades are atomic. If any descendant is blocked, the whole update
fails. Only `--status done|todo` is supported; `--owner` is rejected in cascade mode. See
[Command reference: Cascade mode](commands.md#cascade-mode-with-positional-id)
for the full rules.

## Tell the agent exactly what to do

These prompts work well because they're explicit about the expected workflow.

### Plan first, then create the backlog

```text
/trekoon -- plan this feature as one epic with tasks, subtasks, and dependencies,
then create the graph in Trekoon.
```

### Execute an existing backlog

```text
/trekoon <epic-id> execute
```

Or more explicitly:

```text
/trekoon -- run session, take the next ready task, do the work, append progress
notes, mark it done, and repeat until there are no ready tasks or you hit a
blocker.
```

### Execute with subagents where useful

```text
/trekoon <epic-id> execute -- use subagents by default for meaningful work that
can run independently, keep Trekoon as the source of truth, and use local task
tools to show live progress.
```

Short form for harnesses that require explicit delegation wording:

```text
/trekoon <epic-id> execute with subagents
```

### Plan and execute end to end

```text
/trekoon -- plan this feature, create the backlog, then execute the tasks in
dependency order until the epic is complete.
```

## Keep reads small and mutations safe

Use the narrowest command that answers the question:

| Need | Command |
| --- | --- |
| Session startup (includes suggestions) | `trekoon --toon session` |
| Session scoped to epic | `trekoon --toon session --epic <epic-id>` |
| Epic progress summary | `trekoon --toon epic waves <epic-id> --summary` |
| Next task only | `trekoon --toon task ready --limit 1` |
| A few ready options | `trekoon --toon task ready --limit 5` |
| One task with subtasks | `trekoon --toon task show <task-id> --all` |
| One subtask with its parent | `trekoon --toon subtask show <subtask-id>` |
| Subagent handoff prompt | `trekoon --toon task brief <task-id> --owner <lane>` |
| One epic tree | `trekoon --toon epic show <epic-id> --all` |
| Export epic to Markdown | `trekoon --toon epic export <epic-id>` |
| Snapshot the DB before manual recovery | `trekoon --toon migrate backup [--retain <n>]` |
| Repeated text in one scope | `trekoon --toon epic|task|subtask search ...` |

For repeated text changes, use the safe replace loop:

1. Search the narrowest valid scope
2. Preview replace
3. Run `--apply` only after the preview matches the intended scope

```bash
trekoon --toon epic search <epic-id> "path/to/somewhere"
trekoon --toon epic replace <epic-id> --search "path/to/somewhere" --replace "path/to/new-path"
trekoon --toon epic replace <epic-id> --search "path/to/somewhere" --replace "path/to/new-path" --apply
```

For planning commands, keep examples canonical: use `--description` and `--dep`.
Trekoon accepts `--desc` and common dependency aliases (`--deps`,
`--dependency`, `--dependencies`, `--dependancy`, `--dependancies`) as
forgiving input, but agents should not teach those spellings in reusable
prompts.

For Claude Code and similar harnesses with parallel tool calls, keep parallel
Trekoon `Bash` batches read-only. It is safe to fan out `session`, `ready`,
`epic waves --summary`, and targeted `show` commands. Do not batch multiple
status-changing Trekoon commands in one parallel tool turn; if one transition
fails, sibling calls may be cancelled and the agent must re-read state before
retrying. Use `task claim` / `subtask claim` for atomic races, then serialize
status updates and completion commands.

## Shared-database model

Trekoon uses one live SQLite database per repository at
`<repoRoot>/.trekoon/trekoon.db`. In worktree setups, storage resolves from the
shared repository root, so all linked worktrees read and write the same database.

What this means for agents:

- **Worktrees share state.** A task marked `done` in one worktree is `done`
  everywhere immediately.
- **Branch checkout doesn't switch tracker state.** The database lives outside
  the git object store. `git checkout feature-branch` doesn't roll back the
  task graph.
- **Sync moves events, not database snapshots.** Use `sync pull --from main`
  to import events, not file copies.

## Worktree and sync rules

- `meta.storageRootDiagnostics` is the source of truth for storage location.
- In linked worktrees, `sharedStorageRoot` may differ from `worktreeRoot`.
  That's expected.
- Don't commit `.trekoon/trekoon.db` as a recovery fix.
- Run `trekoon sync status` at session start and before merge.
- Resolve sync conflicts explicitly when they appear.

### Ours vs theirs

Conflicts are field-level, not whole-record. Each conflict targets a single
field (`status`, `title`, `description`, etc.) on one entity.

- `--use ours` keeps the current DB value. The entity isn't written, but the
  conflict is marked resolved and a resolution event is appended.
- `--use theirs` overwrites the DB field with the source-branch value.

Always inspect conflicts before resolving. Choosing `theirs` without looking
can overwrite in-progress work. Use `--dry-run` to preview first:

```bash
trekoon --toon sync resolve <conflict-id> --use theirs --dry-run
```

In human mode (no `--toon`), `--use theirs` shows a confirmation prompt with a
30-second timeout that defaults to rejection. Toon mode skips the prompt.

Quick reference:

```bash
trekoon --toon sync status
trekoon --toon sync pull --from main
trekoon --toon sync conflicts list
trekoon --toon sync conflicts show <conflict-id>
trekoon --toon sync resolve <conflict-id> --use theirs --dry-run
trekoon --toon sync resolve <conflict-id> --use ours
```

## Related docs

- [Quickstart](quickstart.md)
- [Command reference](commands.md)
- [Machine contracts](machine-contracts.md)
- [Installed skill source](../.agents/skills/trekoon/SKILL.md)
