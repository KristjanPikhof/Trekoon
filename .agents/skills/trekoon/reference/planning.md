# Planning Reference

## Create a lead-reviewed plan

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

This is a complete one-task import. The epic description records current
behavior. The task description records the result its worker owes.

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

Save the JSON in the host's gitignored `.trekoon/plans/` directory. Run
`trekoon --toon epic create --from-file <path> --dry-run`, inspect the
returned `data.pilot`, criteria and holds, then create from the same file
without `--dry-run`. Check the saved plan with `trekoon --toon epic show <epic-id>`.
Return the new epic's ID and requested outcome. Start work when execution
has been requested.
