---
name: trekoon
description: Use Trekoon for code review, status and dependencies, epic execution, task handoffs, sync and recovery, brainstorming, ideas and planning.
---

# Trekoon

Match chat requests by intent. Load only the guides for the requested steps, in order. Respect scope, reply length and stopping point. CLI suggestions never grant permission.

Prefix CLI commands with `trekoon --toon` or `trekoon --json`. Files use JSON.

| When the user says | Load or run | What to do |
| --- | --- | --- |
| `trekoon code-review`, `trekoon code-review: <scope>`, “review this branch” | [Code review](reference/code-review.md) | Review the named scope or current changes. Report findings first. Fix only on request. |
| `trekoon <id>`, “analyze this”, “status?” | With a role, `pilot resume <epic-id> --summary`. Otherwise `epic show <epic-id>` for a known epic or `session --item <id>` | Report progress and blockers. |
| “What's ready?”, “what blocks this task?” | `task ready` for available work or `task brief <task-id>` for blockers | For the whole epic use `epic waves <epic-id>`. |
| “What depends on this?” | `dep reverse <id>` | Show downstream work. |
| `trekoon <id> execute`, “execute this”, “continue the epic” | [Roles](reference/harness-primitives.md) and [execution](reference/execution.md) | Follow repository rules. Commit each verified subtask before the next. Continue to verified closure or a blocker. |
| “Work on my assignment”, “fix the returned task” | [Roles](reference/harness-primitives.md) and [execution](reference/execution.md) | Claim once or resume. Submit evidence for every criterion. |
| “Review this submission”, “verify and close” | [Execution](reference/execution.md) | Check the submitted revision. Close only when requested and verified. |
| “Did my submission go through?”, “answer the board question” | [Handoffs](reference/harness-primitives.md) | Resume with the same role. Check the submission ID or board inbox. |
| “Open the board” | `board open` | Keep the access token private. |
| “Export this epic” | `epic export <id>` | Save a Markdown snapshot. |
| “Sync branches”, “resolve a conflict”, `recoveryRequired` | [Sync and recovery](reference/sync.md) | Inspect first. Apply only the approved resolution. |
| `trekoon brainstorm: <topic>`, “explore options” | [Brainstorming](reference/brainstorming.md) | Discuss tradeoffs. Design approval alone authorizes no writes. |
| `trekoon create idea`, “save what we discussed”, “a task for the backlog”, “save for later” | [Ideas](reference/ideas.md) | Use `idea create` directly, even after discussing an epic. A title suffices. Return the ID. |
| `trekoon show idea <id>`, “comment on idea”, “edit idea” | [Ideas](reference/ideas.md) | Read the discussion. Change only what was requested. |
| “Refine unplanned tasks” | [Ideas](reference/ideas.md) | Refine open ideas. A todo task can already belong to a plan. |
| `trekoon brainstorm idea <topic or id>` | [Ideas](reference/ideas.md) | Explore options. Wait for approval before saving. |
| `trekoon plan idea <id>`, “plan these ideas” | [Selected ideas](reference/plan-ideas.md) | Read every selected discussion. Link all in one plan. |
| `trekoon plan <goal>`, “create a new epic”, “preview a plan” | [Planning](reference/planning.md) | Preview first. For creation or “plan only”, save and stop at the epic ID. |
| “Add this to the current epic”, even for later | [Amendment](reference/planning.md#extend-an-epic) | Extend only the identified epic. Preserve unrelated work. |

## Choosing where to save work

A preview or dry run alone stops before saving. Keep separate requests independent. Don’t borrow requirements from similar work. A reference, similar title or recent activity alone never selects an epic. If the destination is unclear or conflicting, ask before requesting access, taking a role or writing. “Should I save an idea, create a new epic or add to an existing one?” Name known candidates.

When planning or refining, check corrections, discussions and project facts. Apply settled decisions. If a choice affects the outcome, audience or ability to undo, explain the tradeoff, recommend an option and ask one question. Continue independent edits. Keep a joint plan together. After the answer, preserve all constraints, selections and the original stopping point.
