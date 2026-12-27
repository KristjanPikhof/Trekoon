# Code Review Reference

Use this guide for `trekoon code-review`, `trekoon code-review: <scope>` or a request to review code in plain language. These are chat requests. Inspect the repository directly. A standalone review needs no Trekoon role or tracker setup.

For a verdict on a submitted task, follow [execution](execution.md). If the user also requests a code review, inspect the submitted revision before recording the verdict.

## Flow

1. Default to reviewing current branch changes when no scope is provided. Preflight with `git status -sb`, find the merge base against `main`/`origin/main` when available, then inspect `git diff --stat <base>...HEAD` and the relevant diff. Include staged/unstaged changes with the branch review unless the user asks for branch-only. If only local changes exist, review those. If no changes or scope are available, ask what to review.
2. Honor the requested path, branch, revision range, Trekoon ID or subsystem. For a Trekoon ID, use `trekoon --toon session --item <id>` for context only.
3. Inspect related modules, tests, docs, call sites, and ownership boundaries with targeted `rg`/file reads. For large diffs, split by feature area or subsystem.
4. Focus on issues introduced or worsened by the reviewed diff/scope. Mention pre-existing problems only when the change depends on them, exposes them, or makes them worse.
5. Review correctness first, then general engineering principles: concurrency/async safety, architecture/SOLID, API compatibility, security/reliability, performance/memory, error handling, boundary conditions, documentation, and removal candidates.
6. Prefer concrete file/line findings over broad advice. Each finding needs impact, evidence, confidence, and a minimal suggested fix.
7. In multi-agent reviews, merge overlapping findings and show reviewer agreement when available.
8. Report findings before editing. If the user also requested fixes, apply them within scope, run the relevant checks and review the result. Otherwise leave the code and tracker unchanged.

## Severity

| Level | Meaning | Action |
|---|---|---|
| P0 | Critical security, data loss, or correctness blocker | Must block merge |
| P1 | High-impact bug, regression, or serious design/perf risk | Should fix before merge |
| P2 | Maintainability, reliability, or edge-case issue | Fix now or track follow-up |
| P3 | Optional polish, naming, style, or low-risk cleanup | Optional |

## Confidence

| Label | Meaning |
|---|---|
| definite | Directly supported by the diff and surrounding code |
| likely | Strong signal, but some runtime or product context may matter |
| possible | Plausible concern worth checking, not strong enough to block by itself |

## Review Checklist

| Area | Look for |
|---|---|
| Correctness | Broken flows, invalid state, missing migrations, wrong API contracts, stale assumptions |
| Concurrency/async | Races, stale reads then writes, missing awaits, unhandled promises/tasks, cancellation gaps, unsafe shared state, ordering assumptions, partial updates |
| Architecture/SOLID | Mixed responsibilities, tight coupling, wide interfaces, needless abstractions, brittle extension points, design choices that increase defect risk |
| API compatibility | Request/response schema drift, serialization mismatches, changed semantics without migration/versioning, downstream caller breaks |
| Security/reliability | Auth gaps, injection, path traversal, secret/PII leaks, missing transactions, race conditions, unbounded work |
| Performance/memory | N+1 work, hot-path CPU cost, blocking IO, repeated parsing/serialization, unbounded caches/queues/buffers, retention/leak risks |
| Quality/errors | Swallowed errors, async failure gaps, missing timeouts/backoff/idempotency, cleanup gaps, missing observability for new failure modes |
| Boundaries | Null/undefined, empty collections, numeric limits, off-by-one, invalid user input, long strings/unicode |
| Documentation | Relevant README/help/agent docs are updated when they exist, new commands or flags are documented, stale or obsolete docs/examples are removed or corrected, migration notes are present when contracts change |
| Removal | Dead code, duplicated paths, stale flags, unused dependencies; separate safe delete from deferred removal |

Do not claim measured performance, memory, or concurrency regressions without
evidence. Without measurements, use wording such as `likely`, `possible`, or
`unbounded growth risk`.

## Output Format

Use the requested format and length. Otherwise use this structure.

```markdown
Code Review: <scope>
Verdict: APPROVE | REQUEST_CHANGES | COMMENT

| Severity | Count |
|---|---:|
| P0 | <n> |
| P1 | <n> |
| P2 | <n> |
| P3 | <n> |

Reviewed
| Area | Evidence |
|---|---|
| Files | <paths or count> |
| Diff | <branch/range/stat> |
| Checks | <commands run or not run> |

Findings
| Severity | Confidence | Agreement | Location | Issue | Fix |
|---|---|---:|---|---|---|
| P1 | definite | 2/3 reviewers | `path/file.ts:42` | <impact and evidence> | <minimal fix> |

Removal / Follow-Up
| Item | Recommendation |
|---|---|
| <item or None> | <safe delete now / defer with plan / no action> |
```

If no issues are found, say so explicitly and still include what was checked,
what was not verified, and any residual risk. Keep the summary brief. Use a table when it makes the findings easier to scan.
