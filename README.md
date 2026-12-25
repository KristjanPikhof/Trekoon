# Trekoon

Trekoon helps an AI agent take a feature from an agreed plan to a reviewed result. You describe what someone should be able to do. The agent saves the plan in your repository, assigns work, and checks the evidence before closing the epic. You can open another chat and resume from the epic ID.

## Start in your project

Install the CLI with Bun, then initialize the repository and install the agent skill.

```sh
bun add -g trekoon
trekoon init
trekoon skills install
```

In your **agent chat**, ask for a plan. For example:

```text
/trekoon plan Restore the reader’s last paragraph when they reopen an article.
```

The agent returns an epic ID. Read the expected outcome and how it will be verified. Use the ID in either request:

| In agent chat | What happens |
| --- | --- |
| `/trekoon <epic-id>` | See what the lead has accepted, what is waiting, and why. |
| `/trekoon <epic-id> execute` | Start or resume work until the lead verifies the outcome or needs a decision from you. |

If you still need to settle the design, start with `/trekoon brainstorm: <idea>`. Ask for a plan once you agree on the behavior. For a standalone review of code changes, use `/trekoon code-review: <scope>`.

## What happens during execution

The lead delegates ready tasks. Workers implement, test and submit evidence for each criterion. The lead inspects the exact revision and runs `pilot verify` with one observation or correction per criterion. Any correction sends the task back to its worker. The lead checks every criterion again on the next submission. When another task depends on that result, the lead accepts the revision and identifies where the next worker can use it. To close the epic, the lead checks the whole feature against the original plan.

For a shorter planning reply, compare the fingerprint from `epic create --from-file plan.json --quality strict --dry-run` with the result of `epic create --from-file plan.json --quality strict --summary`. Use `trekoon --toon pilot resume <epic-id> --view guided` with your role for the next check and a template.

## Follow the work

```sh
trekoon board open
```

Trekoon opens **Board** for the most recently created active epic. Choose another epic in the sidebar or search **All epics**. Switch to **List** to scan tasks, **Activity** to catch up on decisions, or **Overview** to see what needs attention.

To see why work stopped, search **Activity** for `reopened`. Open the linked task to read the decision and check the evidence. Use Back to return to your place in the results. [Follow a moving task or find a closed epic](docs/quickstart.md#follow-along-on-the-board).

The board runs locally. The tracker uses one gitignored SQLite database per repository, shared across its Git worktrees.

## Earlier epics

Use `trekoon epic show <id> --all` to inspect the saved plan or `trekoon epic export <id>` to save a Markdown copy. If you want to continue an epic created before lead review, agree on the remaining work and create a new reviewed plan. The original epic keeps its ID and history.

## Guides

- [Quickstart](docs/quickstart.md) for your first epic
- [Agent guide](docs/ai-agents.md) for roles, handoffs, and recovery
- [Command reference](docs/commands.md#pilot) for the lead and worker commands
- [Machine contracts](docs/machine-contracts.md) for structured output
- [Contributing](CONTRIBUTING.md) and [changelog](CHANGELOG.md)
