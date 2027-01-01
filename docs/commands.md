# Command reference

Flags, defaults, and behavior for every Trekoon command. If you're looking for
the quickest way to get started, read [Quickstart](quickstart.md) first.

## Command surface

- `trekoon init`
- `trekoon board open [--reveal-token]`
- `trekoon help [command]`
- `trekoon quickstart`
- `trekoon idea <create|list|show|edit|comment|archive>` (see [Ideas](#ideas))
- `trekoon epic <create|list|show|search|waves|export|reply>`
- `trekoon --toon pilot <action> <epic-id>` (see [Pilot](#pilot) for roles and actions)
- `trekoon session [--epic <epic-id> [--owner <name>] | --item <id>]`
- `trekoon task <list|show|brief|ready|search>`
- `trekoon subtask <list|show|search>`
- `trekoon dep <list|reverse> <id>`
- `trekoon events prune [--dry-run] [--archive] [--retention-days <n>]`
- `trekoon migrate status`
- `trekoon migrate backup [--retain <n>]`
- `trekoon migrate rollback [--to-version <n>]`
- `trekoon sync status [--from <branch>]`
- `trekoon sync pull --from <branch>`
- `trekoon sync resolve <conflict-id> --use ours|theirs [--dry-run]`
- `trekoon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>] [--dry-run]`
- `trekoon sync conflicts list [--mode pending|all]`
- `trekoon sync conflicts show <conflict-id>`
- `trekoon skills status`
- `trekoon skills install -g|--global [--editor <agent> ... | --all]`
- `trekoon skills install [--link --editor <agent> ... [--to <path>] [--allow-outside-repo]]`
- `trekoon skills update [--local]` (alias `trekoon update [--local]`)
- `trekoon wipe --yes`

## Global options

- `--json` — structured JSON output; also the default for non-TTY stdout when no explicit machine mode is passed
- `--toon` — TOON-encoded output (explicit opt-in, preferred for agent loops)
- `--verbose` — include envelope metadata (`contractVersion`, `requestId`) in machine output; omitted by default
- `--help` — root and command help
- `--version` — CLI version

Global options work before or after the command:

```bash
trekoon --toon quickstart
trekoon quickstart --toon
```

Use `trekoon help <command>` or `trekoon <command> --help` for the same guide. Help and version also accept `-h` and `-v`. `skills install` accepts `-g` for `--global`. Pass values as separate arguments, for example `--from-file plan.json`.

## Destructive commands

Preview event pruning with `trekoon events prune --dry-run`. The default retention period is 90 days. Add `--retention-days <n>` to change it or `--archive` to keep a copy of the pruned rows in the database. Trekoon keeps events at or after the oldest sync cursor, even when they exceed the retention period. Check the counts before removing `--dry-run`.

Pass `--dry-run` as a bare flag on prune and [conflict resolution](#sync-resolve). `--archive` also takes no value. A value such as `--dry-run true` is an error. For prune, sync pull or resolve, backup and rollback, supply each option once and omit extra arguments.

`trekoon wipe --yes` requires exactly one bare `--yes`. It deletes the shared `.trekoon` directory for every linked worktree. There is no dry run. Run `trekoon wipe` without confirmation to see the target and stop. A backup inside that directory will be deleted too.

## Skills

`trekoon skills status` reads the global and project skill paths without installing anything. It shows detected agents, who manages each copy, link health and [CLI compatibility](skill-discovery.md#cli-and-skill-versions). You can run it before `trekoon init`.

### Install

`trekoon skills install -g` links `~/.agents/skills/trekoon` to the skill bundled with the CLI. It detects agents and creates extra links only where needed. Use `--editor` once per agent to override detection, or `--all` for all six. Choose from `claude`, `antigravity`, `codex`, `opencode`, `pi` and `cursor`. Agents that read the [shared directory](skill-discovery.md#agent-defaults) can find the skill even if you leave them out.

```sh
trekoon skills install -g --editor claude --editor antigravity
```

`trekoon skills install` copies the whole skill into `.agents/skills/trekoon` in the project. Add `--link` and one or more `--editor` options for project links. With a single editor, `--to` sets the directory for its `trekoon` link. An editor link outside the repository requires `--allow-outside-repo`. Repeat the install command to repair a custom link.

```sh
trekoon skills install --link --editor claude --to .claude/skills
```

### Update

Run `trekoon skills status` first. If the CLI is older, upgrade it and check again. For an older skill, use its installer.

- With the global CLI, `trekoon skills update` checks both scopes. It refreshes Trekoon-managed copies and repairs known links. To add an agent or repair only the global install, use `trekoon skills install -g --editor <agent>`.
- Use `trekoon skills update --local` for just the project. The [project CLI](ai-agents.md#install-the-skill) already limits updates to this repository.
- For skills.sh, run `npx skills update -g trekoon` globally or `npx skills update -p trekoon` in the project.

Trekoon checks the full directory, including `reference/`. If it reports a conflict, review the named path and keep any edits before retrying. It won't overwrite a user-managed copy, local edits or another installer's files.

## Ideas

Save ideas in **Ideas** on the board, in chat with `/trekoon create idea <title>`, or in a terminal with `trekoon idea create`. A title is enough. Ideas belong to the repository. They do not affect task readiness, assignments, progress or epic counts.

| Terminal command | Result |
| --- | --- |
| `trekoon idea create "Remember board filters"` | Returns an open idea. Use `--title` in place of the positional title and `--description <text>` for optional notes. |
| `trekoon idea list` | Open ideas, newest first. Use `--status open`, `--status planned` or `--status archived` for a specific list. |
| `trekoon idea show <idea-id>` | Title, notes, all comments in order, current revision and any links to an epic and tasks. |
| `trekoon idea comment <idea-id> --text "Save filters per repository."` | Appends a comment to the discussion, just like commenting on the board. |
| `trekoon idea edit <idea-id> --title "Restore board filters" --revision <n>` | Changes the title, `--description <text>` or both. |
| `trekoon idea edit <idea-id> --clear-description --revision <n>` | Removes the description and keeps the discussion. You can also change the title. Omit `--description` when clearing. |
| `trekoon idea archive <idea-id> --revision <n>` | Sets aside an open idea and keeps its discussion. |

With `--json` or `--toon`, read `data.idea.id` after create and `data.comment.id` after a comment. Changes and comments advance the discussion revision. Use the latest `data.idea.revision` from `show` for the optional `--revision` check on edit or archive. For a create or comment that a script may repeat, pass the same `--request-id <key>` on each attempt. Reuse it only for identical input. See [idea responses](machine-contracts.md#ideas).

Planned and archived ideas are read-only. [Archiving an epic](#archive-an-epic) can return selected unfinished ideas to Open. Use `idea show` for current links and `epic show` for the original plan sources. With `TREKOON_ROLE_FILE` set, only `idea list` and `idea show` are allowed for ideas. Scoped roles cannot run `epic create`, even with `--dry-run`.

### Ideas on the board

Choose **Add idea** to save a title to **Open**. Search matches the title, ID or description preview. Open a row to read the full discussion. **Previous idea** and **Next idea** follow the filtered list. The URL keeps the current idea, status and search. Checkboxes clear when you leave Ideas or reload.

**Comments** keeps a draft for this repository and idea in the tab's session storage when available. **Edit details** keeps its draft while the board is open. New comments don't interrupt an edit. If someone changes the title or description, compare your draft with the latest details. Choose **Use latest revision** to keep your changes, then **Save changes**. If the idea closes, you can still copy your draft. The board keeps fields with hidden text read-only. Use the CLI to replace or clear an entire field only when you intend to discard its previous contents.

### Plan selected ideas

Choose **Copy epic prompt** inside an open idea for that idea alone. For a group, check rows and use **Copy epic prompt** below the list. The count includes ideas hidden by a filter. If a selected idea is archived or planned, the board removes it from the selection and tells you. **Clear** drops the selection.

Paste the prompt into agent chat in the same repository. It includes IDs, titles and planning instructions. The agent reads the latest discussions, including comments posted after you copied it. Selection, copying and preview leave the ideas open.

For a terminal import, run `trekoon --toon idea show <idea-id>` for each selection and resolve conflicting decisions. Add `ideas` beside `pilot` in the [plan file](#epic-create). For a single idea, merge this field into the `ui` example, replacing `A` and `1` with its ID and revision:

```json
{"ideas":{"selectedIds":["A"],"sources":[{"ideaId":"A","revision":1,"taskKeys":["ui"]}]}}
```

Include each selected ID once with a matching source and at least one distinct bare task key from this plan. [Multiple ideas](../.agents/skills/trekoon/reference/plan-ideas.md) can share a task, and one idea can cover several tasks.

Pass the exact requested IDs via `--expect-ideas` on both [preview and import](#epic-create) (for example, `--expect-ideas A` or `--expect-ideas A,B`). Trekoon verifies the ID set; check that each decision matches task criteria yourself.

Check `data.ideas` and `data.readiness.status` (`ready`) in the strict preview, and stop there if you only want a preview. Otherwise import the unchanged file. If `precondition_failed` occurs, reread the threads, confirm the updated scope, and preview again. Any missing, archived, or already-planned idea fails the whole import cleanly. On success, selected ideas move to Planned with their discussions intact; compare fingerprints and verify `data.ideas.sources[].taskIds` in the reply or `epic show`. Execution is a separate step.

## Pilot

### Upgrading from 9.1.0

Stop writers across all worktrees. Run `trekoon migrate backup` with the old CLI and keep the backup path. Install **10.8.2** for every writer and check `trekoon --version`. Run `trekoon skills status` and [update the skill](#update) with its original installer.

Opening the tracker applies any missing migrations. Migration 16 blocks 9.1.0 pilot writers. Migration 17 adds ideas, comments and task links. Migration 18 prevents older writers from deleting or changing the original idea sources during an amendment. It also applies to databases already at 17.

Migration 19 lets archived ideas keep their epic and task links. Migration 20 stores explicit archive choices separately from epic status. Migration 21 lets leads append idea sources while protecting the existing IDs, order, revisions and task keys. Upgrading leaves existing records in place. If an older completed epic still has planned ideas, use [Review ideas](#archive-an-epic) on the board. See [rollback limits](#migrate-rollback).

If you used either release candidate, switch acceptance scripts to `pilot verify` with `--file checks.json`. In open epics, reopen tasks accepted without checks and verify fresh submissions before closing.

Use `pilot resume <epic-id> --summary` with the saved role. If a reply was lost, check the assignment and submission ID before retrying. A pending text-only review still needs an explicit verdict on that submission. Historical closures keep their original proof. Reopened work must satisfy current checks. Older epics remain readable.

To recover, stop all writers and preserve the current tracker, including any SQLite sidecars. Restore the pre-upgrade backup as `.trekoon/trekoon.db` in a clean directory, with no stale WAL or SHM files. Verify it with the matching old CLI and skill before returning it to service. Keep the private roles and proof files separately. Restoring a backup loses later tracker changes. Switching Git branches leaves the tracker in place.

### Roles and actions

Use `trekoon --toon pilot <action> <epic-id>` after importing a plan with a
top-level `pilot` object. Supply a private role with `TREKOON_ROLE_FILE`.
The role file belongs outside Git and is created at a new path. Each
worker receives only the path for its own assignment. Task references
accept the saved task ID or its plan key.

The [planning example](../.agents/skills/trekoon/reference/planning.md) creates a task with key `ui`. In the commands below, set `epic` to the ID returned by the import. Issue the lead role once. Keep the directory for future check-ins.

```sh
roles=$(mktemp -d)
trekoon --toon pilot lead "$epic" --name lead --role-out "$roles/lead"
TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot resume "$epic"
TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot assign "$epic" --task ui --name reader-ui --role-out "$roles/worker"
```

Claim with the worker role. After verifying the change, fill the claim’s `data.template` in `submission.json` and submit it.

```sh
TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot claim "$epic" --task ui --summary
TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot submit "$epic" --task ui --file submission.json
```

For the example plan, a worker in a Git project could submit the following file. Use the criteria revision from the claim and the real implementation commit. For [downloadable evidence](#board-commands), create `.trekoon/evidence` and save the checked log there.

```json
{
  "criteriaRevision": 1,
  "summary": "Renewing the session retried the saved request once.",
  "artifact": "./renewal-trace.json",
  "evidence": {"resume": ".trekoon/evidence/request-count.log"},
  "commits": ["<full implementation commit SHA>"],
  "gaps": []
}
```

Set `submission` to the returned submission ID (`data.submission` in machine output). The lead runs `TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot brief "$epic" --task ui --summary` and inspects the revision and its evidence. Save the brief’s template as `checks.json`. Keep the actual submission ID. Give each criterion either a `pass` observation or a `fix` with the failure and correction.

```json
{"submissionId":"<submission-id>","checks":{"resume":{"pass":"Two callbacks produced one retry."}}}
```

```sh
TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot verify "$epic" --task ui --ref "$submission" --file checks.json
```

A result like `{"fix":"Saw two retries. Send one and attach a fresh trace."}` returns the task with all corrections. Wake its worker. After resubmission, repeat every check on the new ID. When all results pass, Trekoon checks the evidence, review and other requirements before accepting.

Before closing, run `trekoon --toon pilot resume "$epic" --summary` with the lead role. Fill its template with the current version, tested revision, results and proof for each feature criterion. For example, `{"version":8,"revision":"run-v2","observed":"One request after renewal.","proof":{"journey":".trekoon/evidence/renewal-journey.log"}}`. Replace 8 with the supplied version. After verifying the whole feature, use the same lead role to run `trekoon --toon pilot close "$epic" --file proof.json` and confirm closure with `trekoon --toon pilot resume "$epic" --summary`. Include a file, verified external reference or full commit ID. When another task needs the accepted result, include a delivery target at acceptance or use `pilot deliver` before assigning the dependent work.

For `submit`, the JSON object contains `criteriaRevision`, `summary`,
`artifact`, `evidence` keyed by criterion ID, `commits` and `gaps`. Use
full Git commit IDs, or a stable revision or snapshot in a non-Git project.
If the host forbids commits, explain the restriction in `commitException`.
A submission can name a gap so the lead can return the exact criterion.

| Action | Arguments and result |
| --- | --- |
| `lead`, `transfer`, `recover` | `--name <lead> --role-out <new-file>`. Transfer uses the current lead role. A local operator recovers a lost role by entering the epic ID in an interactive terminal. |
| `assign`, `reviewer` | `--task <id> --name <person> --role-out <new-file>`. To replace a worker or reviewer, pass the task revision from `pilot brief` with `--ref <revision>`. The old role loses access when the replacement succeeds. |
| `self`, `claim` | `--task <id>`. The lead can assign itself. Add `--summary` to `self` for a short confirmation. The assignee runs `claim --summary` for a concise brief and submission template. |
| `resume`, `brief`, `history` | Use `--summary` on resume or brief for a short reply, or `--view guided` for extra steps. Use `--task <id>` to inspect one assignment, its expected result or earlier submissions and verdicts. |
| `submit` | `--task <id> --file <submission.json>`. Use the submission ID for subsequent review. |
| `review` | Use `--task <id> --ref <submission-id> --text <reason>` with `--decision approve` or `--decision request-changes --criterion <id>`. |
| `return` | Lead records `--task <id> --ref <submission-id> --criterion <criterion-id> --text <correction>`. |
| `verify`, `accept` | Lead uses `--task <id> --ref <submission-id> --file checks.json`. Only `verify` can return corrections. Both require all checks to pass for acceptance. |
| `deliver` | Supply `--target <accessible-revision-or-location>` at acceptance or publish it later with `deliver --task <id> --ref <submission-id> --target <location>`. |
| `resolve` | `--ref <zero-based-plan-question-index> --text <answer>`. The lead records the decision. |
| `criteria` | `--task <id> --file <criteria.json> --text <reason>`. The file contains an array of `{id,outcome,proof}` entries. |
| `subtask` | `--task <id> --ref <subtask-id> --text <verification>`. |
| `reopen`, `continue` | `--task <id> --text <reason>`. Continue a board pause without `--ref`. For a reopened prerequisite, pass `--ref <producer-id>` and record why its consumer can proceed. |
| `send` | `--target lead\|<task-id> --request-id <stable-id> --text <message>`. Select `--criterion question` or `--criterion handoff`. Reuse the same request ID for a retry. |
| `answer`, `ack` | Use the addressed message ID as `--ref`. Give the answer with `--text`. Acknowledging a question leaves it open. |
| `close` | `--file <proof.json>`. Supply the current version, integrated revision, observed results and proof map. |

Use `proofKind` on a criterion to require `file`, `git`, `external` or `note`. Without it, Trekoon reads older references as follows.

- Paths, file URLs and bare filenames like `trace.log` must point to a readable regular file. Relative paths start in the command's working directory. Trekoon compares the submitted bytes again at acceptance and delivery. Restore the original or resubmit.
- Use a full commit ID, optionally prefixed with `git:`. Trekoon checks the commit in this checkout.
- For an HTTP(S) URL, omit credentials, query and fragment. Add `"external":{"https://example.org/run":{"revision":"v2","accessProof":"The consumer opened both traces."}}` alongside `evidence`. Trekoon never fetches the URL.
- Other text is an observation. Write `note: Received one request.` to make that explicit. The lead must inspect the result and judge the observation or access claim. A note cannot replace required file proof.

A delivery target can be a readable file or a full commit from the submission. Trekoon checks the file digest or commit again when a consumer starts. For an external artifact, provide a stable HTTP(S) URL and a JSON file with `revision` matching the submitted artifact and `accessProof` explaining how the consumer’s access was verified.

Operators can set `TREKOON_PILOT_ENROLL=off` to disable new lead-reviewed imports while keeping existing epics available.

### Amend a saved pilot

Only the lead can amend a reviewed epic. Check `epic show <epic-id> --view compact` for `data.epic.status` and `data.archived` first, and get approval before reopening or restoring an epic: amending a done epic reopens it, and amending an archived epic requires `--unarchive` to restore it to the active list.

Read `epic show <epic-id>` for the current version and criteria (including `pilot criteria` changes) and `--all` for descriptions, then prepare a **full replacement** in the [creation format](#epic-create):

- **Keep** retained task keys (including every key linked to earlier idea sources), criteria, constraints, decisions, questions, and dependencies. Omitting a task deletes it, and changed work or dependents need fresh review.
- **Omit** generated IDs, task revisions, and subtasks (retained tasks keep their existing subtasks and verification).
- **Add work safely:** pass `--preserve-tasks` to reject edits or removals on existing tasks, constraints, decisions, questions, and dependencies, and put new requirements on the added tasks. For approved edits to existing tasks, omit `--preserve-tasks` and explain the change and approval in `--text`.
- **Add open ideas:** include only [the new selection](#plan-selected-ideas) in `ideas` and pass those exact IDs in `--expect-ideas`. Any hold, stale revision, or invalid mapping fails the whole amendment. Omit both `ideas` and `--expect-ideas` when not adding sources; previous sources always stay intact.

```sh
trekoon --toon pilot amend <epic-id> --file revised.json --ref <epic-version> --text "User requested CSV export for later" --preserve-tasks --expect-ideas A
```

Amendments write immediately. If the version changed or a reply went missing, inspect `epic show` and `idea show` before retrying. Run `pilot history <epic-id>` (without `--task`) as lead to read prior plans, reasons, answers, and closure proof.

## Board commands

`trekoon board open` starts a server on `127.0.0.1` and opens the browser.
It reuses the previous port when available. Run it in the repository you want to inspect. The CLI
serves its own HTML, JavaScript, CSS and fonts, so the board works offline.

The heading shows the workspace folder before the current view or epic. Choose the folder to return to **All epics**. Browser tabs use `Trekoon · <folder> · <view or epic>`. The header and tab icon use the Trekoon logo.

On a fresh visit, **Board** opens the most recently created active epic.
If there are no active epics, **All epics** shows plans and recent completions.
Choose an epic in the sidebar or expand **Archived** and select **Search archive**.

An epic, task, subtask or submission link takes precedence over the default.
If the server has stopped or the page returns `401`, run `trekoon board open`
again in the same repository. To return to the item, copy just the part
starting with `#` from the old address to the end of the new board address,
replacing its existing fragment. If you see **Link unavailable**, choose
the epic in **All epics** and search for the task.

### Adjust the Epics sidebar

Click the sidebar button beside **Trekoon** to show or hide the list.
Hold it for half a second to switch sides, or drag the repository name
across the board. With the button focused, press Shift+Enter to switch sides.

On a wide screen, drag the divider to resize the sidebar. It snaps to the
default width and shows the width in pixels. Double-click to reset it.
With the divider focused, use the left and right arrow keys to resize,
hold Shift for one-pixel steps, or press Enter to reset. Escape cancels a drag.

Your browser remembers the side and width for this repository. On narrow
screens, the sidebar opens as a drawer on your chosen side. Your saved
width applies again when the window is wide enough.

### Board access

- Every `board open` session gets a unique token
- On launch, the server exchanges `?token={token}` for an HttpOnly
  `trekoon_board_session_<port>` cookie and redirects to the URL without the token.
  Each board uses its own port so you can reload several projects in one browser.
- Board API requests must authenticate with the session cookie,
  `Authorization: Bearer {token}`, or `x-trekoon-token` header
- API routes reject token query parameters
- `/api/snapshot/stream` is authenticated by the session cookie
- Invalid tokens return `401`
- Static responses use `cache-control: no-store`

### Follow and review work

**Board** and **List** share a task search. The **Previous task** and
**Next task** arrows follow the visible order. The counter skips hidden
tasks and collapsed groups too. A direct task or revision link can still
open a hidden task. It shows **Outside current results** with both arrows disabled.

On a phone, **Needs attention** counts reopened, returned and paused tasks
that match your board filters. Tap it to expand their groups and focus the
first match. If hiding finished tasks leaves **Board** or **List** empty,
choose **Show Accepted tasks** (**Show Done tasks** for ordinary work).
The [board walkthrough](quickstart.md#follow-along-on-the-board) explains
**Changed**, moved tasks and **Restore filters**.

**Search activity** matches text in the epic's messages and decisions.
Try `reopened`, `Earlier revision`, an individual finding or a count like
`4/7`. Matching routine updates appear individually. If a new match appears
outside your view, choose **New updates** to jump to it.

Open a task or revision, then use Back to return to the same search and
position. The conversation inside the task stays unfiltered. A paused task
can still have open planning questions alongside the pause instruction.

For a heading in a task brief, start a line with a short label like
`Acceptance:` or `Verify:`. Labels must start with a capital letter and
contain no slashes.
The board shows `output:` and `Docs/API:` as plain text.
Under **Depends on**, select an accepted task to open the revision that
met the dependency. Select a subtask to read its description and verification.

**Post comment** adds a note. **Ask a question** shows who can reply at
their next check-in. To pause work, write an **Instruction for the lead**
and choose **Pause task and send**. Agents use the [CLI](#pilot) for
assignments, submissions, reviews and closure.

Under **Requirements & evidence**, compare the independent review with the
lead's decision. For returned work, read **Reason for return** beside the
affected check. **Accepted → Reopened** preserves the original checks and
shows why the lead reopened the task. **Fixed in submission** links a return
or reopening to the first accepted correction under the same requirements.
If the history has gaps, the board leaves uncertain links out. The current
instruction stays visible even if the lead reopened the task twice.
After closure, **Overview** shows the lead's conclusion and integrated checks.

Use **Download** for available evidence. The board only serves files recorded
with a submission or closure under `.trekoon/evidence/` in this worktree.
Use a relative path, for example `.trekoon/evidence/print/check.txt`.
Choose a regular file of at most 16 MiB. Avoid hidden names, symbolic links
and extra hard links. The board verifies the recorded checksum and withholds
files that trigger its privacy checks. **File missing or changed** means the
board couldn't verify the recorded copy. If a file or private link is unavailable,
use **Copy reference** and ask the named author or lead for a shareable copy.
Copying the reference sends no message.

### Change a task status

Select the status badge on a card, a list row or the open task. In the task's comment box, type `/status` to see the same menu. For example, `/status acceptance` narrows a reviewed task's choices to **Accepted**. Select a result or use the arrow keys and Enter. Escape dismisses the menu. The command works even when comments are closed.

A manual change can skip intermediate steps and leave prerequisites or subtasks unfinished. **Activity** records the previous and new status under **board user**. For ordinary work, **Done** counts as finished. Choose **Reopen · In progress** to resume it.

For reviewed work, manual **Accepted** counts toward progress and idea completion. It leaves the submission, findings and checks intact. **Overview** lists **Manual status changes** alongside the workflow state. If all tasks count as accepted and any acceptance is manual, the active epic shows **Checks pending**. The lead must still verify the submission before delivery or closure. Manual **Accepted**, **Blocked** and **In review** prevent new worker assignments and claims. To resume that work, change the status on the board. The next workflow transition for that task replaces the override.

Choose **Reopened** to resume a reviewed task. If the lead had accepted it, moving it out of Accepted also reopens a closed epic, clears its current closure proof and flags dependent work for rechecking. Earlier decisions remain in the history.

### Archive an epic

In **All epics**, choose **Archive** beside an active or planned epic. The board archives it immediately if nothing is unfinished. Otherwise, it lists the ideas that will be archived, unfinished ideas and their outstanding tasks, and unfinished tasks without an idea. Archiving leaves every task on its original epic and keeps its status, owner and history. It never closes a review. Archived work drops out of `session` suggestions and `task ready`. You can still inspect it by ID. To assign or claim work again, [restore the epic](#amend-a-saved-pilot) first.

Trekoon checks each planned idea separately when you archive an epic, mark it done or close it through the pilot workflow. If all tasks linked to an idea are Done or Accepted, the idea moves to **Archived** with its discussion and links. For example, if one idea needs only the finished Save task and another needs both Save and an unfinished Reset task, only the first idea qualifies.

- Leave unfinished ideas unchecked to keep them linked in **Planned**.
- Check individual ideas or **Select all unfinished ideas** to remove their current links and return them to **Open**. Their comments stay with them. Use the latest revision to plan them again.
- Choose **Archive epic** to confirm or **Cancel** to leave everything unchanged. If the preview changes before you save, review the new list and select again.

Open **Archive** to find the epic. **Archived · Unfinished** means some tasks are still open. If planned ideas remain, choose **Review ideas** and then **Save changes**. This also works for epics completed before the upgrade. Reopening a task leaves previously archived ideas and their links intact.

### Board API

All endpoints require authentication. Use the returned `href` for available
attachments. The server checks the recorded file again on each download.
See [board history and proof](machine-contracts.md#board-history-and-proof)
for the fields available to clients.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/snapshot` | Repository ID, idea summaries, epics, tasks, subtasks, dependencies and counts |
| `GET` | `/api/snapshot/stream` | Server-sent events stream of `snapshot` and `snapshotDelta` events for live updates |
| `GET` | `/api/ideas` | Read summaries across all statuses |
| `POST` | `/api/ideas` | Save a `title` and optional `description` |
| `GET` | `/api/ideas/{id}` | Read the description, comments, revision and any links |
| `PATCH` | `/api/ideas/{id}` | Send changed `title` or `description` fields, or just `{"status":"archived"}`. Use the idea revision in `If-Match`. |
| `POST` | `/api/ideas/{id}/comments` | Append a comment with `text` |
| `GET` | `/api/epics/{id}/conversation` | Read board-visible messages and recorded status changes |
| `POST` | `/api/epics/{id}/conversation` | Add a comment or ask a question about the epic or one of its tasks |
| `GET` | `/api/epics/{id}/tasks/{taskId}/reviews` | Read submitted revisions, criteria, evidence and decisions for a reviewed task |
| `GET` | `/api/epics/{id}/closure` | Read the lead's conclusion, tested revision and proof for a reviewed epic, or `closure: null` before closure |
| `PATCH` | `/api/epics/{id}/tasks/{taskId}/steer` | Pause a reviewed task with an `instruction`, the task's pilot revision in `If-Match` and an `x-trekoon-idempotency-key` |
| `PATCH` | `/api/tasks/{id}/status` | Set a manual task `status`. Use the reviewed task's `revision` or the ordinary task's `version` in `If-Match`. |
| `GET` | `/api/epics/{id}/archive` | Preview linked ideas and remaining tasks. Read `version` and `fingerprint`. |
| `PATCH` | `/api/epics/{id}/archive` | Send the preview's `version` in `If-Match` and its `fingerprint` with optional `releaseIdeaIds` in the body. |
| `PATCH` | `/api/epics/{id}` | Update epic title, description, or status |
| `PATCH` | `/api/epics/{id}/cascade` | Atomically cascade an epic status update through descendants |
| `PATCH` | `/api/tasks/{id}` | Update task title, description, status, or owner |
| `PATCH` | `/api/subtasks/{id}` | Update subtask title, description, status, or owner |
| `POST` | `/api/subtasks` | Create subtask (requires taskId, title) |
| `DELETE` | `/api/subtasks/{id}` | Delete subtask |
| `POST` | `/api/dependencies` | Add dependency edge (sourceId, dependsOnId) |
| `DELETE` | `/api/dependencies?sourceId=...&dependsOnId=...` | Remove dependency |

After loading the snapshot, send its `repositoryId` as `x-trekoon-repository-id` on subsequent requests. A mismatch returns `409 repository_mismatch` before a write. Reopen the original repository's board.

Both idea POST routes and the [manual status and archive PATCH routes](machine-contracts.md#board-status-and-archive) require a unique key in the `x-trekoon-idempotency-key` header or the `clientRequestId` body field. Keep it for retries of that request. See [board idea responses](machine-contracts.md#ideas-on-the-board).

To post to an epic conversation, send `kind` (either `comment` or `question`), `text`, and an
optional `taskId`. Use the same `x-trekoon-idempotency-key` when retrying
a post. For a question, send the displayed `expectedRecipient`, for
example `{"kind":"owner","name":"Mira"}`. If the owner changes before the
post arrives, the server returns `409` so the sender can check the new recipient.

Board mutations from any source — board UI, CLI in another shell, or another
worktree — propagate to every connected client through the SSE stream. The CLI
side is driven by a WAL-watcher that diffs the snapshot when
`.trekoon/trekoon.db-wal` changes; in-process mutations publish deltas
directly. PATCH endpoints require `If-Match: <version>` for optimistic concurrency; RFC
7232 strong or `W/`-prefixed weak ETag forms are accepted, but the `*`
wildcard is not. A stale value returns `409` with `currentVersion` and
`providedVersion`. A missing `If-Match` header returns `428 Precondition
Required` with error code `precondition_required`.

Repos that already have an ignored `.trekoon/board` directory keep those files
on disk, but current Trekoon versions no longer read, create, refresh, or
delete them. Remove that directory manually only if you want to clean up the
old copied board bundle.

`trekoon board open` accepts `--reveal-token` to include the raw tokenized URL,
server token, and browser launch arguments in machine output. Other board
subcommands and flags are rejected. `TREKOON_BOARD_ASSET_ROOT` overrides the
asset source for tests and local development.

```bash
trekoon init
trekoon board open
trekoon --json board open
```

## Human views

In a terminal, lists and task details default to tables. `epic show` opens the current overview for a reviewed epic. Use `--view compact` for a shorter view. Piping output selects JSON by default.

- `epic list`, `task list`, `subtask list` support `--view table|compact`
- `epic show`, `task show` support `--view table|compact|tree|detail`

## List defaults and filters

These apply to `epic list`, `task list`, and `subtask list`:

- Default scope: open work only (`in_progress`, `todo`)
- Default limit: `10`
- Status filter: `--status in_progress,todo`
- Custom limit: `--limit <n>`
- Cursor pagination: `--cursor <n>`
- All rows and statuses: `--all`
- `--all` is mutually exclusive with `--status`, `--limit`, and `--cursor`

All three lists skip work from explicitly archived epics, even with `--status`. Use `--all` to include it. For example, `epic list --all` can show `archived (in_progress)`. Task filters use the board status, so `task list --status done` includes manual acceptances on active epics.

Scope `task list` with `--epic <id>` and `subtask list` with `--task <id>` or a positional task ID. All three lists accept `--s` for `--status` and `--l` for `--limit`. The parent options also accept `--e` for `--epic` and `--t` for `--task`. These short names need two dashes.

### Ready tasks

`trekoon task ready [--epic <id>] [--limit <n>]` lists all ready candidates unless you set a limit. The aliases `--e` and `--l` work here too.

### Search

`trekoon task search <task-id> "renewal" --fields title,description` searches the task and its subtasks. Use `epic search` for the entire epic or `subtask search` for one subtask. Search matches literal, case-sensitive text in both fields by default. Choose `--fields title` or `--fields description` to narrow it. All searches are read-only. Adding `--preview` gives the same result.

## Earlier epics and scripts

Read an earlier epic with `epic show <id> --all`, inspect its dependencies with `epic waves <id>`, or save a Markdown copy with `epic export <id>`. If the epic has no `data.pilot`, its original ID, records and evidence remain available. To carry unfinished work forward, agree on the remaining scope and create a separate reviewed plan. The import returns a new epic ID.

| Retired CLI operations | Current workflow |
| --- | --- |
| Inline `epic create`, imports without `pilot`, and task or subtask `create` / `create-many` | Put the tasks and subtasks in a reviewed plan file and import it with `epic create --from-file`. |
| `epic expand`, entity `update` / `replace` / `delete`, and dependency `add` / `add-many` / `remove` | Revise the reviewed plan with `pilot amend`. Explain the scope change and use the current epic version. |
| Task and subtask `claim`, direct status changes and `task done` | The lead uses `pilot assign`. The worker uses `pilot claim`, `pilot subtask` and `pilot submit`. The lead checks each submission with `pilot verify` and closes the epic with `pilot close`. |
| Global `--compact` | Omit it for the default machine envelope. For compact human output, use `--view compact` on a supported list or show command. |

## Epic create

### Structured plans (`--from-file`)

Use the [complete plan example](../.agents/skills/trekoon/reference/planning.md). Include the top-level `pilot` object with the agreed outcome, feature criteria, and task criteria. Run `mkdir -p .trekoon/plans`, save the JSON in `.trekoon/plans/plan.json` and preview the file before importing it.

```sh
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run
trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary
```

For [selected ideas](#plan-selected-ideas), include `--expect-ideas <id,id>` on both commands. Inspect `data.pilot` and `data.readiness` on the dry-run. An unanswered question with an empty or omitted `tasks` list holds the whole plan. A question naming task keys holds just those tasks. For each task dependency, record the graph edge and the result that the consumer needs. Plans with holds can be saved only if they have no [idea sources](#plan-selected-ideas). Use [pilot amend](#amend-a-saved-pilot) to revise a saved plan.

Compare `data.fingerprint` from the full preview and short confirmation. Inspect the saved epic before execution on mismatch. Omit `--summary` to keep the full import reply.

File imports also support an optional quality report. If you use `--quality`, pass the same mode on the dry-run and import.

| Mode | Behavior |
|---|---|
| Omitted | Runs structural graph validation with no `data.quality` field. |
| `warn` | Adds the quality report and proceeds to dry-run validation or creation even when it contains errors. |
| `strict` | Rejects error-level findings before rows or events are written; warnings are reported and creation continues. |

The `data.quality` report contains `mode`, `handoffReady`, summary and coverage
counts, and path-specific `issues` with a code, severity, evidence, and
remediation. Strict mode checks structured outcomes, criteria and proof directly. A scoped question holds its tasks until answered. Temporary source paths produce warnings. Add verification steps to the task description when a worker needs them.

The plan and task IDs live together in the repository's SQLite database.
Reopening Trekoon or switching to a linked worktree reads the same plan.
Pruning events preserves it. A `migrate backup` snapshot includes it. To
recover it in a separate checkout, restore the complete backup as described
under [migrate backup](#migrate-backup).

If validation fails, edit the reported field and repeat the dry-run. `--from-file <path>` accepts a regular file and enforces the plan-size cap. To read the same JSON through capped stdin, use `trekoon --toon epic create --from-file - < .trekoon/plans/plan.json`.

Subtask parents and both endpoints of a dependency must use `@key` references declared in the same plan. Existing item UUIDs are invalid here. Task and subtask keys share one namespace per plan. Unknown keys, missing fields and invalid statuses produce an issue at the affected path.

The full import response includes the saved epic, tasks, subtasks, dependencies, ID mappings and counts. With `--quality warn|strict`, it also includes `data.quality`.

Dry-run validates the same graph as real create, including required fields,
unknown `@key` references, duplicate edges and cycles. With
`--quality`, it also returns the semantic quality report. It returns per-spec
`tempKey`/`title`/`status`/`owner`/`descriptionChars` plus total counts, and
writes no rows or events.

## Epic waves

```bash
trekoon epic waves <epic-id>
trekoon epic waves <epic-id> --summary
```

Groups the epic's tasks into
topological waves (wave 1 has no in-epic prerequisites; wave N+1 depends only
on earlier waves) and returns, per task: `blockedBy` ids, `owner`,
`status`, and a `ready` flag. Also returns summary counts (`taskCount`,
`readyCount`, `blockedCount`, `doneCount`, `blockedStatusCount`) and graph
warnings
(`dependency_cycle`, `cross_granularity_dependencies`,
`external_dependencies`). Wave layering ignores statuses so it stays stable
mid-execution and matches the handoff wave-table structure.

`--summary` returns a counts-only progress view — `{ epicId, title, archived, waveCount,
summary }` with no per-task arrays. It replaces the removed `epic progress`
command.

Boundary: layering and warnings only consider dependencies that touch the
epic's task ids. Pure subtask-to-subtask dependencies are not surfaced here;
per-task `ready` flags still account for them via readiness checks.

## Status machine

These transitions apply to ordinary tracker updates. The board has a separate [manual status action](#change-a-task-status) that can skip steps. Lead-reviewed tasks also require a role, a submission and a verdict before completion.

Statuses: `todo`, `in_progress`, `done`, `blocked`. The hyphenated `in-progress`
is no longer accepted.

| From | Allowed targets |
| --- | --- |
| `todo` | `in_progress`, `blocked` |
| `in_progress` | `done`, `blocked` |
| `blocked` | `in_progress`, `todo` |
| `done` | `in_progress` |

Invalid transitions return `status_transition_invalid` with the current status,
target status, and allowed transitions.

**Upgrading from 0.3.0:** Entities with legacy statuses like `in-progress` can
transition to any valid status without error.

## Task brief

```sh
trekoon task brief <task-id> [--owner <name>]
```

For reviewed work, the brief includes the criteria, dependencies, holds and a command to inspect the epic or resume with your role. Use `pilot brief` with your role for the assignment inbox.

For an earlier task, the brief shows the saved task, epic, blockers and the contents of `.trekoon/standards.md` if present. Supply the owner's name to read board questions for that task.

## Subtask show

```bash
trekoon subtask show <subtask-id>
```

Returns the subtask record plus its parent task's `id` and `title`. Human mode
renders SUBTASK and PARENT TASK tables. Unknown ids return `not_found`; task or
epic ids return `wrong_entity_type` with a hint.

## Epic export

```bash
trekoon epic export <epic-id> [--path <path>] [--overwrite]
```

Writes a Markdown snapshot of the epic including tasks, subtasks, dependencies,
external node stubs, and warnings. The output is a point-in-time artifact; the
database remains the source of truth.

- Default path: `<worktree-root>/plans/<slugified-title>.md`
- `--path` with a file extension (e.g. `docs/plan.md`) creates that exact file
- `--path` without an extension (e.g. `docs/plans`) creates the default-named file inside that directory
- `--overwrite` resaves when the file already exists

Returns `epicId`, `path`, `overwritten`, and `summary` counts in structured
output.

## Session scoping

```bash
trekoon session --epic <epic-id>
```

For a reviewed epic, this returns the goal, tasks and next step. For an ordinary epic, it scopes readiness and opens the lead inbox. Add
`--owner <name>` to read that owner’s questions. `task brief <task-id> --owner <name>`
shows questions for just that assignment. In a pilot, use `pilot resume` or
`pilot brief` with your current role file.

## Reply to a board question

```sh
trekoon epic reply "$epic" --ref "$question" --text "The guide is ready." --request-id guide-ready
```

Run this command with your assigned `TREKOON_ROLE_FILE`. On older ordinary epics, supply `--owner <name>` or `--lead` instead. Use the question ID from your inbox and reuse the same request ID
when retrying. The board shows the reply under the question. If ownership
changed, the lead inbox identifies the original addressee. Reading or
answering a board question leaves the task’s execution status alone.

## Session item resolve

```bash
trekoon --toon session --item <id>
```

Resolves an epic, task or subtask ID to its parent epic. For reviewed work, the response includes the epic overview or task brief. Its suggested command opens the graph or resumes the participant’s role. For earlier work, the response includes the saved entity, status, readiness, blockers and an inspection command.

An unscoped `session` suggests up to three next actions based on recovery needs, sync status and the current work.

## Sync commands

### `sync status`

```bash
trekoon --toon sync status [--from <branch>]
```

Ahead and behind count local tracker events. The source defaults to `main`. Use the branch name that recorded the events. Changing `--from` leaves the pending conflict count unchanged. Both `sync status` and an unscoped `session` count conflicts for the current branch and worktree.

### `sync pull`

```bash
trekoon --toon sync pull --from <branch>
```

Replays events recorded for the source branch in the shared database. It never fetches Git changes. Pulling from the current branch advances the cursor without applying changes or creating conflicts. Check `data.diagnostics` for quarantined events and stale cursors.

### `sync resolve`

```bash
trekoon --toon sync resolve <conflict-id> --use ours|theirs [--dry-run]
trekoon --toon sync resolve --all --use ours|theirs [--entity <id>] [--field <name>] [--dry-run]
```

Use a bare `--dry-run` to preview. `--use ours` marks the conflict resolved without changing the entity. `--use theirs` applies the incoming value or deletion. Inspect the live entity first because the saved conflict values may predate later edits.

- Human mode prompts for `theirs` only. You have 30 seconds to confirm the recorded values for one ID or the count for a batch. JSON and TOON skip the prompt.
- Choose one ID or `--all`. Only batches accept `--entity` and `--field`. A separate batch command matches pending conflicts again. To apply only approved IDs, resolve them individually.

### `sync conflicts`

```bash
trekoon --toon sync conflicts list [--mode pending|all]
trekoon --toon sync conflicts show <conflict-id>
```

`list` defaults to pending conflicts. Use `--mode all` to include resolved and invalid rows. Inspect quarantined `__apply__` and `__payload__` events with `show`. Only pending conflicts can be resolved.

## Migrate commands

### `migrate status`

```bash
trekoon --toon migrate status
```

Shows the current and latest schema versions and the number of pending migrations. Machine output includes the full `applied` and `pending` lists.

### `migrate rollback`

```bash
trekoon --toon migrate rollback [--to-version <n>]
```

Rolls back one version by default or down to `--to-version`. [Back up first](#migrate-backup). If a step would remove protected data or its safeguards, the entire rollback fails with `migration_down_unsupported`.

- Rolling back migration 21 keeps all saved sources and restores the rule that prevents further additions.
- Migration 20 requires an empty `epic_archives` table. Migration 19 requires that no archived idea retains an epic link.
- Migration 18 requires that no reviewed plan has idea sources. Migration 17 requires an empty Ideas list across all statuses, including archived ideas.
- Migrations 14 and 16 require no reviewed epics. Migration 15 requires no epic conversation messages.
- Migrations 4, 5 and 6 are irreversible. For recovery, follow the [backup restoration instructions](#upgrading-from-910).

### `migrate backup`

```bash
trekoon --toon migrate backup
trekoon --toon migrate backup --retain 5
```

Trekoon opens the shared database read-only and uses SQLite `VACUUM INTO` to save a snapshot beside it, for example `.trekoon/trekoon.db.backup-2026-05-02T13-45-30-123Z`. Save the returned `backupPath` for recovery.

`--retain <n>` takes a positive integer (default `10`). It keeps the new snapshot and up to `n - 1` previous backups, newest timestamps first. Pruning skips files outside the generated timestamp format. If the timestamp already exists, the command returns `backup_already_exists` and leaves the existing file intact.

Linked worktrees share `.trekoon/backup.lock`. If a backup can't acquire the
lock within three seconds, it returns `database_busy` without pruning any files.
Leave the lock file in place and retry after the other backup finishes.

To restore, follow the [recovery steps](#upgrading-from-910) so stale SQLite sidecars cannot affect the restored database.

## Storage and durability

Trekoon stores all state in `.trekoon/trekoon.db` (SQLite, WAL mode). The
database file lives outside the git object store; never commit it. Open-time
PRAGMAs are tuned for read+write throughput:

- `journal_mode = WAL` — required for concurrent readers + a single writer.
- `synchronous = NORMAL` — paired with WAL per the
  [SQLite recommendation](https://www.sqlite.org/wal.html#performance_considerations).
  On a hard kernel/OS crash, the last few unfsynced transactions may be lost,
  even if the database remains consistent. To restore the pre-tuning
  behaviour (`synchronous = FULL`), set `TREKOON_SQLITE_DURABILITY=full`
  before invoking any `trekoon` command.
- `temp_store = MEMORY`, `mmap_size = 256 MiB`, `wal_autocheckpoint = 1000` —
  keep hot reads in-process and bound the WAL size under sustained writes.
- `cache_size` — defaults to 64 MiB per connection. Override with
  `TREKOON_SQLITE_CACHE_MIB=<N>` (non-negative integer) when memory is
  constrained.

These settings apply per connection. If you suspect corruption, stop writers and follow the [recovery steps](#upgrading-from-910) with a known-good backup.

### Storage location edge cases

Storage resolves to `<shared-storage-root>/.trekoon`, where the shared root is
the parent of `git rev-parse --git-common-dir`. For normal repos that is the
primary worktree root, and all linked worktrees share it. Three layouts behave
differently:

- **Bare repos** — the shared root is the *parent directory of the bare
  directory*, so storage lands next to (not inside) the bare repo. Two bare
  repos in the same parent directory would share one Trekoon database; keep
  bare repos in separate parent directories.
- **Submodules** — `--git-common-dir` points into the superproject's
  `.git/modules/<name>`, so submodule storage lands inside the superproject's
  `.git` directory and is shared by that superproject's direct submodules.
- **Detached-HEAD worktrees** — mutations work normally, but their events
  record no branch name, so `sync status`/`sync pull` ahead/behind counts and
  conflict detection never see that work. Check out a branch in worktrees
  whose Trekoon activity you want to sync across branches.

## Related docs

- [Quickstart](quickstart.md)
- [AI agents and the Trekoon skill](ai-agents.md)
- [Machine contracts](machine-contracts.md)
