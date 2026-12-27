# Execute a lead-reviewed epic

Use `trekoon --toon` before the commands below. Set `TREKOON_ROLE_FILE` to the role for the current participant.

For “execute this”, use the agreed epic. Ask if the ID is unclear. If `epic show` has no `data.pilot`, inspect the saved tree with `--all` or use `epic export <epic-id>`. Report remaining work and ask before creating a reviewed plan. Reference the original ID.

1. **Resume.** Use the reviewed import directly. In a new session without a role, read `epic show <epic-id>`. If you have the lead role file, run `pilot resume <epic-id> --summary` with it. On first execution, issue the role with `pilot lead <epic-id> --name <lead> --role-out <private-path>`, then set `TREKOON_ROLE_FILE` and resume. If Trekoon reports that a lead already exists, use its saved role file. A lost role requires local operator recovery.
2. **Assign and claim.** The lead runs `pilot assign <epic-id> --task <task> --name <worker> --role-out <private-path>` for a ready task. Launch the worker through the host with its own role, epic ID and task ID. The worker owns implementation, tests and fixes. The worker runs `pilot claim <epic-id> --task <task> --summary` once for the criteria, instructions and submission template. Assign independent tasks in parallel when the host supports it. When delegation is unavailable or the user requests solo work, use `pilot self <epic-id> --task <task> --summary`, then claim it with the lead role.
3. **Verify and commit each subtask.** Compare actual output with the expected result, even if the command succeeded. Fix failures and rerun the checks.
   - In a Git checkout, review the diff and commit only that subtask’s changes using the repository’s required workflow. Check that the resulting commits cover all related changes and save their full SHAs before starting the next subtask. If the task has no subtasks, do this once after verifying the task.
   - If a commit fails, report it to the lead and follow the repository’s recovery rules. If the repository prohibits commits, explain the restriction in `commitException`. Outside Git, skip the commit step.
   - Once verified, record the current subtask’s result and any commit IDs with `pilot subtask <epic-id> --task <task> --ref <subtask-id> --text <evidence>`. Use only IDs from `openSubtasks`.

   **Submit the task.** Fill the claim’s `data.template` in `submission.json`. Keep `criteriaRevision`. Include a `summary`, the exact `artifact`, `evidence` keyed by criterion ID and all relevant full SHAs in `commits`. List unresolved `gaps`. For file evidence, save the output and supply its path, for example `{"resume":"./trace.json"}`. Keep submitted files available for review. Run `pilot submit <epic-id> --task <task> --file <submission.json>`.
   If you are also the lead, continue after submission. Run the returned command, inspect the evidence and handle review, acceptance and closure yourself. Honor any independent review requirement.
4. **Review the revision.** If the plan calls for an independent reviewer, issue its role with `pilot reviewer <epic-id> --task <task> --name <reviewer> --role-out <private-path>`. The reviewer inspects the exact revision and runs `pilot review <epic-id> --task <task> --ref <submission-id> --decision approve --text <reason>` or replaces the decision with `--decision request-changes --criterion <id>`. A change request blocks acceptance. For a reviewer finding or missing proof, the lead can return early with `pilot return <epic-id> --task <task> --ref <submission-id> --criterion <criterion-id> --text <reason>`. The assigned worker addresses the finding and submits a new revision. Review the new submission by its own ID.
5. **Check every criterion.** As lead, run `pilot brief <epic-id> --task <task> --summary`. Inspect each submitted diff with `git show <sha>` or review the supplied artifact when there are no commits. Compare the changes and evidence with each expected result. Run a focused check wherever the evidence leaves doubt. Use the brief’s `data.template` for `checks.json`. Keep `submissionId` and replace each null with what you observed or what needs fixing.

   ```json
   {"submissionId":"<submission-id>","checks":{"resume":{"pass":"Two callbacks produced one retry."},"denial":{"fix":"The request ID disappeared on denial. Preserve it and attach a fresh trace."}}}
   ```

   Run `pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json`. Any `fix` returns all findings together. Wake the same worker through the host. The worker resumes, fixes the issues and retests every criterion. In Git, give each verified fix a new commit under the same rules. Include its SHA when resubmitting. Repeat the full check on each new submission ID. Keep other ready work moving.
6. **Deliver.** When every check passes and the required evidence and reviews are in place, `verify` accepts the revision. Add `--target <submitted-commit-or-file>` to share it with dependent tasks, or use `pilot deliver <epic-id> --task <task> --ref <accepted-submission-id> --target <submitted-commit-or-file>` later. Resume and assign newly available work.
7. **Close.** After all tasks pass, run `pilot resume <epic-id> --summary`. Rerun all feature checks together. If any fail, reopen the affected task, send it back to its worker and repeat review before closing. Save fresh output separately from task evidence. Fill `data.template` in `proof.json`. Keep `version`. Use the implementation path, full commit or verified run ID for `revision`. Record what happened in `observed` and link the fresh results under `proof`. For example, test `./app.js` and save output to `./integrated.log`. Run `pilot close <epic-id> --file proof.json`, then resume to verify the revision and proof.

Use `pilot brief <epic-id> --task <task> --summary` to inspect a current assignment. When replacing a worker or reviewer, pass the task’s current `revision` as `--ref`. The lead handles sequencing and implementation choices. Ask the user when a decision changes agreed behavior or scope, then record and communicate it.

## Manual board decisions

A user can mark a reviewed task Accepted on the board while checks are pending. Use `pilot brief` for the actual submission and verdict. Keep the same review, delivery and closure steps even if the board shows full progress. Archiving an epic leaves its workflow open until the lead closes it.

## When something goes wrong

- Read `data.guidance.command` and supply the listed inputs. If unsure or the same error recurs, use `pilot brief <epic-id> --task <task> --view guided`. Compare the current state before changing your approach.
- For two requests instead of one, return `--criterion resume --text "Observed two requests. Expect one. Fix the duplicate and attach a fresh trace."` on the submitted ID. The worker repeats every check and fills the new template. Inspect the new evidence before accepting.
- If a trace is missing, rerun the check and fill the matching evidence key. For remote proof, include a stable URL and an `external` map keyed by that URL with `revision` and `accessProof`. For a manual observation use `note:` unless a specific type is required.
- Resolve a planning question with `pilot resolve <epic-id> --ref <question-index> --text <answer>`. Ask only for an unavailable product decision. Continue ready work. When nothing can proceed, name the exact blocker, who can remove it and what to do next.
