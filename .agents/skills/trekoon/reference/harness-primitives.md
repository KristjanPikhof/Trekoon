# Roles and handoffs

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

At check-in, read `data.boardInbox` from `pilot resume` or the scoped
`pilot brief`. Use the supplied reply command, question ID, and a stable
request ID when retrying. The lead or assigned worker handles replies.
