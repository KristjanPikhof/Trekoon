# Fix and recheck findings

Use this loop only for authorized fixes. The initial [code review](code-review.md) is round one. Allow three rounds in total unless the user sets another limit. Stop as soon as the result is verified.

1. **Reconcile before editing.** The lead checks each claim against the reviewed revision. Give each distinct cause a stable ID (R1, R2, …). Merge duplicates, retain all affected locations and explain disputed claims with evidence. Report one list with severity, confidence, location, impact, evidence and the smallest correction. Agreement alone proves nothing.
2. **Fix the confirmed issues.** Only the implementer edits. Address in-scope P0–P2 findings together. Leave P3 suggestions alone unless requested. Preserve unrelated work and staging. If a fix changes an agreed requirement, surface that decision before changing behaviour. Reproduce the failure where possible, check the corrected flow and its neighbours, inspect the diff and follow repository commit rules.
3. **Review the new revision.** Give reviewers the original intent, current revision, open IDs, disputed evidence and changes since the last round. Recheck each open ID, changed code and affected callers. Keep IDs when lines move. Give new regressions new IDs. Revisit all affected areas if the design or scope changed.
4. **Verify the combined result.** Confirm the fixes work together on the final revision. Close an ID only with evidence. Report rounds, fixes, remaining issues and checks that could not run. Optional polish alone need not trigger another round.

A verified clean result can finish in any round. At the limit, report unresolved issues, failed checks or unreviewed changes and the next action. Never claim approval just because the budget ran out.

For a [submitted task](execution.md), route corrections back to the worker. A focused recheck still requires a fresh submission, any required independent decision and full criterion verification before acceptance.
