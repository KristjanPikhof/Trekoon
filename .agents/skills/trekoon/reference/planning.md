# Planning Reference

## Create a lead-reviewed plan

For a request to plan one or more saved ideas, first [read their discussions and map the selection](plan-ideas.md). Add `ideas` beside `pilot` and resolve all holds before import. Omit `ideas` for other plans.

Include a top-level `pilot` object in every plan. Reuse the user’s agreed
behavior and decisions. Inspect the host repo for facts you can establish. Ask about choices that affect what users will see.
Keep an unanswered product question with the task keys it affects. Use an
empty list for a question that holds the whole feature.

Write one task per result that someone can use or verify. Split a prerequisite
when another worker can start from a contract or a fixture. Keep tightly
coupled edits together. A bounded investigation can deliver a recorded finding.
Choose parallel work by prerequisites, shared files and the cost of briefing
another person. Name the files or interfaces the worker needs and the checks that prove
the outcome. Include docs, independent review or follow-up fixes where
the feature calls for them.

The epic `description` becomes `presentBehavior`. Describe a verified fact or the need if current behavior is unknown. Put requested changes in `pilot.outcome` and task descriptions. Never describe planned work as shipped.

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

Use `proofKind` when you need a specific kind of proof. For example, require `"proofKind":"file"` for a request trace. Give the worker the check and the expected count. “It works” and “Checked” leave both unclear.

Save the JSON in `.trekoon/plans/plan.json`. The input file stays in JSON whether replies use `--toon` or `--json`.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run
```

Strict validation checks structure. Compare the preview against the original request and discussions, independently of your JSON. Match each requirement, exclusion and correction to a task and a concrete check. Verify the current behavior is factual. For example, a Reset task can link the right idea yet omit keeping sort order. Fix gaps and preview again. Never drop a held item or weaken validation.

For selected ideas, pass `--expect-ideas <id,id>` from the original selection on both commands. Check revisions, mappings and ready status. Keep `data.fingerprint`. Stop here for preview requests. To save, import the unchanged file.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary
```

Compare fingerprints. If they differ, inspect the saved epic with `trekoon --toon epic show <epic-id>` before execution. If they match, report `data.epic.id`, the outcome and open decisions. Stop here for planning requests. Omit strict mode only to save an unfinished draft without idea sources.

## Extend an epic

Use the named or clearly identified epic. For a preview, read the plan, show the proposed changes and stop before role setup. Check `epic show <id> --view compact` for `data.epic.status` and `data.archived`. If done or archived, explain the effect and ask before reopening unless already requested. Amending a done epic reopens it and moves the previous proof to lead history. Amending an archived epic requires `--unarchive` to restore it to the active list.

Before saving, run `pilot resume <id> --summary`. An epic summary with `data.lead` and `data.tasks` confirms lead access even with a launcher-supplied role. A task brief grants no amendment access. Never issue another role from a scoped session. Only an unscoped operator without an existing lead should use [lead setup](execution.md). If blocked, report missing access and keep the target.

Read `epic show <id>` for the version and current criteria, including revisions from `pilot criteria`. Use `--all` for descriptions. Prepare a full replacement file in the format above. Match tasks by ID. Copy each retained key, title, description, outcome, independentReview and every criterion (including exact proof wording and proofKind). Keep constraints, decisions, questions, deps and deliverables. Leave out generated IDs, task revisions and subtasks. Omitting a task deletes it. Keep every original idea source task, even after release. Changed work and its consumers need fresh checks.

When only adding work, pass `--preserve-tasks`. Put new requirements on the new task. Changing shared constraints or decisions reopens existing work.

Omit `ideas` to keep all sources. To add ideas, [read each selected discussion](plan-ideas.md) and include only the new open ideas with their revisions and covering task keys. Resolve holds first. Use the original selection for `--expect-ideas A,B`. Omit that flag when adding no ideas.

To save, run `pilot amend <id> --file revised.json --ref <version> --text "Reason and scope approval"` with the applicable flags. If stale or the reply is lost, check the saved plan and `pilot history <id>` before retrying. Verify IDs, assignments and links with `epic show` and `idea show`. Report the target and changed tasks, then stop unless asked to execute.
