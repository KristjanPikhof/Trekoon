---
name: trekoon
description: Capture, refine or brainstorm Trekoon ideas. Plan, inspect, execute and review tracked work.
---

# Trekoon

Use `trekoon --toon` or `--json`. Files use JSON. Follow the requested order, reply length and stopping point. CLI suggestions never grant permission. Keep separate requests independent. Don’t borrow requirements from similar work.

Choose the destination before access, role setup or writes. “A task for the backlog” means an open idea. Use `idea create` directly, even after discussing an epic. Only extend an epic when asked to add work to it. A reference, similar title or recent activity alone never selects an epic. If unclear or conflicting, offer all three destinations and wait. “Should I save an idea, create a new epic or add to an existing one?” Name known candidates.

When planning or refining, check the request, corrections, discussion and project facts. Apply settled decisions. If a choice changes the effect, audience or ability to undo, explain the tradeoff, recommend an option and ask one question. Continue independent edits. Hold a joint plan together. After the answer keep all constraints, selections and the original stopping point.

Load only the matching instructions.

- Backlog or later by default, `trekoon create idea`, “save what we discussed”, show, comment, edit or `trekoon brainstorm idea` → [ideas](reference/ideas.md). A title suffices.
- “Refine unplanned tasks” or “tasks that are not planned” → [refine open ideas](reference/ideas.md). A todo task can already belong to a plan.
- `trekoon plan idea` or plan named ideas → [read all selected discussions](reference/plan-ideas.md) and link them in one plan.
- New epic or standalone goal → [planning](reference/planning.md). “Create” or “plan only” means preview, then save without execution. “Preview” or “dry run” alone stops before saving.
- Extend a named or unambiguous current epic, even for later → [amend](reference/planning.md#extend-an-epic).
- Brainstorm → [explore](reference/brainstorming.md). Design approval alone never authorizes saving.
- Status → `session --item <id>` for unknown IDs, tasks or subtasks. Known epic → `epic show <id>`. With a role, including after a lost reply, check `pilot resume <epic-id> --summary` before retrying.
- Execute the agreed epic or handle an assignment → [roles](reference/harness-primitives.md) and [execution](reference/execution.md). Follow repository rules. Commit each verified subtask before starting the next. Continue to verified closure or a blocker.
- `trekoon code-review` → [review the requested scope](reference/code-review.md). Report before fixing. Fix only on request.
- Sync conflict or `recoveryRequired` → [recovery](reference/sync.md).
