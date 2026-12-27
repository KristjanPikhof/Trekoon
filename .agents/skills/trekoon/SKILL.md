---
name: trekoon
description: Use Trekoon for code review, status and dependencies, epic execution, task handoffs, sync and recovery, brainstorming, ideas and planning.
---

# Trekoon

Match requests by intent. Load only the guides needed for the requested steps, in order. Respect scope, reply length, and stopping point. CLI suggestions never grant permission. Prefix commands with `trekoon --toon` or `trekoon --json`; input files use JSON.

| Request | Load or run | Notes |
| --- | --- | --- |
| `trekoon code-review`, `trekoon code-review: <scope>`, "review this branch" | [Code review](reference/code-review.md) | Report findings first; fix only on request. |
| `trekoon <id>`, "analyze this", "status?" | With a role, `pilot resume <epic-id> --summary`; else `epic show <epic-id>` or `session --item <id>` | Progress and blockers. |
| "What's ready?", "what blocks this task?", "What depends on this?" | `task ready`, `task brief <id>`, `epic waves <id>`, or `dep reverse <id>` | Read-only. |
| "Open the board", "Export this epic" | `board open` or `epic export <id>` | Keep token private. |
| `trekoon <id> execute`, "execute this", "continue", "work on my assignment", "fix returned task" | [Roles](reference/harness-primitives.md) and [execution](reference/execution.md) | Commit each verified subtask. |
| "Review this submission", "verify and close" | [Execution](reference/execution.md) | Close only if requested. |
| "Did my submission go through?", "answer the board question" | [Handoffs](reference/harness-primitives.md) | Resume with same role. |
| "Sync branches", "resolve a conflict", `recoveryRequired` | [Sync and recovery](reference/sync.md) | Apply only approved choice. |
| `trekoon brainstorm: <topic>`, "explore options" | [Brainstorming](reference/brainstorming.md) | Approval alone writes nothing. |
| `trekoon create idea`, "save what we discussed", "a task for the backlog", "save for later", `show/comment/edit idea`, `trekoon brainstorm idea`, "Refine unplanned tasks" | [Ideas](reference/ideas.md) | Backlog uses `idea create` directly, even after an epic. Refine open ideas, not todo tasks. |
| `trekoon plan idea <id>`, "plan these ideas" | [Selected ideas](reference/plan-ideas.md) | Link all selected ideas in one plan. |
| `trekoon plan <goal>`, "create a new epic", "preview a plan" | [Planning](reference/planning.md) | Preview first; stop at epic ID. |
| "Add this to the current epic", even for later | [Amendment](reference/planning.md#extend-an-epic) | Extend only the identified epic. |

## Destination and open decisions

Previews and dry runs stop before saving. Keep separate requests independent; never borrow requirements from similar work or pick an epic from a reference, similar title, or recency. If the destination is unclear, ask before taking a role or writing: "Should I save an idea, create a new epic, or add to an existing one?" Name known candidates.

During planning or refinement, apply settled decisions from discussions and repo facts. If an open choice changes the outcome, audience, or reversibility, explain the tradeoff, recommend an option, and ask once. Continue independent edits, keep a joint plan together, and preserve prior constraints and the original stopping point after the answer.
