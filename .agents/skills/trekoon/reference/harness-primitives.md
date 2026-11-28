# Harness Primitives

## Pilot roles and handoffs

Launch each worker with only its assigned `TREKOON_ROLE_FILE`. Use a private
directory outside every Git checkout and an unused path for each new grant.
Point the environment variable at the file. The CLI reads the credential.
Use `pilot resume` to identify your assignment. Keep the file contents out
of shell output, transcripts and Git. A successful `pilot claim` already
contains the worker brief.

Record questions, answers and handoffs through the pilot before using the
runtime's message or wake-up facility. A returning participant can use
`pilot resume` or `pilot history`. The host repo determines whether to commit,
push or merge. Include the actual revision in the handoff. A local human
can recover a lost lead role from an interactive terminal.

## Legacy runtime workflow


Trekoon is durable state; local todo/task tools display only. If they disagree, Trekoon wins.

| Need | Instruction |
|---|---|
| Orient | Read `session` for startup (includes `suggestions`), `epic waves` for lane shaping, and `epic waves --summary` for focused status. |
| Display | Local tools only for lane/status notes. |
| Ask | Native question tool if available; else one concise question. |
| Delegate | Epic execution uses subagents by default for independent work. |
| Explore | Read-only agents for noisy lookup/logs/research. |
| Execute | Write-capable agents for bounded lanes. |
| Test | Run checks for touched scope. |
| Review | Review agent/skill for non-trivial code changes when available. |
| Record | Append progress, blockers, tests, review, evidence. |

## Delegation And Runtime

Treat "execute this epic/plan", "use/spawn subagents", and "delegate/parallelize lanes" as orchestration. If independent lanes/subagents exist, delegate by default; parent coordinates deps, orientation, synthesis. Keep tiny/tightly coupled tasks in parent. If harness needs permission, ask with lane count. Generate lane handoff prompts with `trekoon --toon task brief <task-id> --owner <lane>`.

Harness notes:
- Codex: use exposed subagents; if policy needs explicit wording, ask before broad execution. Do not silently do broad work in parent. Use `spawn_agent`/`send_input`/`wait_agent`/`resume_agent`/`close_agent` when available.
- Claude Code: normal subagents for bounded work. Parallel `Bash` Trekoon calls read-only except atomic claim; serialize status/`task done`.
- OpenCode: `@explore` read-only; `@general`/native Task write-capable; `question` when available.
- Pi/other: native task/subagent/question tools.

## Review

For non-trivial implementation, run separate review before closing task/epic. Prefer review agent/skill; review diff for correctness/regressions/tests/security/reliability/performance/integration risk. Tiny docs/mechanical changes may skip; run checks and append gap:

```bash
trekoon --toon task update <task-id> --append "Review: <summary or accepted gap>"
```

## Atomic Claim / Append / Done

```bash
trekoon --toon task claim <task-id> --owner <name>
trekoon --toon subtask claim <subtask-id> --owner <name>
trekoon --toon task update <task-id> --append "Started implementation"
trekoon --toon task update <task-id> --append "Verified: <commands/results>"
trekoon --toon task update <task-id> --append "Review: <result or accepted gap>"
trekoon --toon task update <task-id> --append "Blocked by <reason>" --status blocked
trekoon --toon task done <task-id>
```

`task claim` races safely; loser sees owner; `task update --status in_progress` does not. After claiming, read `trekoon --toon task show <task-id> --all` for the full brief. Append; do not rewrite desc. Bulk updates should use narrow `--ids`; tasks accept `--append`, `--status`, and/or `--owner`, while epics/subtasks have narrower documented fields. Serialize append/status changes after rereading state. `task done` auto-walks tasks from `todo`/`blocked`; subtasks must claim or move through `in_progress` before `done`.

## Planning Input

Create graphs from plan files: first run `epic create --from-file .trekoon/plans/plan-<datetime>.json --quality strict --dry-run`, then create from that same file with `--quality strict` (verbatim values, no escaping; gitignored dir, fix-in-place retries). Details: `planning.md`.
