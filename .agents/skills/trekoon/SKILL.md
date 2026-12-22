---
name: trekoon
description: Plan, execute, and inspect Trekoon epics using lead review. Use for tracked work, dependencies, agent assignments, and progress.
---

# Trekoon

Use the lead-reviewed workflow for every new plan. Include a top-level `pilot` object in the import. The lead assigns work, reviews the evidence for each submission, and closes the epic with proof of the agreed outcome.

| Request | What to do |
| --- | --- |
| `trekoon brainstorm: <topic>` | Explore the design using [brainstorming](reference/brainstorming.md). Create a plan once the user accepts the design and requests planning. |
| `trekoon plan <goal>` | Read [planning](reference/planning.md), dry-run the file, then create the epic from that file. Return its ID, outcome, and any open decisions. Stop after planning unless execution was requested. |
| `trekoon <id>` or `analyze` | Read `epic show <epic-id>` for the plan. With an existing role, use `pilot resume <epic-id>` for current assignments, verdicts, and holds. Use `session --item <id>` to resolve a task or subtask to its epic. |
| `trekoon <id> execute` | Read [roles and handoffs](reference/harness-primitives.md) and [execution](reference/execution.md). Continue until the epic is accepted or progress needs a specific decision or unavailable input. |
| `trekoon code-review: <scope>` | Use [code review](reference/code-review.md) and report findings. Make fixes when requested. |

For “execute this”, use the epic just agreed in the conversation. If the ID is ambiguous, ask which epic the user means. In a fresh session without a role, read `trekoon --toon epic show <epic-id>`. Its `data.pilot` field identifies a lead-reviewed plan. If `data.pilot` is absent, read the saved tree with `epic show <epic-id> --all`. Use `epic export <epic-id>` for a Markdown copy. Report the remaining work and ask before creating a separate reviewed plan. Keep the original epic ID as a reference.

Follow `data.guidance` on claim or resume. For extra steps, use `trekoon --toon pilot resume <epic-id> --view guided`. Keep working on independent tasks while a decision is pending.

During execution, create the requested JSON files yourself. For `submission.json`, copy `data.template` from `pilot brief <epic-id> --task <task> --view guided`. Save test output to disk for file evidence. Fill every field and submit. As lead, continue through review, acceptance, a fresh integrated check and closure. A missing input file you can create is your next step.

Pass `--toon` explicitly on agent CLI calls. Keep tracker state in Trekoon and follow the host repository’s Git rules. If storage diagnostics report `recoveryRequired` or a sync conflict, consult [sync and recovery](reference/sync.md).
