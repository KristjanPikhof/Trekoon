# Quickstart

## Install the CLI and skill

Run these in your project directory with Bun installed.

```sh
bun add -g trekoon
trekoon init
trekoon skills install
```

After upgrading the CLI, run `trekoon skills update` to refresh the installed instructions. For editor-specific setup, see the [agent guide](ai-agents.md#install-the-skill).

## Plan a feature in chat

```text
/trekoon plan Restore the reader’s last paragraph when they reopen an article.
```

The agent saves a plan and returns the epic ID. For this feature, a useful acceptance criterion is that closing and reopening an article brings the reader back to the same paragraph. A recording of that journey could verify the result. If you still need to decide what should happen when a paragraph has been deleted, the plan can hold the affected task until you decide.

Use `/trekoon brainstorm: <topic>` first if you want to discuss the design. Planning ends when you receive the ID unless you also asked for execution.

## Run the plan

In agent chat, replace `<epic-id>` with the ID from planning.

```text
/trekoon <epic-id> execute
```

The lead assigns ready work. Each worker claims its task, verifies the result, and submits the revision with evidence. The lead inspects the change and fills the `pilot brief --summary` template with a pass or correction for every criterion. Run `pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json`. If it returns the task, wake the worker and recheck the new submission. A dependent task can start once its prerequisite has been accepted and delivered. The lead closes the epic with evidence for the feature as a whole.

In a later chat, use `/trekoon <epic-id>` to check progress or `/trekoon <epic-id> execute` to continue. For an older epic, use `trekoon epic show <id> --all` to inspect the plan or `trekoon epic export <id>` to save a Markdown copy. If you want to continue the work, tell the agent which parts to include in a new reviewed plan. The original ID still opens the earlier epic.

## Follow along on the board

```sh
trekoon board open
```

Open the epic conversation or select a task in **Plan**. On a phone, tap **Plan** to see tasks. **Task details** shows the brief, prerequisites, and subtasks. Use **Ask a question** for a reply from the lead or task owner. They see the question at their next CLI check-in. The reply appears beneath it.

The board runs on `127.0.0.1` using assets from the installed CLI. All linked worktrees share the repository’s gitignored `.trekoon/trekoon.db`.

## Run the same workflow from a terminal

Copy the complete JSON example from the [planning guide](../.agents/skills/trekoon/reference/planning.md) into `.trekoon/plans/plan.json`. Create the directory first with `mkdir -p .trekoon/plans`. The top-level `pilot` object holds the feature outcome and the criteria for accepting each task.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run
```

Check the outcome, criteria, and readiness holds. When the plan matches what you agreed, import the same file:

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary
```

Compare the two fingerprints. On a mismatch inspect the saved plan before assigning work. Use `pilot claim <epic-id> --task <task> --summary` with the assigned role. Follow `data.guidance` and fill the returned `data.template` for submission. For step-by-step help, use `trekoon --toon pilot resume <epic-id> --view guided`.

Take the returned epic ID to the [lead and worker commands](commands.md#pilot) to issue the first lead role, claim the example task, and review the result. For storage recovery, backups, or sync across branches, see the [command reference](commands.md#storage-and-durability).
