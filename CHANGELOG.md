# Changelog

All notable changes to Trekoon are documented in this file.

## 10.8.2

### Fixed

- Task and subtask lists now hide work from archived epics unless you pass `--all`. Sessions and ready queues skip archived work, and ordinary epics no longer get mislabeled as archived.
- Task details, epic views, wave counts and Markdown exports now reflect manual board decisions. A manual acceptance counts toward progress while the review stays open.
- Archiving an epic or marking a task Accepted, Blocked or In review prevents a new worker assignment or claim from overwriting that decision.

## 10.8.1

### Fixed

- `epic list` now hides epics archived on the board. Use `--all` to see them with their saved status.
- `epic show` now shows manual board changes alongside the review state, so you can see when a task marked Accepted still needs review.

## 10.8.0

### Added

- Ask for `/trekoon code-review and fix findings` in chat to review, fix confirmed issues and recheck the result. The first review counts toward the default limit of three rounds.
- Add project-specific checks in [`.agents/reviews/*.md`](docs/ai-agents.md#request-a-code-review). You can limit each rule to matching paths.

### Changed

- `/trekoon code-review` checks all six review areas by default and assigns reviewers based on the change and available capacity. It reports findings without editing files or opening the live tracker.
- During epic execution, the lead reviews the combined change before final verification and rechecks affected tasks after a fix.

## 10.7.4

### Changed

- `npm run release` runs the type check and tests while you sign in to npm. Publishing waits for both to finish successfully.

## 10.7.3

### Fixed

- Malformed wipe, prune, sync pull, conflict resolution, backup and rollback commands now fail before writing. Use `--dry-run` without a value for previews. Wipe requires exactly one `--yes` and has no preview.
- Concurrent backups with `--retain 1` could leave no snapshots. Backups now run one at a time across linked worktrees. Pruning keeps the new snapshot and ignores files outside the generated timestamp format.
- CLI errors hide inline values when reporting unknown options. Event pruning previews show how many rows would change without claiming they were archived.
- Unknown help topics now return `unknown_command` and exit with status 1.
- `session` and `sync status` count conflicts for the same branch and worktree. Recovery diagnostics also appear when the working directory is already the canonical path.

### Changed

- Epic exports now read dependencies in batches. List commands, sync, board forms and review tests share more of their implementation.
- Help groups commands by task and shows how to preview sync changes. Quickstart covers project-only setup and separates worker and lead steps. The machine quickstart reports JSON support and the `update` alias.
- `skills status` separates global and project paths in the terminal. The setup and recovery guides explain how to handle stale files, missing links and quarantined events.

## 10.7.2

### Changed

- **All epics** and **Archived epics** now fill the full main pane inside a bordered panel with a header bar for the summary count and the **Search archive** or **All epics** switch. Rows use straight dividers, keep the progress bar next to its count, and stack when the pane narrows.

### Fixed

- Fixed hover and press highlights across board views in light and dark themes. Tabs no longer clash with bottom borders, inline links underline without gray boxes, and the project breadcrumb, sidebar section headers, brand button, and active or primary toolbar buttons now respond on hover.
- **Ideas** rows highlight across the full row, including the checkbox, with one consistent fill for checked and unchecked items.
- Epic directory rows highlight as a single row instead of stacking a second fill over the title, and **Copy** highlights only its square icon. When **Recently archived** trims search matches, the header count shows how many matching epics are visible out of the total.
- On phones and touchscreens, drawer navigation buttons (**All epics**, **Ideas**, **Search archive**) are at least 44px tall, and focus outlines on task and idea modal buttons stay inside the toolbar instead of clipping at the edge.

## 10.7.1

### Added

- Maintainers can run `npm run release` to sign in through the browser and publish Trekoon. Both this command and `npm publish` run the type check and full test suite before publishing with public access.

## 10.7.0

### Added

- Paste the [setup prompt](README.md#quick-start) into a coding agent to install the CLI and skill with one confirmation. If you already use skills.sh, the agent can install just the missing CLI.
- Run `trekoon skills status` to see detected agents, who manages each skill, broken links and whether the CLI or skill is older.

### Changed

- `trekoon skills install -g` detects Claude Code, Antigravity, Codex, OpenCode, Pi and Cursor. Repeat `--editor` to choose agents or use `--all` for all six.
- Use `trekoon skills update --local` to refresh only the repository copy and its links. The project CLI does this by default.

### Fixed

- Skill installs and updates preserve user directories, local edits and skills.sh installs. Trekoon checks the whole skill, including files in `reference/`.
- Updating a global install alone no longer creates dangling project links.

## 10.6.0

### Added

- Validate the exact idea selection on preview and save with `epic create --expect-ideas A,B`.
- Leads can [add open ideas to a reviewed epic](docs/commands.md#amend-a-saved-pilot) with `pilot amend --expect-ideas`, block edits or removals on existing tasks with `--preserve-tasks`, and restore an archived epic during amendment with `--unarchive`.

### Changed

- Reorganized the bundled skill around a compact routing table and moved selected-idea planning into its own reference guide. Backlog requests save as open ideas by default, unclear destinations prompt before writing, and approving a design leaves the tracker unchanged.
- Amending a done epic reopens it (archived epics require `--unarchive` so active work stays visible on the board), and lead history now preserves prior plans, answers, and closure proof. `epic show` reads from a single snapshot and exposes `data.archived` alongside current task criteria.
- [Back up the tracker and update every writer](docs/commands.md#upgrading-from-910). Migration 21 lets amendments append new idea links while protecting existing sources, order, and discussion revisions.

## 10.5.0

### Added

- Choose a task's status on its card, in List or inside the task. Type `/status` in the task's comment box to open the same menu. Activity records manual changes. Manual acceptance counts toward progress and leaves review checks intact.
- Archive an epic from **All epics** without closing reviews or finishing tasks. Finished ideas keep their comments and links in **Archived**. Leave unfinished ideas linked or select any or all to return to **Open**. Use **Review ideas** to revisit them later.

### Changed

- The heading and browser tab show the workspace folder before the view or epic name. The header and tab icon use the Trekoon logo.
- [Back up the tracker and upgrade every writer](docs/commands.md#upgrading-from-910). Migration 19 allows archived ideas to keep links. Migration 20 stores epic archive membership separately from completion.

## 10.4.0

### Added

- Copy an epic ID from its row in **All epics** or from the open epic’s header.
- Post an idea comment with **⌘+Enter** on Mac or **Ctrl+Enter** elsewhere. The shortcut appears beside **Post comment**. Enter starts a new line.

### Changed

- **All epics**, **Last opened epic**, **Ideas** and **Archive** keep their positions in the left navigation. Switch between epic views using the tabs.
- Comment boxes in Ideas, tasks and epic Activity grow upward as you type. Once the box fills about half the discussion pane, the text scrolls inside it.
- Small actions such as **Copy** and **Try again** now match the size of revision links.

## 10.3.0

### Added

- Save a title in **Ideas**, in agent chat or with `trekoon idea create`. Add comments over time, then ask your agent to plan one or more ideas in a single epic. Each discussion links to the tasks it inspired.
- Use **Copy epic prompt** on one idea or a selection. If a selected idea leaves **Open**, the board drops it from the selection and says so. Comment drafts survive a reload in the same tab, and new comments don't interrupt an edit.
- Clear a note with `trekoon idea edit <idea-id> --clear-description`. The title and discussion stay intact.

### Changed

- [Back up the tracker and update all writers](docs/commands.md#upgrading-from-910). Migration 17 stores ideas and discussions. Migration 18 protects the original task links when someone amends a plan with an older CLI.

### Fixed

- The board rejects requests from a tab bound to a different repository. A failed live update can retry on the next refresh.
- Failed plan imports mask sensitive IDs, keys and local paths in terminal and machine output. Replaying a sync conflict no longer counts it twice.

## 10.2.0

### Added

- Drag the Epics sidebar divider to resize it. Hold the sidebar button or drag the repository name to switch sides. Your browser remembers both settings for each repository.
- Search **Activity** by decision, task, finding or progress count. Open a revision and use Back to return to the same results.
- Follow a returned or reopened submission to its accepted correction. **Copy reference** gives you the details to request missing or private evidence.
- On a phone, use **Needs attention** to find reopened, returned or paused tasks that match your filters.

### Changed

- Task briefs show labels like `Verify:` as headings. Long review notes have paragraph breaks, and a divider separates each decision.
- Select a prerequisite or subtask anywhere on its title row. **Pause task and send** now sits below the instruction field.

### Fixed

- Task navigation uses the latest search. Live updates preserve reading position, text selection, keyboard focus and drafts, including after a phone rotates.
- **New updates** shows matching activity even when the last event in a batch falls outside the search.
- Paused tasks keep open planning questions. Older reviews no longer hide newer instructions, and incomplete histories leave uncertain revisions unlinked.
- Long paths and hyphenated text in review notes render without repeated scans.
- Board responses mask sensitive check values and omit private criterion keys from proof and review data.

## 10.1.0

### Added

- **Overview** shows what can start next and which questions still need answers. Open a decision in **Activity** to read the submission it refers to.
- **Changed** marks tasks updated since your last visit. If a task moves while you read it, you can find its new position and restore your filters.

### Changed

- `trekoon board open` opens the newest active epic. Board and List use the same task order on desktop and mobile, with Ready and Assigned grouped under **To do**.

### Fixed

- Live updates preserve drafts and reading positions. Changing a task’s status leaves its title and description untouched.
- Reconnect notices use an inline icon so the word “warning” no longer overlaps the message.

## 10.0.0

Trekoon 10 includes the lead review and worker handoff changes from both release candidates. [Back up the tracker and upgrade all writers together](docs/commands.md#upgrading-from-910).

### Fixed

- Standardized the CLI entry path so npm packages the `trekoon` command without a warning.

## 10.0.0-rc.2

### Added

- `pilot verify` records the lead’s checks for the exact submission. Any failed criterion returns the task with all corrections. The brief includes a checklist for the next review.

### Changed

- `pilot accept` now requires the same checklist with all results passing. Replace `--text` with `--file checks.json`. Upgrade all writers together. For open epics, reopen tasks accepted without checks and verify fresh submissions.
- The skill tells Git workers to commit each verified subtask under the repository’s rules. Leads review the submitted diffs and recheck all criteria after corrections.
- Short replies omit empty board inboxes, unused optional reviews and duplicate submission fields. When `submission` is present, use `submission.id` and `submission.artifact`.

## 10.0.0-rc.1

### Added

- Workers can submit from one claim. Use `--summary` on pilot claim, brief and resume for shorter replies with the current action and any required template.
- Short import and self-assignment confirmations with `--summary`, guided pilot instructions, retry-safe submissions and verdicts, and task criteria in exported plans.

### Changed

- Independent reviewers must choose a decision. Closing a feature requires the current version and proof of the integrated outcome. Upgrade the CLI and skill together. The 10.0.0-rc.1 candidate adds migration 16 to block older pilot writers. Back up the shared tracker before upgrading.

## 9.1.0

### Changed

- Removed the old board drawer, overview filters and styles left behind by the epic chooser and reviewed-task pane. The board now uses the system font stack without bundling Inter.
- Epic, task and subtask commands now share search and option handling. Existing databases, saved board links and older sync events remain supported.

## 0.9.0

### Added

- Open a reviewed task from the plan to read the evidence for each criterion and check who verified each subtask. On desktop, the plan stays visible as you switch tasks. On a narrow screen, you can return to the same conversation with your draft intact.

### Changed

- The plan lists pending reviews before tasks. The conversation composer names the recipient, and the activity history shows when a worker submitted work and when the lead accepted it.
- **Switch epic** and **Plan details** use matching chevrons. Buttons, fields and keyboard focus indicators now look consistent across the plan, Board, List and editors in both themes.

### Fixed

- The Epics list, archive and reviewed plan now use the same page width as the conversation. Long titles have room to wrap, and progress and task status line up at the right edge on desktop.
- Expanding a brief no longer repeats its opening text. Disconnect and stale-update notices now show a warning icon.
- The subtask editor keeps its heading and Close button visible at tablet widths and 200% zoom. On touchscreens, a proof link and its Copy button each have their own tap target.

## 0.8.0

### Changed

- `epic create` requires `--from-file` and a top-level `pilot` object. Use `pilot amend` for scope and dependency changes. Direct task and subtask creation, updates, replacements, deletion, claims and completion have been retired. Workers submit evidence and the lead accepts a specific revision.
- `task ready` and `session` now suggest work from reviewed plans. Earlier epics keep their IDs, history, dependency graphs, Markdown exports and board conversations. To continue unfinished work, create a separate reviewed plan.
- The CLI rejects the former global `--compact` option. Omit it for the default machine envelope or use `--view compact` for supported human views.

## 0.7.5

### Changed

- The installed skill, guides, and CLI quickstart now use lead review for new plans. Workers submit evidence, the lead accepts each revision, and closing the epic requires proof of the feature outcome.

## 0.7.0

### Added

- Board questions appear at check-in. Use `epic reply` to answer in the original conversation.
- Opt in to lead review by importing a `pilot` plan with `epic create --from-file`.
  Workers can take independent assignments in parallel. Each submits evidence
  against the agreed criteria. The lead accepts the submitted revision or
  returns it with feedback. Dependent work can start once the accepted result
  is available to its consumer.
- Use `pilot resume` to pick up an assignment or recover the lead’s pending
  reviews, questions and decisions. The board shows submitted evidence and
  lets you pause a task and send the lead an instruction.

## 0.6.1

### Added

- `epic create --from-file <path> --quality warn|strict` adds an opt-in plan
  quality report with handoff readiness, summary and coverage counts, and
  path-specific issues. `warn` reports and continues; `strict` rejects
  error-level findings before writing rows or events. Omitting the option keeps
  existing create behavior and output unchanged. Strict checks cover epic and
  task contracts, behavior-task decomposition, closeable subtasks, runnable
  verification, unresolved choices, and temporary sources; requested reports
  remain attached when structural graph validation also fails.

### Changed

- The Trekoon planning skill now runs strict quality on both the dry-run and
  real create from the same plan file before validating the live wave graph.

### Fixed

- Ignore the local `.agents/skills/trekoon-workspace/` evaluation workspace so
  machine-specific paths, transcripts, and benchmark artifacts stay out of Git.

## 0.6.0

### Added

- `subtask show <id>` returns the subtask record plus its parent task's id and
  title, giving subtasks orientation parity with tasks and epics.
- `task brief <task-id> [--owner <lane>]` generates a paste-ready subagent
  handoff brief: full task description, epic context, blockers with statuses,
  exact claim/append/done command strings, and verbatim
  `.trekoon/standards.md` contents when the file exists.
- `epic waves <id> --summary` returns a counts-only progress view
  (`epicId`, `title`, `waveCount`, `summary`) with no per-task arrays.
- Global `--verbose` flag includes envelope metadata (`contractVersion`,
  `requestId`) in machine output.

### Changed

- Machine envelope metadata is now omitted by default; opt in with
  `--verbose`. `--compact` is kept as a deprecated no-op alias for one
  release.
- Slimmed machine payloads: `task done` returns a trimmed completed record
  and a `nextCandidate: { id, title }` pointer instead of a full next-task
  tree; `epic waves` dropped per-task `blocks` arrays (`blockedBy` remains);
  task/epic show dropped the `meta` defaults block, `includeAll`, and
  `subtasksCount`; `session` dropped `sync.git.worktreePath` and caps
  `--item` epic tree descriptions at a 200-character preview with
  `descriptionTruncated` flags.
- `session` now returns `data.suggestions` (up to 3 `{ command, reason }`
  next actions), absorbing the former `suggest` command.
- Rewrote the Trekoon skill for the simplified surface: shorter SKILL.md
  router, `task brief`-based lane dispatch, and session-suggestion
  orientation.
- Planning docs now teach `epic create --from-file` as the only planning
  path; inline pipe-delimited specs remain supported for tiny graphs but are
  no longer documented in detail.
- Documented storage location edge cases in `docs/commands.md` and the skill
  sync reference: bare repos resolve storage to the bare directory's parent,
  submodules store under the superproject's `.git/modules`, and detached-HEAD
  worktrees write branchless events that `sync status`/`sync pull` counts and
  conflict detection never see.

### Fixed

- Opening the database from a clean linked worktree now detects stale legacy
  databases and tracked `.trekoon` files on sibling worktrees. A fast path
  previously skipped the full worktree inspection on linked worktrees, so
  `init` and `session` could report a false all-clear while
  `meta.storageRootDiagnostics` disagreed. Inspection results are now cached
  per shared storage root and shared by the open and diagnostics paths, so
  both surfaces always agree at no extra git-subprocess cost per invocation.
- `session` sync-conflict suggestion now emits the valid
  `trekoon --toon sync conflicts list` command instead of the incomplete
  `sync conflicts`, which failed with a usage error when copied.

### Removed

- Experimental daemon: `trekoon serve`, the `--daemon` flag, and the
  `TREKOON_DAEMON` environment variable.
- `--compat legacy-sync-command-ids` sync compatibility shim.
- `suggest` command (use `session` `data.suggestions`).
- `task next` subcommand (use `task ready --limit 1`).
- `epic progress` subcommand (use `epic waves <id> --summary`).
- Legacy pre-`.trekoon` worktree-DB auto-migration; `init`/`open` now fail
  fast with `ambiguous_legacy_state` guidance instead of auto-recovering.
- Claude Agent Teams guidance from the skill and docs; standard harness
  subagents are the delegation path.

## 0.5.4

### Changed

- `trekoon board open` now opens the board at the epic with the latest activity
  across epic, task, and subtask edits, and reports the selected epic ID in
  machine output without revealing the board token.

## 0.5.3

### Added

- Task owners now work across CLI planning: create commands, compact task specs,
  `epic expand`, bulk updates, lists/details, suggestions, readiness output, and
  machine responses.
- `epic create --from-file <path>` and `--from-file -` load structured JSON
  plans with verbatim text, `@temp-key` references, and a 1 MiB input limit.
- `epic create --dry-run` validates inline specs or file plans without writing.
- `epic waves <id>` shows dependency waves with owners, readiness, blockers,
  counts, and graph warnings.

### Changed

- Machine create replies keep full record shapes while still returning mappings
  and counts.
- `session` now returns short next-task and subtask description previews with a
  `descriptionTruncated` flag when more text exists.
- Owner updates now trim values, preserve omitted owners, and clear on blank
  input.
- The SQLite database remains the source of truth. Plan files are now the
  drafting step, so large plans are faster to create and easier to fix before
  dry-run validation.
- Agent guidance now checks plans with `epic create --from-file <path> --dry-run`,
  reviews lanes with `epic waves`, and opts into `--toon`; default non-TTY
  output stays JSON.

### Fixed

- Compact task specs now reject shifted-pipe status mistakes before creating
  rows.
- `epic create --dry-run <value>` now fails fast instead of writing.
- File-plan errors are now structured for bad JSON, schema issues, references,
  statuses, oversized input, directories, and missing files.
- Cascade status updates now reject `--owner`, keeping cascades status-only.

## 0.5.2

### Changed

- Redesign the board around active work: Todo, In Progress, Blocked, and
  Recently Done sections, completed-task search, quiet UUID copy, per-item
  status correction, and read-first task detail. Workspace bulk status controls
  were removed from the board.

## 0.5.1

### Changed

- Clarify Trekoon skill command syntax for brainstorm and code-review modes
- Expand planning handoff guidance with simple and team-lead execution prompt
  options, including delegation and validation instructions for subagent-led
  execution.
- Refine brainstorming and planning references so agents keep design prompts
  compact, ask planning-critical questions through native tools when available,
  and create a detailed implementation plan only after design acceptance.

## 0.5.0

### Added

- Add `trekoon code-review` guidance for scoped branch reviews, severity and
  confidence labels, reviewer agreement, stale-doc checks, and follow-up fixes.

### Changed

- Clarify compact task and subtask specs across help, docs, and skill guidance:
  subtasks now keep separate title and description fields.
- Tighten planning and execution handoffs with compact user-facing summaries,
  dependency waves, changed-file tables, and the next command to run.
- Expand machine-contract examples with explicit compact task, subtask, and
  dependency shapes.

## 0.4.9

### Fixed

- Compact-planning commands now accept common agent-written aliases, including
  `--desc` for `--description` and dependency aliases for `--dep`. Help and
  docs still teach the canonical option names.
- `epic expand` now rejects unprefixed same-command temp-key references with
  `Use @<temp-key> instead`, preventing accidental lookups of future IDs.

### Changed

- Heavily compact the Trekoon skill guidance so agents load less background
  text, spend fewer tokens on setup, and keep the same routing behavior.
- Clarify compact-spec reference rules in the skill guidance: same-command refs
  use `@temp-key`, later commands use real UUIDs, and bare refs are IDs.
- Document the design-only brainstorm flow in the README, quickstart, and
  AI-agent guide.

## 0.4.8

### Fixed

- Compact-spec errors now explain common pipe mistakes (`||`, trailing `|`,
  and unescaped `|`) so failed batch commands are easier to fix.

### Changed

- Expanded the quickstart, command docs, and agent guidance with compact-spec
  shapes, temp-key rules, pipe escaping, and a small pre-flight check for risky
  pipe input.

## 0.4.7

### Fixed

- Duplicate-temp-key errors from `epic create` and `epic expand` now include
  the rule and a fix. The bare `Duplicate temp key 'X' across --task and
  --subtask specs.` gains flat-namespace context and a `sub-<task-key>-tests`
  example.

### Changed

- Document the temp-key flat-namespace rule in `EPIC_HELP`, the planning
  reference, `docs/quickstart.md`, and `docs/commands.md`. `--task` and
  `--subtask` keys share one namespace per `epic create` or `epic expand`
  call.
- Document the compact-spec pipe-escape rule on the same surfaces. A bare
  `|` in a field value is a field separator. On a spec without `|<status>`,
  a single unescaped `|` (for example a shell pipe in a verify line)
  silently pushes trailing text into the status slot, and the bad status
  only surfaces on the next update. `||` and other multi-pipe input fails
  loudly on the field-count check. Escape literal `|` as `\|`.

## 0.4.6

### Added

- Require `If-Match: <version>` on board PATCH routes (`/api/epics/:id`,
  `/api/tasks/:id`, `/api/subtasks/:id`, `/api/epics/:id/cascade`). Missing
  header returns `428 precondition_required`. Stale version returns `409
  precondition_failed` with `currentVersion` and `providedVersion`. Bare,
  quoted, and weak (`W/"…"`) ETag forms accepted.
- Configurable SQLite page cache via `TREKOON_SQLITE_CACHE_MIB` (default 64).
  Non-integer or negative values fail fast with `invalid_input`.
- Schema v12: composite and `UNIQUE` indexes on dependency edges. The
  migration runs its destructive dedupe `DELETE` only when an `EXISTS`
  guard finds duplicates; clean databases skip it. Down step is irreversible.
- Schema v13: ordered-scan indexes for tasks and subtasks so paged board
  reads avoid sort spilling on large epics.
- `precondition_required` error code in the machine-contract error registry.

### Changed

- Open-time SQLite pragmas applied on every connection: `synchronous=NORMAL`,
  `temp_store=MEMORY`, `mmap_size=256 MiB`. Set
  `TREKOON_SQLITE_DURABILITY=full` to opt back into `synchronous=FULL`.
- WAL watcher: reconciles through the canonical events table when an event
  cursor is available, advances the cursor only after the snapshot delta
  publishes (a crash mid-publish replays instead of drops), and no longer
  rebuilds the full board snapshot on every successful cursor tick. The
  baseline rebuilds lazily on the fallback path. First-of-kind failures
  log immediately; identical-message repeats stay throttled. The mtime
  gate has a `lastReconcileAt` floor so sub-millisecond writes still
  reconcile.
- Leaf entities (subtasks, dependencies) short-circuit WAL change detection
  on `(version, updatedAt)` equality, skipping JSON fingerprinting. Parent
  rows (epics, tasks) still fingerprint to catch derived-field drift.
- Optimistic rollback filters its inverse delta against the live snapshot,
  so concurrent SSE-pushed advances on unrelated entities survive failed
  writes.
- `task.deleted` events carry `epic_id`; `subtask.deleted` events carry
  `task_id`. Cascade epic delete emits explicit `dependency.removed` events
  for cross-tree edges that the dependency table cannot foreign-key to.
- `session --epic` and `session --item` are mutually exclusive. Passing
  both returns `invalid_input`.

### Fixed

- Client snapshot normalizer was dropping the `version` field, silently
  disabling If-Match concurrency for every board mutation. The normalizer
  now threads `version` through epics, tasks, and subtasks, and
  `applySnapshotDelta` preserves it on patched entries.
- Stale-version `409 precondition_failed` surfaces a `stale_version` warning
  notice without a retry affordance. Resubmitting the same payload would
  409 again, so retry is suppressed.
- Rapid successive edits on the same entity no longer race on a stale
  version. The mutation queue captures `If-Match` at fire time, after the
  prior mutation's success or SSE delta lands.
- `lastFailedMutation` clears by `mutationId` identity, so a late success
  on an earlier mutation no longer clears the error tag of a more recent
  failure.
- `buildBoardSnapshotDelta` fetches explicit `dependencyIds` directly via
  `domain.getDependency`, so cross-tree edges appear in narrow deltas even
  when neither endpoint is in scope.

## 0.4.5

### Added

- `trekoon session --item <id>`: one-call resolve for epic, task, or subtask
  IDs. Returns `item: { id, kind, parentEpicId, entity, readiness,
  suggestedNext }` where `kind` is `epic|task|subtask`, `entity` carries the
  full detailed payload, `readiness` is epic-scoped, and `suggestedNext` is a
  ready-to-run follow-up command. Replaces the legacy
  `epic show || task show || subtask show` fallback cascade used by agents.
- Compact create-spec status field is now optional. `--task` and `--subtask`
  specs in `task create-many`, `subtask create-many`, `epic create`, and
  `epic expand` accept the short shape (status defaults to `todo`):
  `<temp-key>|<title>|<description>` (or with parent ref for `epic create`
  subtasks: `<parent-ref>|<temp-key>|<title>|<description>`). The existing
  trailing `|<status>` shape still works for non-`todo` seeds.
- Document Claude Code parallel tool-call safety for Trekoon workflows: keep
  parallel Bash reads safe, allow atomic task and subtask claims, and serialize
  `task done` plus other status-changing commands after reading current state.

## 0.4.4

### Changed

- Serve board static assets directly from the running Trekoon package. Global
  installs serve global package assets to every repo opened with `trekoon
  board open`; no `.trekoon/board` runtime copy is created or refreshed.
- Resolve the board asset root once per `trekoon board open` via a new
  `resolveBoardAssetRoot` helper (CLI override, then `TREKOON_BOARD_ASSET_ROOT`
  env, then running package) and thread that path into `startBoardServer` so
  CLI machine output and the server agree on a single asset root and `source`.
- `trekoon init` no longer touches board assets. The `Board assets:` and
  `Board runtime root:` human lines and the `board` field in machine output are
  gone. Storage bootstrap and `.trekoon/.gitignore` behavior is unchanged.
- Built `dist` artifacts now include `package.json` and the board asset bundle
  beside `dist/index.js`, so the bundled CLI can resolve its version and board
  assets when deployed from `bun run build` output.

### Removed

- Retire `trekoon board update`. The subcommand now returns
  `invalid_subcommand` with usage `Usage: trekoon board <open>`. Board assets
  ship with the Trekoon install and do not need a separate refresh.
- Drop repo-storage board path fields (`boardDir`, `boardEntryFile`,
  `boardManifestFile`) and the matching helpers from the `StoragePaths` API.
- Drop the internal `BoardInstallError`, `BoardInstallResult`,
  `BoardAssetManifest`, `BoardAssetPaths`, `BoardInstallAction`,
  `EnsureBoardInstalledOptions`, and `BOARD_ASSET_CONTRACT_VERSION` types.
  `BoardAssetError` is now the only board error class.

### Fixed

- WAL watcher now publishes the derived parent epic delta when an external
  task write changes only derived fields (status rollups, dependency-driven
  state) without bumping the parent row version, so board clients see the
  parent epic update without reloading.
- WAL watcher change detection compares derived record fingerprints for
  tasks, subtasks, and summary rows instead of raw JSON, so updates to
  dependency edges and search text reach board clients even when the row's
  stored fields are unchanged.

### Migration note

- Existing ignored `.trekoon/board` directories are left untouched on disk.
  Current Trekoon versions do not read, refresh, or delete those copied assets.

## 0.4.3

### Added

- Add Codex as a supported Trekoon skill install target via
  `trekoon skills install --link --editor codex` and global skill installs.
- Add universal harness guidance to the Trekoon skill for local progress
  displays, subagent-preferred lane execution, structured questions, review
  agents, and Trekoon evidence recording across Codex, Claude Code, OpenCode,
  Pi, and similar harnesses.
- Clarify direct agent guidance: when executing an epic, use subagents by
  default for meaningful work that can run independently, while keeping small
  or tightly coupled tasks in the parent agent.
- Compact Trekoon skill references around explicit load rules, detailed
  planning handoff, direct execution runbooks, and lazy sync/status/team
  guidance to reduce agent context usage without weakening workflows.
- Strengthen planning guidance to prefer one-shot epic creation for known graphs
  and document efficient `--append` patterns for epic, task, and subtask notes.

### Changed

- Harden board live updates with version-based `If-Match`, cookie-only SSE
  auth, backpressure-safe snapshots, and reconnect cleanup.
- Scope sync conflict resolution to the active worktree and branch, including
  large cascade cleanup.

### Fixed

- Prevent duplicate WAL publishes, stale live-update notices, stale retry IDs,
  and leaked board tokens in API or SSE URLs.
- Keep external CLI changes visible when they land during board-originated WAL
  suppression, while still avoiding duplicate route-published deltas.
- Tighten daemon safety around socket permissions, cwd scope, busy connections,
  post-write errors, and borrowed database handles.
- Preserve migration root errors when rollback also fails, with the rollback
  failure attached as the cause.

## 0.4.2

### Experimental

- Add `trekoon serve`, an opt-in daemon that serves CLI calls over a
  Unix-domain socket and reuses the open SQLite connection. Enable it with
  `TREKOON_DAEMON=1` or `--daemon`; normal one-shot CLI behavior stays the
  default. The socket is owner-only (`0o600`) in an owner-only `.trekoon`
  directory (`0o700`).

### Added

- Add atomic `task claim` and `subtask claim` commands for parallel agents.
  Claims set `status=in_progress` and `owner` with SQL compare-and-swap, so
  only one caller wins a race.
- Add live board updates through `/api/snapshot/stream`. Board tabs now receive
  updates from other tabs, shells, and worktrees without polling.
- Add `If-Match` support to board PATCH routes. Stale writes return `409`
  with current version metadata; clients that omit the header still work.
- Add `trekoon migrate backup [--retain <n>]` for read-only SQLite snapshots
  before migration recovery.
- Add a canonical machine-visible error-code registry in the machine contract
  docs.

### Changed

- Auth-gate board HTML. Unauthenticated requests no longer receive the board
  token or inline snapshot, and `board open` redacts tokens unless
  `--reveal-token` is passed.
- Make `task done` a single atomic transition to `done`, with one
  `task.updated` event and the same dependency gating used by claim/update.
- Scope sync conflicts by worktree and branch so resolving a conflict in one
  worktree does not hide a peer's conflict.
- Prefer the active epic in `suggest` without loading every epic, and fall back
  to the most recently updated todo epic.
- Move the Trekoon skill into a smaller router with deeper execution,
  planning, sync, and status-machine references.

### Fixed

- Preserve board modal state, drag feedback, form values, focus trapping, and
  done-grace visibility across rerenders and long-open sessions.
- Keep optimistic board rollback local to the failed mutation so unrelated
  live updates survive failed writes.
- Prevent dependency bypasses in `task claim`, `subtask claim`,
  `task update --append --status`, and atomic `task done`.
- Make sync pulls and cascade/delete replay safer on large histories, deleted
  local rows, and descendant delete conflicts.
- Bound daemon and board resource use: daemon request buffers, database and git
  caches, SSE backpressure, and idempotency-key pruning no longer grow without
  limits.
- Redact more secret shapes from CLI, board, and daemon error output.

## 0.4.1

### Fixed

- Board task modal now stays closed unless explicitly opened. Previously the
  modal opened on any task selection, so changing a task's status, switching
  epics, or restoring `selectedTaskId` from persisted state could pop the
  modal open unintentionally. A new `taskModalOpen` flag in the board store
  gates modal visibility independently of `selectedTaskId`.
- `closeTask`, `selectEpic`, `showEpics`, `showBoard`, and inline status
  changes now reset `taskModalOpen` to `false`, so the modal closes when the
  user navigates away or mutates a task in place.
- `shouldUseTaskModal` and the legacy boot loop check `taskModalOpen` before
  rendering the task and subtask modals, preventing stale modal state from
  bleeding across view changes.

### Added

- `taskModalOpen` field on the derived board state, persisted through
  `reconcileBoardState` and initialized to `false` on store creation.
- Tests covering task modal visibility (`tests/board/task-modal-visibility.test.ts`)
  and store state persistence for the new flag (`tests/board/store-state.test.ts`).

## 0.4.0

### Changed

- `--path` on `epic export` now distinguishes files from directories: a path
  with a file extension (e.g. `docs/plan.md`) writes that exact file; a path
  without an extension (e.g. `docs/plans`) places the default-named file inside
  that directory. Previously bare directory paths were treated as file names.
- Documentation and CLI help updated to reflect the file-vs-directory `--path`
  semantics with clearer examples.

### Fixed

- `epic export` to an unwritable path (read-only filesystem, permission denied)
  now returns a structured `permission_denied` error instead of a generic
  "Unexpected epic command failure". `EISDIR` returns `invalid_path`.

## 0.3.9

### Added

- `trekoon epic export <epic-id>` writes a Markdown snapshot of an epic
  including tasks, subtasks, dependencies, external node stubs, and warnings.
  Default output path is `<worktree-root>/plans/<slugified-title>.md`.
  `--path` accepts a custom relative or absolute path. `--overwrite` resaves
  when the file already exists. The Markdown is a point-in-time artifact; the
  database remains the source of truth.
- Format-agnostic export bundle (`src/export/types.ts`,
  `src/export/build-epic-export-bundle.ts`) that classifies internal and
  cross-epic dependencies, resolves external node stubs, and produces stable
  ordering with schema versioning.
- Markdown renderer (`src/export/render-markdown.ts`) with context-aware
  escaping for table cells, headings, inline text, and multiline descriptions.
  ID-based task anchors prevent collisions from duplicate titles.
- Atomic file writes (`src/export/write.ts`) using `O_CREAT | O_EXCL` for
  create-only semantics and temp-file rename for overwrites.
- Export tests covering bundle shape, dependency classification, Markdown
  escaping for special characters, write safety, and overwrite behavior.

## 0.3.8

### Added

- Cookie-based board auth. `board open` bootstraps a session through an
  HttpOnly cookie plus inline snapshot data, so the URLs Trekoon prints stay
  stable and shareable without leaking tokens.
- Database migration v10 (base schema v3): a composite
  `(state, created_at)` index on `board_idempotency_keys` to keep retention
  pruning cheap as history grows.

### Changed

- Board snapshot builders are shared between full and delta responses, and
  owner fields round-trip consistently through both. Blank owner updates
  are now explicit clears instead of no-ops.
- Dependency mutation events carry canonical edge identities for add and
  remove, so conflict detection matches on stable IDs across branches.
  Write transactions reuse a prepared git context instead of re-resolving
  metadata on every call.
- Sync pull keeps metadata fields in merge payloads for downstream
  consumers but ignores them during conflict detection, since they're
  transport-only.
- Board idempotency keys are pruned before replay checks so stale entries
  don't confuse the dependency replay path.

### Fixed

- Board session tokens no longer live in browser storage. Sessions come
  from the server's bootstrap payload and ride along as HttpOnly cookies.
- The optimistic mutation queue now resets when an update throws, so failed
  mutations surface their error instead of stranding the board in a
  mutating state.
- Dependency delete conflicts no longer fire when the local row is already
  gone, and stale remote deletes against a missing local row count as
  agreement rather than conflict. Cascade deletes stop producing false
  sync failures.
- Snapshot normalization drops tasks and subtasks with missing or invalid
  identifiers instead of inventing UUIDs for them, so replayed deltas can't
  introduce bad links.
- Updated failing tests that expected migration version 9.

### Trekoon skill rewrite (`.agents/skills/trekoon/`)

The bundled skill was substantially rewritten to treat Trekoon as a real
execution harness with mode contracts, not just a CLI reference.

- **Broader trigger guidance in `SKILL.md`.** The skill applies whenever the
  user wants tracked planning or tracked implementation work in Trekoon,
  even if they don't say "Trekoon" by name. Generic untracked coding is
  explicitly out of scope.
- **Operating contract and mode completion rules.** `trekoon plan`, `trekoon
  <id>`, `trekoon <id> execute`, and `trekoon <id> team execute` each have
  explicit stop conditions. Execute mode is complete only when the epic is
  `done`, all remaining work is blocked with recorded reasons, or real user
  input is required to continue. Orient mode is complete only when the user
  has current state, ready work, blockers, and a suggested next command.
- **Command router table** mapping command shape to mode, required reference
  read, and completion target. Agents pick the mode first, then load the
  minimum reference needed.
- **Planning preflight and pre-plan synthesis** in both `SKILL.md` and
  `reference/planning.md`. Agents must harvest existing brainstorming,
  research, prior decisions, constraints, affected subsystems, and
  verification expectations into a short internal brief before creating the
  epic graph. Planning should build on prior thinking, not restart
  discovery.
- **Research-aware planning rules** in `reference/planning.md`. Task and
  subtask descriptions should carry forward concrete patterns, file paths,
  APIs, and constraints that were already discovered. Existing Trekoon
  items should be expanded instead of duplicated into parallel tracking
  state.
- **Clarification tool rule.** When planning or execution needs user input,
  route through the harness's interactive question tool (`question` in
  OpenCode, `AskUserQuestion` in Claude Code) with narrow, decision-shaping
  questions instead of burying questions in narration.
- **Anti-stall rules.** Don't stop after `session`, `suggest`, or
  `epic progress` when a clear next action exists. After each `task done`,
  inspect `unblocked` and `next` and move immediately. Ask the user only
  when work is genuinely blocked by ambiguity, approval, or missing
  external access.
- **Execution mode selection** table picking the lightest shape (single
  agent, orchestrated sub-agents, or Agent Teams) that will still move the
  work forward, plus a **delegation policy** that prefers one sub-agent per
  lane over one per tiny task.
- **Subtask status discipline.** New subsection in `SKILL.md` mirroring
  task-state patterns on subtasks, with an explicit rule to treat the
  open-subtask warning from `task done` as a real prompt rather than
  noise.
- **Plan handoff requirement** in `reference/planning.md`. Planning must
  reference the actual Trekoon epic and first execution wave. Prose-only
  designs are not a valid handoff.
- **Capability-based tool guidance** in `SKILL.md` replacing the previous
  harness-specific tool tables. The skill now tells agents to inspect their
  available tool list and select by capability (file search, symbol
  navigation, shell) instead of naming Claude Code or OpenCode tools
  directly.
- **Git and PR defaults flipped across the skill and both execution
  references.** Agents no longer commit after every edit, create branches,
  merge to main, or remove worktrees automatically. Those actions only
  happen when the user explicitly asks and the harness policy allows it.
  The `execution-with-team.md` commit-format block is removed.
- **Cleanup steps in `reference/execution.md` and
  `reference/execution-with-team.md`** run after verification is complete,
  without implying a commit or merge is required for the loop to finish.
  Auto "create a branch", "merge to main", and "remove worktree" steps are
  removed.
- **Reporting expectations standardized** on files changed, verification
  results, and blockers in sub-agent prompts across both execution
  references.
- **Manual verification wording in `reference/execution.md`** now
  acknowledges environment constraints (no real credentials, no safe
  external access) while still requiring the gap to be recorded.

## 0.3.7

### Added

- Durable board idempotency storage for subtask/dependency create and delete
  mutations, plus request timeouts and retry affordances in the board client.
- Database migration v9 for board idempotency records and migration v8 sync
  scaling indexes for branch cursor scans and conflict lookups.

### Changed

- Board mutation routes now return targeted `snapshotDelta` payloads instead of
  rebuilding full mutation snapshots, while preserving fresh replay data for
  idempotent responses.
- Board snapshots and client state normalization now carry richer dependency
  metadata (`blockedBy`, `blocks`, nested task subtasks, owner support) and can
  merge partial snapshot deltas after optimistic mutations.
- Sync pull now processes incoming events in batches, scans local history in
  chunks, supports nullable task/subtask owners, and resolves large `sync
  resolve --all` sets incrementally.

### Fixed

- Board retries for timed-out or failed create/delete mutations now safely reuse
  stable client request IDs and remove optimistic ghost rows when canonical
  server deltas arrive.
- Task/subtask deletions now emit and replay dependency-removal events so board
  state and sync conflict resolution stay consistent for cascade deletes.
- Remote delete conflicts now account for local edits on child subtasks and
  touching dependencies, preventing partial delete application during sync.

## 0.3.6

### Added

- `trekoon init` auto-creates a `.gitignore` inside `.trekoon/` when running in
  a git repository, ensuring storage contents (SQLite DB, board assets) are
  gitignored by default. Reports `created`, `already_exists`, or `skipped` in
  both human and structured output. No action needed from users — the tool
  manages its own ignore rules.

## 0.3.5

### Added

- `sync resolve --all` batch-resolves all pending conflicts in one command.
  Optional `--entity <id>` and `--field <name>` filters narrow the batch.
  `--dry-run` previews without mutation. In human mode, `--use theirs` prompts
  for confirmation before execution; toon mode resolves directly.
- `sync resolve --use theirs` now applies delete conflicts by removing the
  target entity when the incoming change is a delete.
- Agent guidance in SKILL.md: why conflicts happen, decision framework for
  choosing ours vs theirs, and batch resolve command patterns.

### Changed

- Documentation, CLI help, and quickstart text now match final sync resolve
  behavior: single-conflict human prompts only apply to `--use theirs`, while
  batch `sync resolve --all --use theirs` uses a count-only confirmation.
- Machine-contract docs now describe explicit `sync.resolve` error contracts for
  `cancelled`, `already_resolved`, `no_matching_conflicts`,
  `conflict_set_changed`, and hardened domain failures
  (`unsupported_entity_kind`, `disallowed_field`, `row_not_found`).
- AGENTS.md removes the embedded atomic commit policy; automatic atomic commits
  remain handled by the editor/agent environment.

### Notes

- Version `0.3.5` is now finalized; this entry reflects its complete change set.

## 0.3.4

### Added

- `sync resolve --dry-run` previews what a resolution would write without
  touching the database, showing ours/theirs values and the intended outcome.
- Confirmation prompt for `sync resolve --use theirs` in human mode. Shows the
  field, current value, and incoming value before overwriting. 30-second timeout
  that defaults to rejection. Toon mode skips the prompt.
- Automatic pruning of resolved conflicts (default retention: 30 days) with
  dry-run support.
- Database migration v7: lookup indexes on dependencies, owner columns, and
  sync conflict resolution fields.
- Documentation for conflict resolution semantics, the shared-database model,
  and a step-by-step pre-merge sync workflow.

### Changed

- Documentation rewritten across all docs files, CLI help strings, and the
  `trekoon quickstart` output. Trimmed quickstart from 286 to 155 lines,
  removed board UI architecture from the command reference, consolidated
  duplicated sections into cross-references.
- Local skill install now copies files into `.agents/skills/trekoon/` instead
  of symlinking, so the skill can be committed to git and shared with the team.
  Global installs stay symlink-based. `skills update` migrates legacy symlinks
  automatically.
- Batch task and subtask creation now handles large batches (1000+ items)
  without hitting SQLite variable limits.
- Cascade blocker detection and dependency edge lookups run in a single query
  instead of per-row loops.

### Fixed

- `session` no longer prunes events or conflicts as a side effect. Pruning
  metrics are reported without mutation.

## 0.3.3

### Added

- Global skill installation with `trekoon skills install -g|--global`. Creates
  a global anchor at `~/.agents/skills/trekoon` and per-editor links under
  `~/.claude/skills/`, `~/.config/opencode/skills/`, and `~/.pi/skills/`.
- Short flag parsing (`-g`, `-h`, etc.) alongside long flags.
- `trekoon update` as a top-level alias for `trekoon skills update`.

### Changed

- Skill install now creates symlinks to the bundled source instead of copying
  files, so both local and global installs always match the installed CLI
  version without manual refresh.
- `skills update` probes and repairs both global and local symlinks, reporting
  per-entry status (`ok`, `repointed`, `created`, `migrated`, `skipped`).
- Symlink targets resolve correctly on macOS when OS-level path symlinks remap
  segments (e.g., `/var` to `/private/var`).
- Board status filter constant shared across components instead of duplicated.
- Reference guide filename corrected from `execution-teams.md` to
  `execution-with-team.md`.
- Updated package dependency versions.

### Fixed

- Symlink comparison no longer produces false mismatches when OS-level path
  remapping causes different prefixes.
- Broken symlinks are detected and replaced during install and update
  (previously dangling links were invisible to the check).
- Self-reference guard prevents circular symlinks when running `skills install`
  from within the Trekoon package directory.

## 0.3.2

### Added

- Board status filtering: toggle visibility of todo, blocked, in_progress, and
  done items with filter pills showing per-status counts.
- Drag-and-drop validation styles in the board workspace.
- Planning reference guide (`reference/planning.md`) covering decomposition,
  writing standards, dependency modeling, and validation.
- Execution reference guide (`reference/execution.md`) covering graph building,
  lane dispatch, task done orchestration, and verification.
- Agent Teams execution guide (`reference/execution-with-team.md`) for
  multi-agent coordination with TeamCreate/SendMessage.
- Machine contract specification (`docs/machine-contracts.md`).
- Epic lifecycle rule: agents must mark epics `in_progress` at execution start
  and `done` at cleanup.

### Changed

- SKILL.md now references external planning/execution guides instead of
  inlining the methodology.
- Epics transition to `in_progress` at execution start (before dispatching
  work), not only during cleanup. Prevents epics from staying `todo` when
  execution is interrupted.
- Plan output now requires full UUIDs in summary tables. Temp-keys are
  prohibited in user-facing output since they're ephemeral and not stored.
- Skills install/update auto-resolves symlink conflicts and replaces non-link
  directories instead of failing.
- Documentation expanded with board workflows, skill invocation syntax, and
  status machine guidance.

### Fixed

- Epics no longer get stuck in `todo` when execution is interrupted before
  reaching cleanup.
- Skills install no longer fails when a non-symlink directory exists at the
  target path.

## 0.3.1

### Added

- `trekoon suggest` command: priority-ranked next-action recommendations based
  on recovery state, sync status, readiness, and epic progress.
- `trekoon epic progress <id>`: status counts, readiness summary, and next
  candidate for an epic.
- `trekoon session --epic <id>`: scope session readiness to a specific epic.
- `--compact` flag: strips contract metadata from TOON/JSON envelopes.
- `--owner` field on tasks and subtasks (`update --owner <name>`). Migration
  0006 adds the owner column.
- Status machine enforcing `todo -> in_progress -> done`, `in_progress ->
  blocked`, `blocked -> in_progress|todo`, and `done -> in_progress`.
- `task done` auto-transitions through `in_progress` when current status is
  `todo` or `blocked`.
- `task done` reports newly unblocked downstream tasks and warns about
  incomplete subtasks.

### Changed

- `in-progress` (hyphenated) is no longer accepted. Canonical status is
  `in_progress`.

### Fixed

- `task done` from `todo` or `blocked` no longer rejected by the status
  machine.
- `suggest` no longer recommends invalid transitions like `todo -> done`;
  suggests valid intermediate steps instead.

## 0.3.0

### Added

- Copy-to-clipboard for epic IDs in the workspace header and epic rows, with
  auto-dismiss toast feedback.
- npm package metadata for registry publishing.

### Changed

- Board runtime is fully self-contained: locally hosted CSS, fonts, and vanilla
  JS with no CDN dependencies. Works offline after initial asset copy.
- README clarified that Bun is required as runtime even with npm global install.

### Fixed

- Copy feedback timer properly clears and resets state on dismiss.
- Board mutation queue respects creation ordering.

## 0.2.9

### Added

- Board top bar with epic/board navigation, global search, theme toggle, and
  storage-state info.
- Task inspector modal for inline editing, dependency management, subtask
  creation, and compact-screen focus.
- Subtask editor modal and destructive-action confirmation dialog.
- URL hash syncing: selected epic/task, search, view mode, and screen state
  are preserved across refresh, back/forward, and deep links.
- `PATCH /api/epics/:id/cascade` board API endpoint for atomic epic-wide status
  cascades.

### Changed

- Board frontend rewritten with a zero-dependency component runtime, delegated
  DOM events, and locally bundled CSS/fonts.
- Board mutations serialized through a client-side queue with optimistic
  updates and rollback on failure.
- Board workspace supports epic switching, status editing, bulk task status
  updates, notes panel, and kanban/rows views.
- Board API errors include request-scoped context. `.woff2` fonts served with
  correct MIME type.

### Fixed

- Epic status cascades stay atomic when dependency blockers prevent completion.
- Board state (search input, selected task/epic, URL history) stays in sync
  after refresh, deep links, and popstate restores.

## 0.2.8

### Added

- Board UI: web-based interface for browsing and managing epics, tasks, and
  subtasks.
- `trekoon board open`: starts a local server and opens the board in your
  browser, with real-time sync of tracker state.
- `trekoon board start`: starts the board server without opening a browser.
- Board components for epic/task overview, workspace navigation, search, and
  status management.

### Changed

- Agent documentation updated with board workflow guidance.
- README restructured around board UI and agent onboarding.
- Bundled documentation included in package distributions.

## 0.2.7

### Added

- Descendant cascade updates: `update <id> --all --status done|todo` closes or
  reopens an entire epic or task tree in one call.

### Changed

- `subtask update <id> --all --status done|todo` is accepted for consistency
  but just updates the one subtask (no descendants to cascade).
- Help text and docs clarify the two meanings of `update --all`: bulk field
  updates on selected rows vs. descendant cascades from a positional ID.
- Documentation ships in package distributions.

### Fixed

- Cascade updates stay atomic when any descendant is blocked.

## 0.2.6

### Fixed

- Skill symlinks use relative targets instead of absolute paths, so links
  survive when the repository is moved.

### Changed

- Skill documentation matches actual install/update behavior, including
  relative targets and update-time refreshes.
- Agent workflow guidance: run `sync pull --from main` before claiming work
  when `session` reports `behind > 0`.

## 0.2.5

### Fixed

- `skills update` now auto-creates editor symlinks for editors whose config
  directories exist (`.claude/`, `.opencode/`, `.pi/`). Previously it only
  refreshed the canonical file and left editor links stale or missing.

### Changed

- `skills update` output reports concrete actions (`created`, `refreshed`,
  `skipped_conflict`, `skipped_no_editor_dir`) instead of passive state labels.

## 0.2.4

### Added

- `trekoon session`: single-call agent orientation returning diagnostics, sync
  status, next ready task with subtasks, blockers, and readiness counts.
  Replaces the five-call bootstrap sequence.
- `trekoon task done <id>`: marks a task complete and returns the next ready
  task with dependencies inline. Replaces the three-call transition sequence.

### Changed

- Agent loop updated to `session -> work -> task done -> repeat`.
- Quickstart and help text now start with `session`.

### Fixed

- Readiness data in `session` output uses the same model as task transitions.

## 0.2.3

### Fixed

- `sync status` and `sync pull` correctly handle same-branch scenarios without
  spurious conflict detection.
- Sync pull cursor advances correctly for same-branch flows.

### Added

- `sameBranch` metadata in sync status and pull summaries.

### Changed

- Sync status output is clearer.
- Documentation covers same-branch sync behavior and compact-spec escaping
  rules.

## 0.2.2

### Fixed

- Storage model reworked for linked Git worktrees: shared state anchored at the
  repository root instead of inferred per worktree.
- Sync metadata scoped correctly for worktrees, with forward migration from
  older layouts.
- Startup, init, and sync handle legacy, split, and partially migrated storage
  gracefully.

### Added

- Recovery diagnostics in `init` and shell startup showing storage location,
  recovery state, and sync bootstrap issues.
- Recovery safeguards for ambiguous legacy layouts and WAL-backed databases.

### Changed

- Documentation describes the shared-storage worktree model more clearly.
- `wipe` messaging makes repository scope and safety constraints explicit.

## 0.2.1

### Added

- Batch planning commands: `task create-many`, `subtask create-many`,
  `dep add-many`, and `epic expand`.
- One-shot epic creation with `--task`, `--subtask`, and `--dep` specs, so a
  full plan tree can be created without a pre-existing epic ID.
- `@temp-key` references for same-invocation planning: reference tasks and
  subtasks before their UUIDs exist.
- Transactional batch behavior: validation, temp-key resolution, dependency
  linking, and rollback on failure.
- `trekoon quickstart`, expanded command help, and `trekoon skills
  install|update` for project-local agent onboarding.

### Changed

- Sync pull handles batch/create event replays idempotently when rows already
  exist locally.

### Notes

- Standalone `dep add-many` resolves persisted IDs only; `@temp-key` refs are
  for same-invocation workflows like `epic expand`.
- `subtask create-many` accepts a positional task ID or `--task`; when both are
  present they must match.

## 0.2.0

### Supported CLI surface

- Local-first Bun CLI for epics, tasks, subtasks, and dependency tracking.
- Lifecycle commands: create, list, show, update, delete across all entity
  types.
- Dependency graph: `dep add`, `dep remove`, `dep list`, `dep reverse`.
- Execution helpers: `task ready` and `task next` for deterministic ordering.
- Scoped search/replace for epic, task, and subtask content.
- Machine-readable JSON/TOON output with stable command IDs and request
  metadata.
- Sync workflows for branch/worktree coordination, conflict inspection, and
  resolution.
- `skills install` and `skills update` for project-local agent setup.
- Migration and event-retention commands for operational maintenance.
