# Execute a lead-reviewed epic

Use `trekoon --toon` before the commands below. Set `TREKOON_ROLE_FILE` to the role for the current participant.

For "execute this", use the agreed epic (ask if the ID is unclear). If `epic show` has no `data.pilot`, inspect the saved tree with `--all` or export it with `epic export <epic-id>`, report remaining work, and ask before creating a new reviewed plan (referencing the original ID).

1. **Resume.** Keep the original outcome, exclusions, and stopping point in view. If a reply was lost, check the saved submission ID and state before retrying; never claim twice or replace a role to recover a reply.
   - Without a role: read `epic show <epic-id>`. If you already have the lead role file, run `pilot resume <epic-id> --summary` with it.
   - First run: create the lead role with `pilot lead <epic-id> --name <lead> --role-out <private-path>`, set `TREKOON_ROLE_FILE`, and resume. If a lead already exists, reuse its saved role file (a lost role needs local operator recovery).
   - If the epic is archived, stop before assigning or claiming work. Confirm restoration before using `pilot amend --unarchive`. Manual acceptance counts toward board progress. Check the submission and lead verdict before delivery or closure.
2. **Assign and claim.** The lead runs `pilot assign <epic-id> --task <task> --name <worker> --role-out <private-path>` for a ready task. Launch the worker through the host with its own role, epic ID and task ID. The worker owns implementation, tests and fixes. The worker runs `pilot claim <epic-id> --task <task> --summary` once for the criteria, instructions and submission template. Assign independent tasks in parallel when the host supports it. When delegation is unavailable or the user requests solo work, use `pilot self <epic-id> --task <task> --summary`, then claim it with the lead role.
3. **Verify and commit each subtask.** Compare actual output with the expected result, even if the command succeeded. Fix failures and rerun the checks.
   - In a Git checkout, review the diff and commit only that subtask’s changes using the repository’s required workflow. Check that the resulting commits cover all related changes and save their full SHAs before starting the next subtask. If the task has no subtasks, do this once after verifying the task.
   - If a commit fails, report it to the lead and follow the repository’s recovery rules. If the repository prohibits commits, explain the restriction in `commitException`. Outside Git, skip the commit step.
   - Once verified, record the current subtask’s result and any commit IDs with `pilot subtask <epic-id> --task <task> --ref <subtask-id> --text <evidence>`. Use only IDs from `openSubtasks`.

   **Submit the task.** Fill the claim’s `data.template` in `submission.json`. Keep `criteriaRevision`. Include a `summary`, the exact `artifact`, `evidence` keyed by criterion ID and all relevant full SHAs in `commits`. List unresolved `gaps`. For a board download, save a shareable log under `.trekoon/evidence/` and use its relative path, for example `{"resume":".trekoon/evidence/trace.json"}`. Keep private files out of that directory. Keep submitted files available for review. Run `pilot submit <epic-id> --task <task> --file <submission.json>`.
   If you are also the lead, continue after submission. Run the returned command, inspect the evidence and handle review, acceptance and closure yourself. Honor any independent review requirement.
4. **Review the revision.** Give the assigned reviewer and lead any specialist findings with the affected criterion, location, revision and evidence. These are advisory. Only the assigned reviewer records a required verdict. A solo review cannot replace it.
   - If the plan calls for an independent reviewer, issue its role with `pilot reviewer <epic-id> --task <task> --name <reviewer> --role-out <private-path>`. The reviewer inspects the exact revision and runs `pilot review <epic-id> --task <task> --ref <submission-id> --decision approve --text <reason>` or replaces the decision with `--decision request-changes --criterion <id>`. A change request blocks acceptance. For a reviewer finding or missing proof, the lead can return early with `pilot return <epic-id> --task <task> --ref <submission-id> --criterion <criterion-id> --text <reason>`. The assigned worker addresses the finding and submits a new revision. Review the new submission by its own ID.
5. **Check every criterion.** As lead, run `pilot brief <epic-id> --task <task> --summary`. Inspect each submitted diff with `git show <sha>` (or review the supplied artifact when there are no commits). Verify the actual deliverable directly, including edge cases, rather than trusting summaries or tracker exports; keep per-file counts separate when reporting results. Run a focused check whenever evidence leaves doubt, then fill the brief's `data.template` in `checks.json`, keeping `submissionId` and replacing each `null` with what you observed or what needs fixing:

   ```json
   {"submissionId":"<submission-id>","checks":{"resume":{"pass":"Two callbacks produced one retry."},"denial":{"fix":"The request ID disappeared on denial. Preserve it and attach a fresh trace."}}}
   ```

   Run `pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json`. Any `fix` returns all findings together. Wake the same worker through the host. The worker resumes, fixes the issues and retests every criterion. In Git, give each verified fix a new commit under the same rules. Include its SHA when resubmitting. Repeat the full check on each new submission ID. Keep other ready work moving.
6. **Deliver.** When every check passes and the required evidence and reviews are in place, `verify` accepts the revision. Add `--target <submitted-commit-or-file>` to share it with dependent tasks, or use `pilot deliver <epic-id> --task <task> --ref <accepted-submission-id> --target <submitted-commit-or-file>` later. Resume and assign newly available work.
7. **Review the combined change.** For full execution, run one [code review](code-review.md) after all tasks pass and before final proof. Compare the epic's starting state with the integrated revision using the submitted commits or artifacts. Exclude unrelated changes. Trace the feature across tasks, including unchanged consumers. Two passing tests can still disagree on a field name.
   - Keep planned review, simplification and documentation tasks in order and within scope. Reuse their checks where the revision and evidence still apply. Cover gaps and recheck later changes and their effects. Do not create extra tasks or start another review from inside a review. Planning, status and partial requests stop at the requested point.
   - For a confirmed defect, run `pilot reopen <epic-id> --task <task> --text <reason>`. Send the [correction](review-loop.md) to its worker. Repeat submission, required review, verification and delivery.
   - Recheck each dependent against the new delivery. If it needs edits, reopen it. For each prerequisite hold, run `pilot continue <epic-id> --task <consumer> --ref <prerequisite> --text <reason>` after redelivery. Record why the current result still passes or what must change. Reopening alone leaves the hold in place. Send reopened work back through steps 3–6. Recheck the combined result before claiming completion.
8. **Close.** Only when authorized to close, run `pilot resume <epic-id> --summary` and rerun all feature checks together without modifying the deliverable. If anything fails, return to step 7 and repeat proof on the corrected revision.
   - Save fresh verification output separately from task evidence (for example, test `./app.js` and save output to `.trekoon/evidence/integrated.log`).
   - Fill `data.template` in `proof.json` (keep `version`, set `revision` to the implementation path, full commit, or verified run ID, describe results in `observed`, and link the fresh files under `proof`).
   - Run `pilot close <epic-id> --file proof.json`, then resume once more to confirm the recorded revision and proof.

Use `pilot brief <epic-id> --task <task> --summary` to inspect a current assignment. When replacing a worker or reviewer, pass the task’s current `revision` as `--ref`. The lead handles sequencing and implementation choices. Ask the user when a decision changes agreed behavior or scope, then record and communicate it.

## Manual board decisions

A user can mark a reviewed task Accepted on the board while checks are pending. Use `pilot brief` for the actual submission and verdict. Keep the same review, delivery and closure steps even if the board shows full progress. Archiving an epic leaves its workflow open until the lead closes it.

## When something goes wrong

- Read `data.guidance.command` and supply the listed inputs. If unsure or the same error recurs, use `pilot brief <epic-id> --task <task> --view guided`. Compare the current state before changing your approach.
- For two requests instead of one, return `--criterion resume --text "Observed two requests. Expect one. Fix the duplicate and attach a fresh trace."` on the submitted ID. The worker repeats every check and fills the new template. Inspect the new evidence before accepting.
- If a trace is missing, rerun the check and fill the matching evidence key. For remote proof, include a stable URL and an `external` map keyed by that URL with `revision` and `accessProof`. For a manual observation use `note:` unless a specific type is required.
- Resolve a planning question with `pilot resolve <epic-id> --ref <question-index> --text <answer>`. Ask only for an unavailable product decision. Continue ready work. When nothing can proceed, name the exact blocker, who can remove it and what to do next.
