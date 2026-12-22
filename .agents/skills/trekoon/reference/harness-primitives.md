# Roles and handoffs

When handing a whole epic to a lead who also implements it, state the finish line.

> You own the whole epic as lead and implementer. Complete the task, submit proof, review the result, decide acceptance, run the integrated check and close the epic. Keep working until closure is verified or you need an external decision.

Give workers only their assigned task. Launch each worker with only its assigned `TREKOON_ROLE_FILE`. Use a private
directory outside every Git checkout and an unused path for each new grant.
Point the environment variable at the file. The CLI reads the credential.
Use `pilot resume` to identify your assignment. Keep the file contents out
of shell output, transcripts and Git. A successful `pilot claim` already
contains the worker brief. Use `--view guided` on resume for a submission template.

If a write reply is lost, resume first. Check the existing assignment or `submissionId` before issuing another command. Use the same `--request-id` and input to retry submit, review, return or accept. Use a new ID for a correction. Never replace a role just to recover a missing reply.

Record questions, answers and handoffs through the pilot before using the
runtime's message or wake-up facility. A returning participant can use
`pilot resume` or `pilot history`. The host repo determines whether to commit,
push or merge. Include the actual revision in the handoff. A local human
can recover a lost lead role from an interactive terminal.

At check-in, read `data.boardInbox` from `pilot resume` or the scoped
`pilot brief`. Use the supplied reply command, question ID, and a stable
request ID when retrying. The lead or assigned worker handles replies.
