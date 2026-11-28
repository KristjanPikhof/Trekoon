# Planning Reference

## Plan a lead-reviewed pilot

Reuse the user's agreed behavior and decisions. Inspect the host repo for
facts you can establish. Ask about choices that affect what users will see.
Keep an unanswered product question with the task keys it affects. Use an
empty list for a question that holds the whole feature.

Write one task per result that someone can use or verify. Split a prerequisite
when another worker can start from a contract or a fixture. Keep tightly
coupled edits together. A bounded investigation can deliver a recorded finding.
Choose parallel work by prerequisites, shared files and the cost of briefing
another person. Include docs, independent review or follow-up fixes where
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
criteria and holds, then create from the same file without `--dry-run`.
Return the new epic's ID and requested outcome. Start work when execution
has been requested.

## Plan a legacy epic


Create executable Trekoon DAGs, not prose. Done = decisions closed, strict dry-run passed, epic/tasks/subtasks/deps recorded, file/live graph checked, and the user can run `trekoon <epic-id> execute`.

Ask planning-critical questions before writing; use native question tool if available. Multi-select combinable choices; single-select exclusive. Preserve decisions; expand existing Trekoon items when apt.

## Research And Decision Preflight

Before writing JSON, read applicable agent guidance, current Git and Trekoon state, target symbols, nearby tests, runnable scripts, architecture docs, and external-state prerequisites. Record durable sources and resolved decisions in the epic description. Do not depend only on a temporary attachment or absolute scratch path.

Resolve every material implementation choice before creation. Use repository evidence, ask exactly one narrow question when only the decision owner can answer, or create a `decision` task that records alternatives, recommendation, decision artifact, and acceptance. Every affected implementation task must depend on it. Words such as "decide", "either", "such as", "if needed", and "where practical" inside an implementation task signal unfinished planning unless they describe a bounded diagnostic task.

Only true product, authority, compatibility, or irreversible-operation decisions block planning. Discoverable facts trigger more research, not a question.

## Model And Quality

- Epic: outcome, scope, constraints, verification gates.
- Task: subsystem/domain unit one agent can own.
- Subtask: implementation/test/verification step.
- Dependency: hard prerequisite, not preferred order.
- New entities start `todo`; never `in_progress`, `blocked`, or `done`.

Epic title: `<Product/Area>: <deliverable> to <user/system outcome> (<key constraint>)`. Its description uses these exact line-leading sections: `Goal:`, `In scope:`, `Out of scope:`, `Success:`, and `Verification gates:`. Add `Decisions:`, `Research:`, and `Risks:` when applicable.

Task title: `[<Subsystem>] <verb> <artifact/interface> to <observable outcome>`. Set one non-empty lane-style `owner` in the JSON. The description uses these exact line-leading sections in order:

```text
Target files: <primary production, test, docs, or generated paths>
Read first: <symbols, patterns, tests, and contracts>
Do not touch: <explicit scope fence>
Acceptance: <numbered observable outcomes>
Verify: <cwd + exact command or numbered manual procedure + expected result>
Evidence: <where to append command, exit/result, counts, observations, or artifact>
Parallelism: <safe peers and disjoint paths, or blocking task refs>
```

Use `Target scope:` instead of `Target files:` only for work such as a read-only diff review with no owned file. Add `Integration/compatibility:`, `Findings:`, or `Split rationale:` when applicable. Use the labels verbatim, not synonyms hidden in prose.

One task owns one subsystem contract and one observable outcome. Split it when it crosses architectural layers, owns more than five primary production files, has more than four independent acceptance clauses, or cannot be reverted independently. If a split would make the interface less coherent, add `Split rationale:` and keep one owner accountable for the whole boundary.

Subtasks are atomic and use exact line-leading `Artifact:`, `Completion:`, and `Verify:` sections. `Completion:` names the action and observable done-when state. `Verify:` names a direct command or manual procedure and its expected result; it may reference the parent's evidence destination. No filler subtasks such as "review files", "implement changes", or "run tests".

Every behavior-changing implementation or test task must own at least one real subtask that names the concrete artifact and close condition; a long task description is not decomposition. Atomic docs, review, fixes, decision, research, and spike tasks may omit subtasks when the task itself owns one artifact and one observable outcome. Strict quality reports `plan_task_not_decomposed` for other childless tasks.

Canonical good task desc (compact):

```text
Target files: src/auth/refresh.ts, src/auth/refresh.test.ts
Read first: src/auth/login.ts handler pattern
Do not touch: src/billing/*
Acceptance: A1 POST /auth/refresh rotates the pair; A2 the old token fails reuse.
Verify: cwd=.; run `bun test src/auth/refresh.test.ts`; expect exit 0 and A1-A2 pass.
Evidence: append the command, exit code, and test count to this task.
Parallelism: blocked by @token-types; safe with @billing because paths are disjoint.
Integration/compatibility: preserve the existing login response shape.
Findings: follow login.ts validation -> service -> response mapping.
```

`Verify:` must be copy-pasteable. Name the working directory, required environment or fixture, command or numbered manual steps, and expected assertion or observation. `Evidence:` names the durable task append or artifact. "Focused tests", "related tests", unqualified test filters, and "manual review" are not verification contracts.

## Delegation Graph

No dependency edge means work is genuinely safe in parallel, not merely desirable to start early. Same-wave tasks must have disjoint primary production write paths and stable interfaces. Merge or sequence tasks that share a file, cross the same ownership boundary, or assign the same owner twice in one wave. An exception needs a concrete file-ownership split in `Parallelism:`.

Keep the initial wave to 3-4 active lanes unless the epic records a capacity rationale. Set owners at creation with the `owner` field; lane names such as `api-lane`, `ui-lane`, and `docs-lane` describe work boundaries, not necessarily final agents. Use dependency edges only for hard prerequisites, omit transitively redundant edges, and use subtask deps only when task-level sequencing is too coarse.

## External Mutation Gates

Publishing, deployment, migration, data repair, and remote configuration use a gated chain:

1. A read-only preflight task proves authority, credentials, target, preview/dry-run, idempotency, rollback, and a post-mutation proof command.
2. A mutation task depends on preflight and any explicit user approval. Its acceptance names the exact bounded mutation and rollback trigger.
3. A proof task depends on mutation and records the remote result, health/readiness check, migration or version evidence, and rollback status.

Never hide a remote mutation in an implementation or verification step, and never make it ready before its authority and safety gates.

## Efficient Creation

Create graphs from one structured v1 plan file. Values pass verbatim (no escaping), and owner is set inline. Always write it to the gitignored `.trekoon/plans/` directory with a timestamped name, then strict-preflight and create from that same file:

```bash
mkdir -p .trekoon/plans
PLAN=.trekoon/plans/plan-$(date +%Y%m%d-%H%M%S).json
# write the plan JSON to $PLAN
trekoon --toon epic create --from-file "$PLAN" --quality strict --dry-run
trekoon --toon epic create --from-file "$PLAN" --quality strict
```

Strict quality is the floor, not a replacement for architecture judgment. It checks the v1 contract before mutation; do not fall back to warn mode to push a new plan through. Existing v1 callers can use `--quality warn` for a non-blocking report or omit `--quality` for compatibility.

On a dry-run or create failure, fix the offending line in the file and rerun. Never re-emit the whole plan. `--from-file <path>` requires a regular file and enforces the plan-size cap before parsing; `--from-file -` reads stdin through the same capped reader. Never write plan files elsewhere; `.trekoon/plans/` is gitignored and safe to clean once the epic exists.

```json
{
  "title": "Auth: refresh tokens to reduce login churn (API + UI)",
  "description": "Goal: Rotate refresh tokens without changing the login response shape.\nIn scope: Refresh endpoint, one UI retry, tests, docs, review, and fixes.\nOut of scope: Billing and identity-provider changes.\nSuccess: Expired sessions refresh once; revoked or reused tokens require login.\nVerification gates: Auth and UI tests pass; docs match behavior; review findings are resolved.\nDecisions: Rotate on every refresh and retry once.\nCapacity rationale: One API contract must land before the UI, docs, review, and fixes chain.",
  "tasks": [
    {
      "key": "api",
      "title": "[API] add refresh endpoint to rotate sessions",
      "description": "Target files: src/auth/refresh.ts, tests/auth/refresh.test.ts\nRead first: src/auth/login.ts validation and response mapping.\nDo not touch: src/billing/* or the login response schema.\nAcceptance: A1 refresh rotates the pair; A2 expiry, revocation, reuse, and malformed input fail without a token leak.\nVerify: cwd=.; run `bun test tests/auth/refresh.test.ts`; expect exit 0 and A1-A2 cases pass.\nEvidence: append the command, exit code, and test count to this task.\nParallelism: foundation task; no safe peer writes these files.",
      "owner": "api-lane"
    },
    {
      "key": "ui",
      "title": "[UI] retry one expired session through refresh",
      "description": "Target files: src/ui/session.ts, tests/ui/session.test.ts\nRead first: @api acceptance and the current unauthorized-response handler.\nDo not touch: login form or billing UI.\nAcceptance: A3 one expired request retries once; refresh failure clears the session and opens login.\nVerify: cwd=.; run `bun test tests/ui/session.test.ts`; expect exit 0 and retry, no-loop, and failure cases pass.\nEvidence: append the command, exit code, and test count to this task.\nParallelism: blocked by @api; its paths are disjoint after the API contract lands.",
      "owner": "ui-lane"
    },
    {
      "key": "docs",
      "title": "[Docs] document refresh and retry behavior",
      "description": "Target files: README.md\nRead first: @api and @ui acceptance plus existing auth documentation.\nDo not touch: unrelated setup and billing sections.\nAcceptance: A4 README states rotation, one retry, and login fallback.\nVerify: cwd=.; run `rg -n \"refresh token|retry once|require login\" README.md`; expect all three behaviors to match A1-A3.\nEvidence: append the matched headings and line numbers to this task.\nParallelism: blocked by @ui, which is already blocked by @api.",
      "owner": "docs-lane"
    },
    {
      "key": "review",
      "title": "[Review] inspect the complete auth refresh diff",
      "description": "Target scope: git diff main...HEAD for @api, @ui, and @docs.\nRead first: epic acceptance and recorded verification evidence.\nDo not touch: all files; this task records findings only.\nAcceptance: A5 append severity-tagged findings with file/line evidence, or an explicit no-findings result.\nVerify: cwd=.; run `git diff --check && git diff --stat main...HEAD`; expect exit 0 before review closeout.\nEvidence: append commands plus each finding or the no-findings result to this task.\nParallelism: blocked by @docs, which transitively includes both implementation tasks.",
      "owner": "review-lane"
    },
    {
      "key": "fixes",
      "title": "[Fixes] resolve accepted refresh review findings",
      "description": "Target scope: only files named by accepted @review findings.\nRead first: all @review findings and prior task evidence.\nDo not touch: unrelated files or rejected findings.\nAcceptance: A6 accepted findings are resolved and A1-A4 still hold.\nVerify: cwd=.; run `bun test tests/auth/refresh.test.ts tests/ui/session.test.ts`; expect exit 0 with both suites passing.\nEvidence: append finding dispositions, command, exit code, and test count to this task.\nParallelism: blocked by @review; one owner coordinates overlapping fixes.",
      "owner": "fixes-lane"
    }
  ],
  "subtasks": [
    { "parent": "@api", "key": "api-tests", "title": "Add refresh endpoint matrix", "description": "Artifact: table-driven cases in tests/auth/refresh.test.ts.\nCompletion: success, expiry, revocation, reuse, and malformed rows assert status and rotation behavior.\nVerify: cwd=.; run `bun test tests/auth/refresh.test.ts`; expect every matrix row to pass." },
    { "parent": "@ui", "key": "ui-retry", "title": "Implement bounded refresh retry", "description": "Artifact: retry branch and cases in src/ui/session.ts and tests/ui/session.test.ts.\nCompletion: an expired request retries exactly once, while refresh failure clears the session.\nVerify: cwd=.; run `bun test tests/ui/session.test.ts`; expect retry, no-loop, and failure cases to pass." }
  ],
  "deps": [
    { "source": "@ui", "dependsOn": "@api" },
    { "source": "@docs", "dependsOn": "@ui" },
    { "source": "@review", "dependsOn": "@docs" },
    { "source": "@fixes", "dependsOn": "@review" }
  ]
}
```

Refs: `@key` = temp key declared in the same plan; anything else = existing UUID. Unknown keys / missing fields / bad statuses fail with per-path issues.

Use `--from-file` for graph creation and `epic expand`/`task create-many`/`subtask create-many`/`dep add-many` for additions. Inline pipe-delimited specs exist for tiny graphs but are not recommended — plan files are always safer.

Add `--dry-run` to validate the same graph as real create without writing rows or events. `epic create --from-file` machine output preserves descriptions, owners, dependencies, mappings, counts, and the requested quality report.

## Append, Validate, Handoff

Append notes/refinements/evidence; do not rewrite desc:

```bash
trekoon --toon task update --ids id1,id2,id3 --append "Shared verification: bun test tests/payments"
```

`epic update <id> --append` appends only to epic description. No scoped "append to all tasks in epic"; never `task update --all --append` unless every DB task is intended. Bulk append is per-row, not atomic.

After create/expand, keep the create response and inspect the live records:

```bash
trekoon --toon epic show <epic-id> --all
trekoon --toon epic waves <epic-id>
```

Round-trip before handoff. Compare `result.counts` and mappings with the file; compare every live title, description, owner, and dependency edge with its v1 spec; confirm the quality report is handoff-ready; confirm wave 1 has the intended 3-4 lanes and warnings are empty. Stop and reconcile any mismatch. The first strict slice has no separate round-trip command, so use the create response, `epic show --all`, and `epic waves`.

`epic waves` groups tasks into topological waves with `blockedBy`, owner, ready flags, summary counts, and graph warnings. Copy that structure into the handoff table. For counts-only progress use `epic waves <epic-id> --summary`; for candidate lists use `task ready`.

## Standard Epic Tail

End every non-trivial epic with this closure chain (the skill requires review anyway — model it as tasks):

- `docs` task: update docs/help/changelog surfaces; depends on all behavior-changing impl tasks.
- `review` task: code-review the epic's full diff; depends on docs and any implementation task not already its ancestor. Records findings only (severity-tagged appends); never fixes.
- `fixes` task: resolve review findings, rerun verification; depends on review.

Skip only for trivial single-task epics; note the accepted gap in the epic description.

### User-facing execution handoff template
Title: <short plan title>
Description: <one-sentence what problem is solved / goal>
Epic: <full-epic-uuid>
Branch: <recommended-branch-name>

Wave 1
| Task title | Blocked by |
|---|---|
| <task title> (<owner/lane>) | None |

Wave 2
| Task title | Blocked by |
|---|---|
| <task title> (<owner/lane>) | <task title> |

Choose execution prompt:

Option 1 - simple execution:
```bash
trekoon <full-epic-id> execute
```

Option 2 - team-lead execution:
```bash
Load the Trekoon skill and execute epic ID: <full-epic-id>. Act as the team lead by delegating tasks to subagents, validating their work against the Trekoon epic requirements, and ensuring each subagent completes their assigned responsibilities correctly.
```

Keep the handoff compact. Include each wave needed to show hard dependencies; omit empty later waves.

## Search And Replace

Use scoped search before manual reads for repeated paths/labels/owners. Start at the narrowest valid scope, then widen only if needed: subtask search/replace, then task search/replace, then epic search/replace.

```bash
trekoon --toon epic search <epic-id> "path/to/somewhere"
trekoon --toon epic replace <epic-id> --search "path/to/somewhere" --replace "path/to/new-path"
trekoon --toon epic replace <epic-id> --search "path/to/somewhere" --replace "path/to/new-path" --apply
```

Guardrails: literal search; narrow `--fields` when useful; preview before `--apply`; prefer scoped replace over manual edits.
