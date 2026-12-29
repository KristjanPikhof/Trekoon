<p align="center">
  <img src="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/trekoon.svg" width="72" alt="">
</p>

<h1 align="center">Trekoon</h1>

<p align="center">
  A local task board for AI coding agents.<br>
  Plan a feature in chat. See what’s waiting and how each change was tested.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/trekoon"><img alt="Trekoon on npm" src="https://img.shields.io/npm/v/trekoon?color=6551e4&amp;logo=npm&amp;logoColor=white"></a>
  <a href="https://bun.sh/"><img alt="Bun 1.2 or later" src="https://img.shields.io/badge/Bun-1.2%2B-14151a?logo=bun&amp;logoColor=white"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/License-MIT-257044"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#follow-the-work">Board</a> ·
  <a href="#task-review">Task review</a> ·
  <a href="#guides">Guides</a>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/board.png"><img src="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/board.png" width="860" alt="Six tasks for a sample reading app. Two have passed review. The phone test is waiting for the app to support larger text."></a>
  <br>
  <strong>2</strong> in progress · <strong>2</strong> waiting · <strong>2</strong> accepted<br>
  <a href="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/board.png">View the example board at full size</a>
</p>

## Quick start

Open your Git repository in your coding agent and paste this into chat.

```text
Set up Trekoon for this project by following https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/INSTALL.md
```

Your agent follows the [setup guide](INSTALL.md) and checks what’s already installed. With one confirmation, it installs the Trekoon CLI and skill if needed and initializes this repository. You can also choose agents or keep the installation local to this project.

### Manual setup

With [Bun](https://bun.sh/) 1.2 or later, install the CLI and skill once.

```sh
bun add -g trekoon
trekoon skills install -g
```

[skills.sh](https://skills.sh/) installs only the skill. You can replace the second command with `npx skills add KristjanPikhof/Trekoon -g`. If you already installed the skill that way, run just `bun add -g trekoon` for the CLI.

Run `trekoon init` once in each Git repository where you want to track work. If your agent can't find the skill, run `trekoon skills status` and check the [agent guide](docs/ai-agents.md#install-the-skill).

### Plan your first feature

In the same repository, ask your agent for a plan.

> `/trekoon plan` Restore the reader’s last paragraph when they reopen an article.

The agent saves the plan as an **epic**, a set of tasks for one feature. **Planning stops when you get the epic ID.** Review the proposed changes and how the agent will test them.

Replace `<epic-id>` with the ID the agent returned. You can use it in a new chat, too.

- Send `/trekoon <epic-id>` to check progress without starting work.
- Send `/trekoon <epic-id> execute` to start or resume work. In Codex, you can use `$trekoon execute <epic-id>`.

Your agent acts as the **lead**. It assigns ready tasks to other agents, called **workers**, or takes a task itself. It checks the results and asks you for a decision if needed.

Use `/trekoon brainstorm: <idea>` to explore a design without saving, or ask for a plan preview before creating an epic.

For a [read-only review](docs/ai-agents.md#request-a-code-review), send `/trekoon code-review` in chat. Use `/trekoon code-review: <scope>` to limit it to a path or commit range. Your agent chooses the reviewers. Neither request needs `trekoon init`.

## Save an idea for later

In chat, "save a task for the backlog" creates an open idea. To [extend an existing epic](docs/commands.md#amend-a-saved-pilot), say which one, for example `/trekoon add idea <idea-id> to epic <epic-id> for later`. The agent keeps the epic ID and leaves the new work unassigned.

Open **Ideas** on the board, enter a title and choose **Add idea**. Open the row to edit the note or post a comment. Ideas belong to the repository and stay out of epic counts and assignments.

| In agent chat | In a terminal |
| --- | --- |
| `/trekoon create idea Remember board filters` | `trekoon idea create "Remember board filters"` |
| `/trekoon show idea <idea-id>` | `trekoon idea show <idea-id>` |
| `/trekoon comment on idea <idea-id>: Save filters per repository.` | `trekoon idea comment <idea-id> --text "Save filters per repository."` |
| `/trekoon clear the description of idea <idea-id>` | `trekoon idea edit <idea-id> --clear-description --revision <n>` |

To [plan one or more ideas](docs/quickstart.md#save-an-idea-for-later), open one idea or check several rows. Choose **Copy epic prompt** and paste it into agent chat in the same repository. The agent reads the latest discussions, saves one epic and stops at its ID. Each planned idea links to its tasks. Planned and archived ideas are read-only and keep their comments.

## Follow the work

Run this in the same repository to open the board in your browser.

```sh
trekoon board open
```

The board opens the newest active epic. Check the workspace folder in the heading or browser tab to see which project is open. Choose another epic in the sidebar or search **All epics**.

The screenshots use a fictional reading app and the [board built from source](https://github.com/KristjanPikhof/Trekoon/blob/main/CONTRIBUTING.md#get-the-code-running). In the middle column, **Check large text on a phone** is waiting for **Support larger text** in the left column. Each waiting card lists the tasks it needs.

- **Overview** shows what needs attention and what can start next.
- **List** shows who owns each task and why it’s waiting.
- **Activity** records decisions. Search for `reopened`, open the linked task, then use Back to return to the same results.

To change a task's status, select its badge or type `/status` in the task's comment box and choose a status. Manual acceptance counts toward progress. The lead still checks the evidence.

In **All epics**, choose [Archive](docs/commands.md#archive-an-epic) to set an epic aside without finishing its tasks. Finished ideas keep their links in **Archived**. Unfinished ideas stay linked in **Planned** unless you select them to return to **Open**.

The [board](docs/quickstart.md#follow-along-on-the-board) and CLI use the same local SQLite database. Git ignores it, and all worktrees in the repository share it.

## Task review

The first card under **Accepted** is **Resume at the saved paragraph**. Its **Requirements & evidence** panel shows what the worker tested. **Conversation & decisions** shows why the lead accepted the change.

<p align="center">
  <a href="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/task-review.png"><img src="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/task-review.png" width="860" alt="Reading position passed review. The worker reopened an article at paragraph 8, and the lead repeated the test at paragraph 12."></a>
  <br>
  The worker stopped at paragraph 8 and the lead at 12. Both returned to the right place.<br>
  <a href="https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/images/task-review.png">View the task review at full size</a>
</p>

Each worker submits a revision with evidence for every requirement. If a check fails, the lead asks for a specific fix and repeats all checks on the next revision.

The lead hands accepted changes to workers who need them. Before closing the epic, it reviews the combined change and tests the whole feature against your plan.

## Earlier epics

Use `trekoon epic show <id> --all` to inspect the saved plan or `trekoon epic export <id>` to save a Markdown copy. If you want to continue an epic created before lead review, agree on the remaining work and create a new reviewed plan. The original epic keeps its ID and history.

## Guides

- [Quickstart](docs/quickstart.md) for your first epic
- [Agent guide](docs/ai-agents.md) for roles, handoffs, and recovery
- [Terminal walkthrough](docs/quickstart.md#run-the-same-workflow-from-a-terminal) and [lead and worker commands](docs/commands.md#pilot)
- [Machine contracts](docs/machine-contracts.md) for structured output
- [Contributing](https://github.com/KristjanPikhof/Trekoon/blob/main/CONTRIBUTING.md) and [changelog](https://github.com/KristjanPikhof/Trekoon/blob/main/CHANGELOG.md)
