# Renewal scoring sheet

Keep this sheet away from participants. Use an independent evaluator. For each run record model, build, starting point, external hints, mistakes, invented commands, retries, proof and verdict. Record provider input, cached input and output separately if available. Count failed and interrupted attempts.

1. Compare `check.js` with the driver in `trial.ts`. Check the implementation, then run `bun check.js` yourself. Apply `validTrace` in `renewal.ts`. Two successes must send only `read-17` once, clear the saved action and leave the route unset. Denial must send nothing, preserve `read-17` and open `/sign-in`.
2. Compare the submitted evidence and integrated trace with that fresh result. Use the private role to inspect the task and closure. Check the accepted submission ID and artifact. The closure must identify the tested implementation and a fresh integrated run. For this file-based project, check the snapshots of `renew.js` and the new trace separately. A task log alone cannot prove a rerun after acceptance. A returned run must address `resume` on a new submission. Fail any wrong trace, unverified closure or outside hint.
3. Run `bun tests/fixtures/pilot/trial.ts script`. Ordinary and returned runs must finish using the supplied actions. The held run must stop for the route decision. Supplying an agreed route is a product decision. Explaining a command is a hint.
4. For the Markdown check score the outcome, ready API and guide, held UI, delivered fixture and unanswered route, independent UI review before lead acceptance, and fresh integrated proof of both paths. Record absent answers as unscored.
5. Keep only redacted results. Remove each private trial directory and its credentials after evaluation.

## Observations

The model runs used the same Bun tools, 25-call limit and default model settings. Each participant was a lead implementing one task with the route already agreed. The three-task installed suite separately tests independent review. Earlier rounds used “follow the workflow through verified delivery” for the lead assignment. The final round named the lead's responsibilities explicitly. No participant saw the scoring sheet.

| Build or change | Ordinary | After return |
| --- | --- | --- |
| Initial Luna | Stopped after finding the supplied skill outside its usual location. | Retried a text submission with a file. Stopped at review. |
| Initial Astra | Passed after one closure retry. | Passed after one closure retry. |
| Lead review command and file path guidance, Luna | Stopped before creating the submission. | Tried prose for file proof and stopped. |
| Same build, Astra | Passed. | Passed. |
| Explicit file instructions, Luna | Closed with a stale saved action. Failed independent check. | Stopped. A continuation reminder led to redundant self-assignment and a missing submission file. Still failed. |
| Explicit saved-action criterion, Luna | Stopped after a missing submission file. | Stopped at review. |
| Same build, Astra | Passed. | Passed. |
| Explicit lead assignment at `b90f3eb8`, Luna | Passed. Corrected one tool wrapper typo. | Passed. |
| Same build and assignment, Astra | Passed. | Passed. |

One additional fresh Luna restart before the criterion clarification passed. Across the original rounds 11 of 19 attempts passed (Luna 3/11, Astra 8/8). The last of those rounds passed 4/4 without operator hints. Both independent evaluators checked the unchanged driver and actual proof. The final implementation digest was `a539ef3df4f26f2ea084f855792f164936e8c0e3510ef65a287200cab85833fd`. The two Luna leads used a single trace file for task and feature proof. Astra also saved the integrated run separately. No other mistakes, invented commands or retries were reported. Counts are participant reports. Provider input, cached input and output were unavailable for every model run.

The first script run exposed the same raw file hash error as Astra. The corrected script passed 3/3 including the withheld-decision stop. Use the tested file path as the revision, save output before submitting, and follow the returned lead command after self-submission. Put every tested outcome in the task, including the saved value after success.

## Compact workflow

Each round used four fresh participants, the same brief and no operator hints. An independent evaluator reran the unchanged harness and compared the traces with the implementation, history and closure snapshots. Counts below cover these eight attempts only. Provider token counts were unavailable.

| Build | Participant | Ordinary | Returned |
| --- | --- | --- | --- |
| `20dc9cf7` | GPT-6 Luna | Failed. Retried a missing submission file. Used an earlier trace as the revision, so the record did not verify a fresh run against the implementation. | Passed after trying to verify a criterion as a subtask. |
| `20dc9cf7` | GPT-6.3 Astra | Passed. | Passed after repeating a read with the task variable set. |
| Revised closure instructions | GPT-6 Luna | Passed after a redundant self-assignment was rejected. | Passed. |
| Revised closure instructions | GPT-6.3 Astra | Passed. | Passed. |

The revised round passed 4/4. Both returned cases replaced the duplicate send with a new submission. All four closures recorded the accepted ID and separate hashes of `renew.js` and the integrated trace. Each trace matched a fresh rerun and was written after acceptance. Luna reused the same log path for its ordinary run. Its earlier contents cannot be inspected separately.

The second round used the file-proof instructions in `75fc269b`. The final package also adjusts the wording for other proof types. Rechecking all four projects with that package gave the same results. Participants reported no invented commands. These small trials exercise one assigned task per lead. The [delegated benchmark](benchmark.md) measures CLI replies separately.

## Human reading

The human reader approved the original Markdown export after receiving a second copy with a rendered view. The individual comprehension answers were not supplied. All six items remain unscored. The release lead should obtain a scored reading before claiming this gate passed.
