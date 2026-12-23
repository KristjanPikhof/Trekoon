# Roles and handoffs

Trekoon records assignments and decisions. Use the host to launch and wake agents. Give the worker a clear stopping point.

> Claim your task. In Git, commit each verified subtask under the repository’s rules before starting the next. Submit evidence for every criterion and include all relevant full commit IDs. Report the submission ID and wait for the lead. On return, resume with the same role, fix the findings, retest and submit the new revision.

Give workers only their assigned task. Launch each worker with only its assigned `TREKOON_ROLE_FILE`. Use a private
directory outside every Git checkout and an unused path for each new grant.
Point the environment variable at the file. The CLI reads the credential.
Use `pilot resume <epic-id> --summary` to recover an assignment. Keep the file contents out
of shell output, transcripts and Git. Use the brief and submission template from the claim.

If a write reply is lost, resume first. Check the existing assignment or `submissionId` before issuing another command. Use the same `--request-id` and input to retry submit, review, verify, return or accept. Use a new ID for a correction. Never replace a role just to recover a missing reply.

Record questions, answers and handoffs through the pilot before using the
runtime's message or wake-up facility. A returning participant can use
`pilot resume` or `pilot history`. Include the actual revision in the handoff.
The lead coordinates integration. Follow the repository’s rules for pushing and merging. A local human
can recover a lost lead role from an interactive terminal.

At check-in, read `data.boardInbox` from `pilot resume` or the scoped
`pilot brief`. Use the supplied reply command, question ID, and a stable
request ID when retrying. The lead or assigned worker handles replies.
