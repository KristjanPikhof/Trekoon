# Plan or extend an epic

## Create a lead-reviewed plan

To plan saved ideas, start with [selected ideas](plan-ideas.md), place `ideas` beside `pilot`, and resolve all holds before saving. Omit `ideas` for ordinary plans.

Include a top-level `pilot` object in every plan. Reuse the user's agreed behavior and decisions, inspect the repo for facts you can verify, and ask about choices that change what users see. Attach any unanswered product question to the task keys it affects (or an empty list to hold the whole feature).

Write one task per result that someone can use or verify. Split a prerequisite
when another worker can start from a contract or a fixture. Keep tightly
coupled edits together. A bounded investigation can deliver a recorded finding.
Choose parallel work by prerequisites, shared files and the cost of briefing
another person. Name the files or interfaces the worker needs and the checks that prove
the outcome. Include docs, independent review or follow-up fixes where
the feature calls for them.

The epic `description` becomes `presentBehavior`: state a verified current fact (or the user's need if unknown), never describe planned work as already shipped, and put the requested change in `pilot.outcome` and task descriptions.

```json
{
  "title": "Resume after renewal",
  "description": "A reader currently loses the interrupted action.",
  "tasks": [{"key":"ui","title":"Resume the action","description":"Retry a saved action once."}],
  "pilot": {
    "outcome": "Readers can continue after renewal.",
    "constraints": ["Retry once."],
    "decisions": ["Preserve the original action."],
    "criteria": [{"id":"journey","outcome":"A renewed session resumes the action.","proof":"Record a complete journey."}],
    "tasks": {"ui":{"criteria":[{"id":"resume","outcome":"The action runs once.","proof":"Show the request count."}]}}
  }
}
```

For a consumer and a prerequisite, add a graph edge such as
`{"source":"@ui","dependsOn":"@api"}` to `deps` and a matching
`{"source":"ui","dependsOn":"api","result":"Versioned renewal fixture"}`
to `pilot.deliverables`. Put an open choice in `pilot.questions`, for
example `{"text":"Which sign-in route handles denial?","tasks":["ui"]}`.
Set `independentReview: true` on the pilot task if someone besides the
worker must verify the submission. Stable criterion IDs let a reviewer
name exactly which behavior needs more proof.

Use `proofKind` when a specific proof type matters (for example, `"proofKind":"file"` for a request trace). Tell the worker what to check and what result proves it; vague checks like "It works" or "Checked" are not enough.

Use `@key` from this plan for subtask parents and both ends of each dependency. Run `mkdir -p .trekoon/plans` and save the JSON in `.trekoon/plans/plan.json`. The input file stays in JSON whether replies use `--toon` or `--json`.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run
```

`--quality strict` checks structure, not scope. Review the preview against the original request and threads independently of your JSON: make sure every requirement, exclusion, and correction maps to a task and concrete check, and verify `presentBehavior` is factual. Fix any gap and preview again without dropping held items or weakening validation.

For selected ideas, pass `--expect-ideas <id,id>` from the original selection on both commands and confirm revisions, mappings, and ready status. Save `data.fingerprint`. Stop here if the user asked for a preview; otherwise import the unchanged file:

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary
```

Compare fingerprints; if they differ, inspect the saved epic with `trekoon --toon epic show <epic-id>` before running work. Otherwise return `data.epic.id`, outcome, and open decisions, then stop. Omit `--quality strict` only when saving an unfinished draft without idea sources.

## Extend an epic

1. **Check target and status.** Use the named or clearly identified epic. Run `epic show <id> --view compact` to check `data.epic.status` and `data.archived`. For a preview, show the proposed changes and stop before role setup. If the epic is done or archived, explain the effect and ask before proceeding unless already requested: amending a done epic reopens it (moving prior proof to lead history), and amending an archived epic requires `--unarchive` to restore it to the active list.
2. **Confirm lead access.** Before saving, run `pilot resume <id> --summary`. You have lead access only if the reply contains `data.lead` and `data.tasks` (a task brief does not grant amendment access). Never issue a new role from a scoped session; only an unscoped operator with no existing lead should run [lead setup](execution.md). If blocked, report missing access and keep the same target.
3. **Build the full replacement.** Read `epic show <id>` for the current version and criteria (including `pilot criteria` revisions) and `--all` for descriptions, then write a full replacement in the creation format above:
   - **Keep:** retained task keys (matched by ID), titles, descriptions, outcomes, `independentReview`, exact criteria (including proof wording and `proofKind`), constraints, decisions, questions, deps, deliverables, and every original idea source task (even after release). Omitting a task deletes it, and changed work or consumers need fresh checks.
   - **Omit:** generated IDs, task revisions, and subtasks (retained tasks keep theirs).
   - **Adding work only:** pass `--preserve-tasks` and put new requirements on the new tasks (editing shared constraints or decisions reopens existing work).
   - **Adding ideas:** omit `ideas` and `--expect-ideas` when not adding sources. To add open ideas, [read each thread](plan-ideas.md), resolve holds first, include only the new sources in `ideas`, and pass the exact requested IDs via `--expect-ideas A,B`.
4. **Save and verify.** Run `pilot amend <id> --file revised.json --ref <version> --text "Reason and scope approval"` with any needed flags. If the version is stale or the reply is lost, check `epic show <id>` and `pilot history <id>` before retrying. Verify task IDs, assignments, and idea links with `epic show` and `idea show`, report the target and changed tasks, and stop unless asked to execute.
