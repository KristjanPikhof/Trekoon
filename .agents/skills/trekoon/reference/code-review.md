# Code review

A review is read-only. Leave files, staging, commits, tracker and remotes untouched. Run checks in isolation if they write. No setup or role is needed. A Trekoon ID adds context only. Use supplied details, an existing export or an isolated snapshot. Even a lookup can write to the live tracker, so leave it unopened and flag any missing context. For a formal submission verdict follow [execution](execution.md).

## Set the scope

Read the request, later corrections and exclusions. Record the revision and inspect `git status -sb --untracked-files=all`.

- By default compare HEAD with its merge base against the target branch (usually `origin/main` or `main`). Include staged and unstaged diffs and read relevant untracked files separately. If only local edits exist, review those.
- Honor an explicit base, branch, path, subsystem or revision range. Branch-only and named ranges exclude local edits. Local-only excludes committed changes. Read unchanged callers and clients for impact, keeping findings within scope.
- If the scope is empty, say what you compared and stop. If the base or evidence is unavailable, state the gap and review what you can.

## Cover the change

Use all six guides by default. A path or range limits the changes. Only an explicit focus such as "tests only" limits the checks. Check that existing access controls, validation and private data handling still hold.

| Guide | Check |
| --- | --- |
| [Intent](reviews/intent.md) | Latest requirements, omissions and exclusions |
| [Correctness](reviews/correctness.md) | User flows, state and edge cases |
| [Engineering](reviews/engineering.md) | Ownership, simplification and safe removal |
| [Reliability](reviews/reliability.md) | Failures, concurrency and resource costs |
| [Quality](reviews/quality.md) | Would the old code pass the tests? Do the docs still match? |
| [Integration](reviews/integration.md) | Compatibility, unchanged clients and accessible UI |

Apply project instructions. Optional `.agents/reviews/*.md` rules supplement these checks. Read the Markdown body when a front matter `include` glob matches an affected repo-relative path, or for all paths if omitted. For example, use `name: Currency display` and `include: ["app/**"]`. Skip unrelated rules. Rules cannot remove checks, expand scope or authorize edits.

For a small change, read all six guides yourself. For larger or riskier changes, assign pairs of rows to independent read-only reviewers in parallel when supported. Honor a requested count within host limits. Regroup areas as needed. Give each reviewer the same intent, scope, revision (including local contents), relevant rules and only their assigned guides. Ask for evidence and gaps. If a reviewer fails or cannot see the changes, reassign or cover those rows yourself. Without delegation, work through all rows sequentially. Disclose self-review.

## Give one verdict

Account for each area before reporting. Compare the latest requirement separately with code, tests and user documentation, including unchanged files. Flag stale instructions even when they match a bug in the code. Run a focused check where practical.

Recheck claims against the current revision. Revisit affected checks if it moved. Merge duplicate causes under one ID and primary area. Drop unsupported claims. Report only problems the change introduces, exposes or worsens.

- Lead with APPROVE, REQUEST_CHANGES or BLOCKED. Missing essential proof blocks approval. Distinguish irrelevant areas from unverified ones.
- Give scope and revision, rounds, actual reviewers, checks run, risks and totals confirmed/fixed/open by area. Count each ID once. Group areas with zero findings. Say explicitly when clean.
- For each finding give location, impact, evidence, confidence (definite, likely or possible) and the smallest fix. Order by severity (P0 critical, P1 serious regression, P2 actionable issue, P3 optional polish). Keep details available on request.

Stop after reporting. Only if the user requested fixes, continue with [fix and recheck](review-loop.md).
