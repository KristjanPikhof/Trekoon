# AI agents and the Trekoon skill

How to wire an AI agent into Trekoon so it can plan work, execute it, and keep
task state current as it goes.

## What the skill does

The bundled `trekoon` skill creates lead-reviewed epics by default. The
lead coordinates assignments and reviews the exact revision each worker
submits. Trekoon stores the plan, questions, handoffs, evidence and verdicts.

| Agent request | Skill instructions |
| --- | --- |
| `/trekoon brainstorm: <topic>` | [Explore a design](../.agents/skills/trekoon/reference/brainstorming.md) until the user accepts it and requests a plan. |
| `/trekoon plan <goal>` | [Create the plan](../.agents/skills/trekoon/reference/planning.md) and return the epic ID. |
| `/trekoon <id>` or `analyze` | [Inspect the saved plan and progress](../.agents/skills/trekoon/SKILL.md). |
| `/trekoon <id> execute` | Follow [role handoffs](../.agents/skills/trekoon/reference/harness-primitives.md) and [execution](../.agents/skills/trekoon/reference/execution.md) through lead acceptance. |

## Lead and worker roles

Pass each worker its epic ID, task ID and the path of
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

Read `data.boardInbox` from `pilot resume` with your assigned role. Use the
supplied reply command and question ID. Reuse the request ID when retrying.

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
/trekoon <id> analyze                 -> reports accepted work and holds from the saved plan
/trekoon <id> execute                 -> starts the execution loop for the entity's epic
/trekoon <id> plan the implementation -> decomposes into tasks/subtasks/deps
```

The skill resolves the ID as an epic, task, or subtask. For tasks and subtasks,
it resolves the parent epic before inspecting the plan.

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
3. Plan the accepted work (see `reference/planning.md`)
4. Create the Trekoon graph
5. Execute the plan (reads `reference/execution.md` internally)
6. Update progress, blockers, and completion state as you go

## Default execution loop

Create the epic from the [plan example](../.agents/skills/trekoon/reference/planning.md)
and inspect the readiness report. The lead resumes the epic, assigns ready
work, and gives each worker its own role file. Independent tasks can run in
parallel. The assigned worker claims the task, verifies the result, and
submits evidence for each criterion. A returned task goes back to the worker.
When every task is accepted, the lead closes the epic with feature-level proof.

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
| Saved plan and readiness | `trekoon --toon epic show <epic-id>` |
| Lead or worker check-in | `trekoon --toon pilot resume <epic-id>` |
| Assignment, evidence, or requested corrections | `trekoon --toon pilot brief <epic-id> --task <task>` |
| One task with subtasks | `trekoon --toon task show <task-id> --all` |
| One subtask with its parent | `trekoon --toon subtask show <subtask-id>` |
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
