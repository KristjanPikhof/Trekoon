# Planning Reference

Create executable Trekoon DAGs, not prose. Done = epic/tasks/subtasks/deps recorded, graph validated, user can run `trekoon <epic-id> execute`.

Ask planning-critical questions before writing; use native question tool if available. Multi-select combinable choices; single-select exclusive. Preserve decisions; expand existing Trekoon items when apt.

## Inputs

Synthesize: goal/outcome; decisions/rejected options; constraints; affected paths/interfaces/workflows; verification gates/evidence; graph-blocking unknowns. If enough, plan. If not, do targeted research for discoverable facts, then ask exactly one narrow question only for a decision/unknown that still blocks graph creation.

## Model And Quality

- Epic: outcome, scope, constraints, verification gates.
- Task: subsystem/domain unit one agent can own.
- Subtask: implementation/test/verification step.
- Dependency: hard prerequisite, not preferred order.
- New entities start `todo`; never `in_progress`, `blocked`, or `done`.

Epic title: `<Product/Area>: <deliverable> to <user/system outcome> (<key constraint>)`. Desc: goal/why, in/out scope, success, risks/constraints, verification gates, decisions/research.

Task title: `[<Subsystem>] <verb> <artifact/interface> to <observable outcome>`. Desc includes target files/UI renderers, read-first, do-not-touch, acceptance/user-visible goal, tests/manual commands, integration/compat, owner/lane, parallelism (`can run in parallel with ...`/`blocked by ...`), findings.

Subtasks are imperative/specific: artifact + completion signal; inherit parent scope unless stated. No filler subtasks: skip vague checklist items like "review files", "implement changes", or "run tests" unless tied to a concrete artifact/command and completion signal.

Canonical good task desc (compact):

```text
Target files: src/auth/refresh.ts, src/auth/refresh.test.ts
Read first: src/auth/login.ts handler pattern
Do not touch: src/billing/*
Acceptance: POST /auth/refresh returns a new token pair and invalidates the old token.
Verify: bun test src/auth/refresh.test.ts
Owner: auth-lane
Can run in parallel with: billing-lane. Blocked by: task-types.
Findings: follow login.ts validation -> service -> response mapping.
```

## Delegation Graph

No dependency edge = parallel candidate. Different subsystems become lanes; same subsystem groups/sequences. Keep active lanes ~3-4 tasks. Set owners at creation: the `owner` field in plan files / 5th compact-spec field, or `task create --owner <lane>`. Use lane-style owners such as `api-lane`, `ui-lane`, and `docs-lane`; they describe planned work lanes, not necessarily the final executing agent. Bulk after the fact: `trekoon --toon task update --ids <csv> --owner <lane-name>`. Use task deps for hard prereqs; subtask deps only when task-level too coarse.

## Efficient Creation

Prefer a structured plan file for any non-trivial graph — values are passed verbatim (no pipe escaping), and owner is set inline. Always write it to the gitignored `.trekoon/plans/` directory with a timestamped name, then preflight and create the graph from that same file:

```bash
mkdir -p .trekoon/plans
PLAN=.trekoon/plans/plan-$(date +%Y%m%d-%H%M%S).json
# write the plan JSON to $PLAN
trekoon --toon epic create --from-file "$PLAN" --dry-run   # preflight: per-spec summary, no writes
trekoon --toon epic create --from-file "$PLAN"             # create from the same file
```

On a dry-run or create failure, fix the offending line in the file and rerun — never re-emit the whole plan. `--from-file <path>` requires a regular file and enforces the plan-size cap before parsing; `--from-file -` reads stdin through the same capped reader. Never write plan files anywhere else in the project; `.trekoon/plans/` is gitignored and safe to clean once the epic exists.

```json
{
  "title": "Auth: refresh tokens to reduce login churn (API + UI)",
  "description": "Add refresh token support, update the login UI, document behavior, review the diff, and fix findings.",
  "tasks": [
    { "key": "api", "title": "[API] add refresh token endpoint", "description": "Target files: src/auth/*.ts\nVerify: bun test tests/auth", "owner": "api-lane" },
    { "key": "ui", "title": "[UI] refresh expired sessions", "description": "Target files: src/ui/session.ts\nVerify: bun test tests/ui/session.test.ts", "owner": "ui-lane" },
    { "key": "docs", "title": "[Docs] document refresh flow", "description": "Update README/help after API and UI behavior lands.", "owner": "docs-lane" },
    { "key": "review", "title": "[Review] inspect auth refresh diff", "description": "Review only; append findings, do not fix.", "owner": "review-lane" },
    { "key": "fixes", "title": "[Fixes] resolve review findings", "description": "Fix accepted review findings and rerun verification.", "owner": "api-lane" }
  ],
  "subtasks": [
    { "parent": "@api", "key": "api-tests", "title": "Add endpoint tests", "description": "Cover success, expiry, and invalid token cases." },
    { "parent": "@ui", "key": "ui-expiry", "title": "Handle expiry", "description": "Retry once through the refresh endpoint, then require login." }
  ],
  "deps": [
    { "source": "@ui", "dependsOn": "@api" },
    { "source": "@docs", "dependsOn": "@api" },
    { "source": "@docs", "dependsOn": "@ui" },
    { "source": "@review", "dependsOn": "@docs" },
    { "source": "@fixes", "dependsOn": "@review" }
  ]
}
```

Refs: `@key` = temp key declared in the same plan; anything else = existing UUID. Unknown keys / missing fields / bad statuses fail with per-path issues.

Inline compact specs remain available for small graphs:

| Need | Command |
|---|---|
| New known graph | `trekoon --toon epic create ... --task ... --subtask ... --dep ...` |
| Existing additions | `trekoon --toon epic expand <epic-id> ...` |
| Many sibling tasks | `trekoon --toon task create-many --epic <epic-id> --task ...` |
| Many sibling subtasks | `trekoon --toon subtask create-many <task-id> --subtask ...` |
| Many deps | `trekoon --toon dep add-many --dep ...` |

Add `--dry-run` to `epic create` (either form) to validate the same graph as real create without writing rows or events. Create/expand machine output preserves stable record shapes, including descriptions, plus mappings and counts.

## Compact Spec Hazards

These apply to inline compact specs only — `--from-file` plans are immune (values pass verbatim).

Specs are pipe-split. Escapes: `\|` pipe, `\\` slash, `\n`/`\r`/`\t`; other `\X` invalid. Do not paste regex/shell escapes (`\?`, `\.`, `\{`, `\(`, `\[`). Rephrase exact regex/operators like `!=`.

Shapes (status optional/default `todo`; omit unless deliberate):
- `--task key|title|desc[|status[|owner]]` — empty status sets owner with default status: `key|title|desc||lane`
- `--subtask key|title|desc[|status]` for `subtask create-many`
- `--subtask parent|key|title|desc[|status]` for `epic create/expand`
- `--dep source|depends-on` = source blocked by prerequisite.

A non-empty task status must be a valid status (`todo`, `in_progress`, `done`, `blocked`); anything else fails fast, which also catches pipe-shifted fields.

Always provide separate title and description fields. For `epic create/expand`,
`--subtask "@parent|key|long sentence"` is invalid because the long sentence is
only the title; add a fourth description field.

Pipe footguns: mid-value raw `|` shifts fields/status and fails fast when invalid; `||`/multi-pipe shell fragments add fields/fail validation; trailing `|` empties desc. Preflight with `--dry-run` (echoes per-spec title/status/owner/desc length without writing); a quick regex check also works: `grep -nE '(^|[^\\])\|\||\|$' specs.txt`. If descriptions need pipes or regex text, switch to `--from-file`.

Bad compact spec:

```text
--task "task-docs|[Docs] verify token text|Search currentUpdatedAt|updatedAt-ms and /stream\?token=\{token\}.|todo"
```

Good compact spec:

```text
--task "task-docs|[Docs] verify token text|Search docs for currentUpdatedAt, updatedAt-ms, stream token query contract, and token parameter examples.|todo"
```

Bad subtask spec:

```text
--subtask "@task-docs|task-docs-search|Search docs for token examples and update stale wording."
```

Good subtask spec:

```text
--subtask "@task-docs|task-docs-search|Search token examples|Search docs for token examples and update stale wording."
```

Temp-key refs: same command = `@key`; later commands/`dep add-many` = real UUID. Bare refs are IDs. Task and subtask temp keys share one namespace per command — prefix subtask keys with the parent key (`t1-s1`) so they never collide. `epic create` returns `result.mappings`.

## Append, Validate, Handoff

Append notes/refinements/evidence; do not rewrite desc:

```bash
trekoon --toon task update --ids id1,id2,id3 --append "Shared verification: bun test tests/payments"
```

`epic update <id> --append` appends only to epic description. No scoped "append to all tasks in epic"; never `task update --all --append` unless every DB task is intended. Bulk append is per-row, not atomic.

After create/expand, validate in one call:

```bash
trekoon --toon epic waves <epic-id>
```

Returns tasks grouped into topological waves with `blockedBy`/`blocks`, owner, ready flags, summary counts, and graph warnings (cycles, cross-granularity/external deps). Confirm counts match the plan, wave 1 ready count is right, warnings are empty, and copy the wave structure straight into the handoff table. Owner is also preserved in `session`, `task ready`, `task next`, `task show`, and `epic show`. Fall back to `epic progress`/`suggest`/`task ready` only for status-focused checks.

## Standard Epic Tail

End every non-trivial epic with this closure chain (the skill requires review anyway — model it as tasks):

- `docs` task: update docs/help/changelog surfaces; depends on all behavior-changing impl tasks.
- `review` task: code-review the epic's full diff; depends on all impl tasks + docs. Records findings only (severity-tagged appends) — never fixes.
- `fixes` task: resolve review findings, rerun verification; depends on review.

Skip only for trivial single-task epics; note the accepted gap in the epic description.

### User-facing execution handoff template
Title: <short plan title>
Description: <one-sentence what problem is solved / goal>
Epic: <full-epic-uuid>
Branch: <recommended-branch-name>

Wave 1
| Task title | Blocked by | Blocks |
|---|---|---|
| <task title> (<owner/lane>) | None | <task title> or <None> |

Wave 2
| Task title | Blocked by | Blocks |
|---|---|---|
| <task title> (<owner/lane>) | <task title> | <task title> / <None> |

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
