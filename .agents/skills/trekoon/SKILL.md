---
name: trekoon
description: Use Trekoon for code review, status and dependencies, epic execution, task handoffs, sync and recovery, brainstorming, ideas and planning.
metadata:
  version: "10.6.0"
  cli-major: "10"
---

# Trekoon

Route requests by intent and load only the guides needed for the requested steps, in order. Stay within the user's scope, reply length, and stopping point; treat CLI `next` suggestions as hints, not permission to run them. Run CLI commands with `trekoon --toon` (or `--json`), and write input files as JSON.

| Request | Load or run | Notes |
| --- | --- | --- |
| `trekoon code-review`, `trekoon code-review: <scope>`, "review this branch" | [Code review](reference/code-review.md) | Report findings first; only fix if asked. |
| `trekoon <id>`, "analyze this", "status?" | With a role, `pilot resume <epic-id> --summary`; otherwise `epic show <epic-id>` or `session --item <id>` | Progress and blockers. |
| "What's ready?", "what blocks this task?", "What depends on this?" | `task ready`, `task brief <id>`, `epic waves <id>`, or `dep reverse <id>` | Read-only. |
| "Open the board", "Export this epic" | `board open` or `epic export <id>` | Keep token private. |
| `trekoon <id> execute`, "execute this", "continue", "work on my assignment", "fix returned task" | [Roles](reference/harness-primitives.md) and [execution](reference/execution.md) | Commit each verified subtask. |
| "Review this submission", "verify and close" | [Execution](reference/execution.md) | Only close if asked. |
| "Did my submission go through?", "answer the board question" | [Handoffs](reference/harness-primitives.md) | Resume with the same role. |
| "Sync branches", "resolve a conflict", `recoveryRequired` | [Sync and recovery](reference/sync.md) | Only apply an approved choice. |
| `trekoon brainstorm: <topic>`, "explore options" | [Brainstorming](reference/brainstorming.md) | Approving a design writes nothing. |
| `trekoon create idea`, "save what we discussed", "a task for the backlog", "save for later", `show/comment/edit idea`, `trekoon brainstorm idea`, "Refine unplanned tasks" | [Ideas](reference/ideas.md) | Backlog tasks use `idea create` directly, even after an epic. Refine open ideas, not planned todo tasks. |
| `trekoon plan idea <id>`, "plan these ideas" | [Selected ideas](reference/plan-ideas.md) | Link all selected ideas in one plan. |
| `trekoon plan <goal>`, "create a new epic", "preview a plan" | [Planning](reference/planning.md) | Preview first; stop at epic ID. |
| "Add this to the current epic", even for later | [Amendment](reference/planning.md#extend-an-epic) | Only extend the identified epic. |

## Destination and open decisions

Stop before saving on any preview or dry run. Handle each request on its own: do not borrow requirements from similar work or guess an epic from a reference, similar title, or recency. When the destination is unclear, ask before taking a role or writing ("Should I save an idea, create a new epic, or add to an existing one?") and name any likely epics.

Apply decisions already settled in discussions or the repo. When an open choice changes behavior, audience, or whether an action can be undone, explain the tradeoff, recommend an option, and ask once. Keep unrelated edits moving, hold a joint plan until answered, and keep earlier constraints and the original stopping point after the answer.
