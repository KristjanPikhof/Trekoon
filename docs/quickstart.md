# Quickstart

## Install the CLI and skill

Run these in your project directory with Bun installed.

```sh
bun add -g trekoon
trekoon init
trekoon skills install
```

After upgrading the CLI, run `trekoon skills update` to refresh the installed instructions. For editor-specific setup, see the [agent guide](ai-agents.md#install-the-skill).

## Save an idea for later

Run `trekoon board open`, choose **Ideas**, type a title and press Enter or **Add idea**. You can do this before you have an epic. Open the row to **Edit details** or **Post comment**. On a phone, switch between **Details** and **Comments**. In agent chat, try `/trekoon create idea Remember board filters` or ask the agent to save what you discussed as an idea.

To do the same in a terminal, replace `<idea-id>` with the ID from the first command:

```sh
trekoon idea create "Remember board filters"
trekoon idea comment <idea-id> --text "Save filters per repository."
trekoon idea show <idea-id>
```

For one idea, send `/trekoon plan idea <idea-id>` in chat or choose **Copy epic prompt** inside the idea. To combine several ideas, check their rows in **Open** and choose **Copy epic prompt** below the list. The count includes selections hidden by search. If an idea leaves **Open**, the board drops it from the selection and tells you.

Paste the prompt into agent chat in the same repository. It contains the selected IDs, titles and instructions. The agent reads the latest comments, asks about conflicting decisions and saves one epic. It returns the epic ID and stops.

Copying and previewing leave the ideas open. Saving the plan moves them to **Planned** with links to their tasks. Archive an open idea to set it aside. Planned and archived ideas are read-only. You can still [read their discussions](commands.md#ideas).

## Plan a feature in chat

```text
/trekoon plan Restore the reader’s last paragraph when they reopen an article.
```

The agent saves a plan and returns the epic ID. For this feature, a useful acceptance criterion is that closing and reopening an article brings the reader back to the same paragraph. A recording of that journey could verify the result. If you still need to decide what should happen when a paragraph has been deleted, the plan can hold the affected task until you decide.

Use `/trekoon brainstorm: <topic>` to discuss the design. Approving the design leaves the tracker unchanged. Ask for a preview to see the plan without saving it. Planning ends when you receive the ID unless you also asked for execution.

To add work to a reviewed epic, ask the agent to [extend that epic](commands.md#amend-a-saved-pilot) by ID. A request to save a task for the backlog creates an open idea, even if you just discussed an epic.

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

Check the workspace folder and epic name above the tabs. For example, `Trekoon · Reader · Larger text` in your browser tab means the **Larger text** epic is open in the **Reader** folder. **Board** opens the most recently created active epic. Use the sidebar to switch epics. If none are active, start in **All epics**. A link to a specific item takes precedence. If the link no longer works, [reopen the board](commands.md#board-commands).

If long epic titles wrap, drag the divider to widen the sidebar. Double-click it to reset the width. To [switch sides](commands.md#adjust-the-epics-sidebar), hold the sidebar button beside **Trekoon** or drag the repository name across the board.

Use **List** to scan owners and reasons for delays. On a phone, tap **Needs attention** on the board to jump to the first reopened, returned or paused task. If the board is empty because you hid accepted tasks, tap **Show Accepted tasks**.

**Board** and **List** share your task search. Open a task and use the arrows to step through the visible results. On a phone, switch between **Details** and **Activity** inside the task. Use **Ask a question** to request a reply at the recipient's next CLI check-in.

To change a task's status, select its badge on the card, in **List** or inside the task. You can also type `/status acceptance` in a reviewed task's comment box and select **Accepted**. The board records the change in **Activity** without posting a comment. For an ordinary task, choose **Done** or **Reopen · In progress**.

If you accept a task with outstanding checks, progress goes up and the checks stay as they were. Look under **Manual status changes** in **Overview** to compare the board with the review workflow. A full progress bar can still say **Checks pending**.

To find out why work paused, open the epic's **Activity** tab and search for `reopened`. You can find decisions even when nobody posted a comment. Open the paused task or its **Prerequisite** link, then use your browser's Back button to return to the same spot. Your task search stays separate.

Try `Prerequisite` to find the tasks that held up other work. If a matching update arrives outside your view, choose **New updates** to jump to it.

**Changed** marks tasks updated since you left the epic or during this visit, including new replies. Switching tabs, filtering or opening tasks keeps the marks. Leaving the epic clears them. If a task moves while you read it, close the window to see its new position. Choose **Restore filters** if the board temporarily changed your search or filters to show it.

For reviewed work, compare **Worker evidence** with the lead's findings under **Requirements & evidence**. Follow **Fixed in submission** to the accepted correction. If a file or private link is unavailable, choose **Copy reference** and ask the person named there for a shareable copy.

**Overview** shows the goal, open questions and what can start next. After the last acceptance, the epic can still say **Awaiting lead closure**. Once closed, find it under **Archived** or use **Search archive**. Open **Overview** for the lead's conclusion and **View full activity** for the history.

### Archive work

Choose **Archive** beside an epic in **All epics**. If all work is finished, the board archives it immediately. Otherwise, check the list before choosing **Archive epic**. Each idea whose tasks are all Done or Accepted moves to **Archived** with its links and comments.

Leave unfinished ideas unchecked to keep them in **Planned**. Check any you want to plan again. If several remain, you can choose **Select all unfinished ideas**. Those ideas return to **Open** with their discussions. Every task stays on the original epic with its current status. **Cancel** changes nothing.

To revisit remaining planned ideas, open **Archive**, choose [Review ideas](commands.md#archive-an-epic) beside the epic and select **Save changes**.

The board runs on `127.0.0.1` using assets from the installed CLI. All linked worktrees share the repository’s gitignored `.trekoon/trekoon.db`.

## Run the same workflow from a terminal

Copy the complete JSON example from the [planning guide](../.agents/skills/trekoon/reference/planning.md) into `.trekoon/plans/plan.json`. Create the directory first with `mkdir -p .trekoon/plans`. The top-level `pilot` object holds the feature outcome and the criteria for accepting each task.

If you're planning saved ideas, include their [IDs, revisions and task keys](commands.md#plan-selected-ideas) in the file. Append `--expect-ideas A,B` to **both** commands below, replacing `A,B` with the IDs you selected, even for one idea. Resolve all holds before saving ideas.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run
```

Check the outcome, criteria and holds against the request. For ideas, also check `data.ideas` and confirm readiness is `ready`. Stop here for a preview. To save, import the same file.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary
```

Compare the fingerprints. If they differ, inspect the saved plan with `trekoon --toon epic show <epic-id>`. Check the task links for each selected idea. Stop here for planning requests.

When ready to execute, use the [lead and worker commands](commands.md#pilot) to issue the first lead role, assign the example task and review the result. For storage recovery, backups, or sync across branches, see the [command reference](commands.md#storage-and-durability).
