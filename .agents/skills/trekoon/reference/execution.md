# Execution Reference

## Execute a lead-reviewed pilot

1. Open `epic show <epic-id>` and recover the current lead's view with
   `pilot resume <epic-id>`. On first enrollment the local operator issues
   the lead role. Keep the same role file across context resets.
2. Assign a ready result with `pilot assign <epic-id> --task <id> --name
   <worker> --role-out <private-path>`. Give the child that file through
   `TREKOON_ROLE_FILE` and the epic and task IDs. The child claims the task
   with `pilot claim` and receives the brief in the response. Use `pilot brief`
   for a later targeted read. A fresh child with the same role uses `pilot resume`.
   To replace a worker or reviewer, read the task brief and pass its current
   `revision` as `--ref` when issuing the replacement role.
3. Implement the result under the host's Git rules. Include actual submitted
   commit IDs, or a stable artifact revision for non-Git work. Submit a JSON
   file with the current criteria revision, summary, artifact, evidence by
   criterion ID, commits and any gaps. Preserve evidence from prior attempts.
4. The lead checks the named revision. If a case is missing, use
   `pilot return` with the submission ID, criterion and requested correction.
   The worker resubmits. Accept the corrected submission by its own ID after
   verifying the evidence, outstanding subtasks and any required reviewer.
5. For a dependency, use `--target` on acceptance to identify the submitted
   commit or checked artifact the consumer can use. To publish it later,
   use `pilot deliver <epic> --task <producer> --ref <accepted-submission>
   --target <commit-or-file>`. Record feature-level proof with `pilot close
   <epic> --file <proof.json>`. The file maps each feature criterion ID to
   its proof, for example `{"journey":"journey-v2.log"}`. Ask the user about any
   change to approved behavior or scope, then record and communicate their
   decision. The lead owns sequencing and implementation choices.

When the host supports only one agent, use `pilot self` for a ready task
and run the same submit and verdict steps sequentially. A required
independent review still needs a separate reviewer.

## Execute a legacy epic


You are the orchestrator. Execute from Trekoon, not markdown. Done = epic `done`, rest `blocked` with reasons, or real user input required. Do not stop at status while ready work exists.

Default: delegate independent lanes; keep tiny/tightly coupled work in parent. Parent coordinates graph/deps/comms/synthesis/close. If unclear, ask before starting. Atomic claim/append/`task done`: `harness-primitives.md`.

## Shape And Graph

Direct = one ready/tightly coupled task. Orchestrated = ready separable lanes. Read scheduler data before broad repo reads; use `epic waves` first for lane shaping:

```bash
trekoon --toon epic waves <epic-id>
trekoon --toon task ready --epic <epic-id> --limit 50        # targeted follow-up
trekoon --toon dep reverse <task-or-subtask-id>              # targeted follow-up
trekoon --toon epic show <epic-id> --all                     # full tree when needed
trekoon --toon epic update <epic-id> --status in_progress
```

Use wave entries (`blockedBy`, owner, ready flags, warnings) as the primary execution map. Group ready tasks by wave, dir, subsystem/domain, owner, and context. Prefer lane-style owner names such as `api-lane`, `ui-lane`, and `docs-lane`; do not overwrite an existing owner without coordination. Parallel lanes touch different areas and lack deps; sequential lanes have hard deps. Keep lanes ~3-4 tasks; split large lanes. If harness blocks subagents, ask with lane count.

## Delegate Lanes

Spawn one write-capable subagent per independent lane when available. Local task tools display only; Trekoon is durable. Generate each lane's brief with:

```bash
trekoon task brief <task-id> --owner <lane-name>
```

It returns the full task description, epic context, direct blockers with statuses, the exact claim/append/done command sequence, and `.trekoon/standards.md` contents when present (human mode prints a paste-ready prompt). Paste it into the subagent prompt, then add lane-specific scope: target paths (incl UI/rendering), read-first paths, other-lane paths to avoid, and the expected final report (completed tasks, files changed, checks, review/gap, `task done` response, blockers, integration step). Remind subagents: subtasks claim or move through `in_progress` before done; if blocked, append reason + failing output and set `blocked`; assume unrelated files may change and do not revert; Claude Code parallel Trekoon Bash stays read-only except atomic claim; no branches/commits/pushes/PRs unless asked/allowed.

## Work Loop

1. Orient: `trekoon --toon session`, `trekoon --toon session --epic <epic-id>`. Session is orientation and may contain only a preview.
2. If diagnostics show `recoveryRequired`, stop; run `trekoon --toon init`; if behind/conflicted, resolve sync before claim (load `sync.md`).
3. Claim per `harness-primitives.md`, then read the full task brief before implementation:
   ```bash
   trekoon --toon task show <task-id> --all
   ```
4. Append progress/verification/blockers and finish per `harness-primitives.md`.
5. Important subtasks: `subtask claim <id> --owner <name>`, `subtask update <id> --append "Verified ..." --status done`.
6. After each `task done`, inspect `unblocked`, `warning`/`openSubtaskIds`, `nextCandidate`; dispatch newly unblocked safe work, else claim `nextCandidate`, else check `session --epic <epic-id>` `suggestions`. If open subtasks remain, verify completion.

## Recovery Cases

`status_transition_invalid`: compact-show task; append attempted/current status; apply valid SKILL.md transition; retry only until reached or task `blocked` with reason.

`dependency_blocked`: compact-show task; append unmet dependency; run `task ready --epic <epic-id>`; work a ready candidate. Do not retry before dependency completes.

## Verify And Close

Before tasks/epic done, checks pass and evidence is appended. Non-trivial implementation needs separate review agent/skill when available; review diff for correctness/regressions/missing tests/security/reliability/performance/integration risk. Tiny docs/mechanical changes may skip; record gap. Run relevant checks, broaden for shared contracts, exercise realistic CLI/API/parser/integration inputs; record unavailable services.

Close only after all tasks are `done` or rest is `blocked` with reasons:

```bash
trekoon --toon epic waves <epic-id> --summary
trekoon --toon epic update <epic-id> --status done
```

User-facing completion template:

```markdown
Epic: <full-epic-uuid>
Status: done | blocked | needs input

Completed
| Task title | Result |
|---|---|
| <task title> | <short outcome> |

Changed
| Area | Files |
|---|---|
| <area> | <paths> |

Do you want to run code-review?
```bash
trekoon code-review
```

```

Keep the completion summary compact. Prefer tables when they improve scanning.
Include deps only when they changed, remain blocked, or explain why execution
stopped. If user input is required, put the question after `Blockers` and do not
mark the epic done.

## Read/Update Cheat Sheet

Use `--toon`. Common reads: `session`, `session --epic`, `epic waves`, `epic waves --summary`, `task ready --limit 1`, `task ready --epic --limit 50`, `dep list/reverse`, `task/epic show --all`, `subtask show`, `task brief`.

Descriptions are logs. Append progress; rewrite only when plan is wrong. Bulk updates use `--ids <csv>`/`--all` (prefer narrow `--ids`) with no positional ID; `--append`/`--description` are exclusive. Tasks accept `--append`, `--status`, and/or `--owner`; epics/subtasks use their narrower documented bulk fields. Serialize append/status changes after rereading state.
