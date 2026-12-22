---
name: trekoon
description: Plan, execute, and inspect Trekoon epics using lead review. Use for tracked work, dependencies, agent assignments, and progress.
---

# Trekoon

Plan with a top-level `pilot` object. The lead assigns tasks, reviews evidence and closes the epic with proof of the agreed outcome.

| Request | What to do |
| --- | --- |
| `trekoon brainstorm: <topic>` | [Explore the design](reference/brainstorming.md). Plan when the user accepts it and requests a plan. |
| `trekoon plan <goal>` | Follow [planning](reference/planning.md). Dry-run and import the same file. Report the epic ID, outcome and open decisions. Stop unless asked to execute. |
| `trekoon <id>` or `analyze` | Read `epic show <epic-id>`. With a role, use `pilot resume <epic-id> --summary`. Resolve task or subtask IDs with `session --item <id>`. |
| `trekoon <id> execute` | Read [roles and handoffs](reference/harness-primitives.md) and [execution](reference/execution.md). Continue until verified closure or a missing decision or input blocks all work. |
| `trekoon code-review: <scope>` | Follow [code review](reference/code-review.md). Report findings. Fix them when asked. |

For “execute this”, use the agreed epic. Ask if the ID is unclear. Without a role, check `epic show <epic-id>`. If `data.pilot` is absent, inspect the saved tree with `--all` or use `epic export <epic-id>` for Markdown. Report remaining work and ask before creating a reviewed plan. Reference the original ID.

Use `trekoon --toon` for replies or `--json` when needed. Input files are JSON.

Claim once with `pilot claim <epic-id> --task <task> --summary`. Follow `data.guidance`. Verify each criterion. Save the evidence and create `submission.json` from `data.template` before running submit. After a return or interruption, resume with `--summary`. For step-by-step help, use `pilot resume <epic-id> --view guided`.

As lead, review the submission. After acceptance, rerun the whole feature. In `proof.json`, set `revision` to the implementation path, full commit or verified run ID. Point `proof` at the new results. Close and verify.

Keep tracker state in Trekoon. Follow the host’s Git rules. For `recoveryRequired` or a sync conflict, see [sync and recovery](reference/sync.md).
