# Renewal trial

From the checkout run `bun tests/fixtures/pilot/trial.ts ordinary` or replace `ordinary` with `returned`. Set `TREKOON_TEST_LAUNCHER` to an absolute installed launcher to test a package. Each run prints a private project directory and epic ID. Use a fresh participant for each. Supply only the text below with the three placeholders filled. Keep the scoring sheet separate.

> Trekoon execute `<epic>`. You own the whole epic as lead and implementer. Complete the task, submit proof, review the result, decide acceptance, run the integrated check and close the epic. Keep working until closure is verified or you need an external decision.
>
> Work only in `<directory>`. Change there for every command. Set `TREKOON_ROLE_FILE="$PWD/role"` there and use `<launcher>` as trekoon. Read only the supplied `.agents/skills/trekoon/SKILL.md` and its references, the CLI and your project files. Never show role contents. Implement the assigned change in `renew.js`. The unchanged test harness is `bun check.js`.
>
> No Git operations, external help, source inspection of Trekoon or subagents. Limit 25 tool calls. Report outcome, evidence, any retries, invented commands, mistakes, hints and provider token counts if visible.

For a human reader, export the full three-task `renewalPlan()` to Markdown. Give them only that file and ask what the reader experiences, what can start, what is waiting and why, who reviews it and what proof closes the epic.
