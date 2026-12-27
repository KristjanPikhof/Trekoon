---
name: trekoon
description: Capture and brainstorm Trekoon ideas or plan selected ideas. Plan, execute, and inspect Trekoon epics using lead review. Use for tracked work, dependencies, agent assignments, and progress.
---

# Trekoon

Before requesting access, taking a role or writing, identify what the user wants, where it belongs and when to stop. A mention, similar title or recent activity alone never selects an epic.

If a task has no clear destination or the targets conflict, ask once and wait. “Should I save an idea for later, create a new epic or add this to an existing epic?” Name the candidates if known. Keep the original request when applying the answer.

When planning or refining, check the request, corrections, discussion and project facts. Apply settled decisions. If an open choice changes what happens, who it affects or what can be undone, explain the tradeoff, recommend an option and ask one question. Continue independent work but hold the entire joint plan until the user answers. Resume only the requested step with the full selection and earlier constraints intact.

| Request | What to do |
| --- | --- |
| `trekoon create idea <title>`, "save what we discussed as an idea" or a backlog item or task for later | [Save an open idea](reference/ideas.md) unless the user chose another destination. Return its ID and stop. A title is enough. |
| `trekoon show idea <id>`, `comment on idea <id>` or `edit idea <id>` | [Read the discussion, append a comment or edit the requested fields](reference/ideas.md). |
| `trekoon brainstorm idea <topic or idea-id>` | [Explore a new or existing idea](reference/ideas.md). Save only what the user approves. |
| `trekoon plan idea <idea-id>` or a pasted request to plan selected ideas | [Read every selected discussion](reference/ideas.md), link the ideas to tasks in one epic and stop at its ID. |
| `trekoon brainstorm: <topic>` | [Explore the design](reference/brainstorming.md). Plan when the user accepts it and requests a plan. |
| `trekoon plan <goal>` or "create a new epic" | [Plan a separate epic](reference/planning.md) even if similar work exists. Dry-run and import the same file. Report the epic ID, outcome and open decisions. Stop unless asked to execute. |
| "Add this to Export lists" or "add this to the current epic" when the conversation identifies one | [Extend only that epic](reference/planning.md#extend-an-epic), even for work scheduled later. |
| `trekoon <id>` or `analyze` | Read `epic show <epic-id>`. With a role, use `pilot resume <epic-id> --summary`. Resolve task or subtask IDs with `session --item <id>`. |
| `trekoon <id> execute` | Read [roles and handoffs](reference/harness-primitives.md) and [execution](reference/execution.md). Continue until verified closure or a missing decision or input blocks all work. |
| `trekoon code-review: <scope>` | Follow [code review](reference/code-review.md). Report findings. Fix them when asked. |

For “execute this”, use the agreed epic. Ask if the ID is unclear. Without a role, check `epic show <epic-id>`. If `data.pilot` is absent, inspect the saved tree with `--all` or use `epic export <epic-id>` for Markdown. Report remaining work and ask before creating a reviewed plan. Reference the original ID.

Use `trekoon --toon` for replies or `--json` when needed. Input files are JSON.

**Worker.** Claim once with `pilot claim <epic-id> --task <task> --summary`. In a Git checkout, follow the repository’s commit rules. Commit each verified subtask before starting the next. Test every criterion and submit the evidence and any full commit IDs using `data.template`. On return, use `pilot resume <epic-id> --summary`, fix the findings, retest and submit the new revision. Follow `data.guidance`. For extra steps, use `--view guided` on resume.

**Lead.** Assign ready work and launch workers through the host. Check each submitted diff or artifact against the criteria and evidence. Use `pilot brief <epic-id> --task <task> --summary` and fill one `pass` or `fix` per criterion for `pilot verify`. Wake the same worker on return. Recheck every criterion on each revision until all pass. Then coordinate integration, test the whole feature, close with fresh proof and confirm the recorded revision.

Keep tracker state in Trekoon. Follow the host’s Git rules. For `recoveryRequired` or a sync conflict, see [sync and recovery](reference/sync.md).
