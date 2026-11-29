# Legacy code audit

Audited Trekoon 0.9.0 at `01a77e3e`. A finding qualified when a newer feature had displaced it, no supported caller reached it, or two implementations could share one path with the same behavior. Database formats, saved links, machine output and old events count as callers when a current user can still encounter them.

The 61 findings below include both removals and compatibility decisions. The audit covered the CLI launcher, every module under `src/`, the browser's HTML, JavaScript, CSS and fonts, package and build entry points, the bundled skill, tests and fixtures. Following imports from `src/index.ts` and the board's `main.js` found four unreachable source modules before cleanup. All 111 remaining TypeScript and JavaScript modules have an import path from an entry point, including type-only imports. The tables also cover unused members inside reachable modules.

The [commit index](#reviewing-the-cleanup-commits) lists each removal by component and explains which code now handles it.

## Styles, packaging and verification fixtures

| Finding | Use and disposition |
| --- | --- |
| Former shell, overview and drawer styles in `src/board/assets/styles/board.css` | Removed selectors requiring classes the current shell and components never emit. These included the v2 shell, shell top bar, epic rows, overview table, drawer and unused workspace action menu. For selectors with multiple alternatives, the live alternatives remain. |
| Unused board utilities and theme declarations | Removed unmatched layout, spacing, color, hover, focus and breakpoint utilities, the invalid unused accent-background selector, `--board-glow` and the unread ring-offset width. The scan included classes supplied by drag events, toast severity and shared render helpers. The board and reader stylesheets together lost 314 selector alternatives. |
| Inert utility classes in `helpers.js`, `Inspector.js`, `Workspace.js` and `TaskCard.js` | Removed old utility names with no effective declaration, including `font-mono`, `break-all`, `border-t`, `gap-1`, `py-0.5`, `pt-4`, `mt-1.5`, `min-h-[12rem]`, `md:items-end`, `lg:p-3.5`, two fractional white backgrounds and `focus-visible:ring-offset-2`. Task detail tests check the closed IDs disclosure and the chip's remaining styles. |
| Old reader exceptions in `styles/reading.css` | Removed the unused icon-only button rule and the disclosure exception for the retired clamped-text component. The visible preview in list rows still uses its two-line clamp. |
| `fonts/inter-latin.woff2` and its face in `styles/fonts.css` | Removed. The board uses the system font stack. No stylesheet or renderer requested Inter. Material Symbols Rounded still supplies board icons. |
| `trekker` in the TypeScript exclude list | Removed. The repository has no such directory or reference, and the compiler already limits its input to `src` and `tests`. |
| Skill installation and update tests in `tests/commands/skills.test.ts` | Replaced two copies of setup that removed the user's existing installations and could only restore symlinks. Calls that exercise global paths now launch the CLI with a temporary home. The tests still check the installed files, editor links, update alias and repeat installation. |
| Retry test in `tests/board/api-retry.test.ts` | Removed an unread error array and renamed the test to match its assertions on the failure notice and retry ID. |
| Launcher, bundled assets, installed skill and historical fixtures | Kept. The package exposes `bin/trekoon`, the build copies assets and its version manifest beside the compiled CLI, and `skills install` installs the bundled skill. Archived-event and reviewed-plan fixtures feed live tests. The Python export evaluator targets the pinned revisions documented in `docs/pilot-trial.md`. |

## Browser board

The audit started at the module script in `src/board/assets/index.html`, followed imports and checked delegated selectors against the HTML each component emits. All 27 remaining JavaScript modules are reachable from `main.js`. Paths below are relative to `src/board/assets`.

| Finding | Use and disposition |
|---|---|
| `manifest.json` and `components/assetMap.js` | Removed. Neither the loader, build, tests nor documentation used either inventory. The manifest still listed a missing `AppShell.js`. |
| `components/EpicRow.js`, `ClampedText.js` and `TaskCard.createTaskCard` | Removed. The phase-based chooser builds its own epic buttons. No component mounted the separate task-card wrapper or rendered the old disclosure. Kanban and recently completed tasks still call `renderTaskCard`. |
| `main.js` and `app.js` dual bootstrap | Removed the sentinel, dynamic import, implicit self-boot and fallback to `#app`. The HTML loads one module, which validates the runtime root and calls `bootBoard`. The store now normalizes the first snapshot once. Theme still applies before the fetch. |
| `app.js` session-token reader and `state/api.js` bearer header | Removed from the shipped board. The server exchanges the launch token for a same-origin cookie before serving authenticated HTML. The URL-state comment now describes that flow. The initial snapshot, writes and EventSource use that cookie. Address-bar cleanup remains. Custom HTML still receives the server bootstrap schema, and API clients can still use authorization headers. |
| `Inspector.createInspector` and drawer options | Removed the unmounted drawer, duplicate form-reset implementation and drawer-specific render settings. The task modal still renders the plain task surface, including edits, dependencies, subtasks and status changes. |
| Reviewed-task branch of `Inspector.renderTaskSurface` and `TaskModal` | Removed. The orchestrator routes reviewed tasks to `ReviewedDetail`, which owns revision acknowledgement, draft, disclosure and focus restoration. Review-content tests now call the renderer used by that pane. |
| `Component.preserveInput`, description helpers and compact-layout helpers | Removed the unused single-input saver, old description section/body/collapse helpers, epic count summary, compact viewport probe and the unused status argument of `renderTaskMeta`. Search retains its input node. Live editors retain `preserveFormState`, and reading panes use `renderReadingBrief`. |
| `helpers.js` modal predicates and status/button styles | The modal predicates had callers only in tests while the orchestrator repeated their conditions. The orchestrator now uses the tested predicates. Removed the unused icon-only button flag and unreachable status-label/style fallbacks. The status normalizer always returns a canonical value. |
| `runtime/delegation.js` obsolete controls | Removed handlers for absent epic filter/reset/load-more controls, navigation to the former board/drawer, and a bulk-status form which the workspace expressly omits. Removed queries for an absent action menu, duplicate confirm/cancel dispatch and epic-row key handling. Current epic controls are native buttons, so Enter and Space dispatch the same click action. |
| `actions.bulkSetStatus`, `cascadeEpicStatusInSnapshot` and browser `api.cascadeEpicStatus` | Removed this client-only chain with the bulk form. The HTTP cascade endpoint still validates the operation and publishes its events. |
| Obsolete overview selectors in `state/store.js` | Removed the old status-based active/done epic groups, grace-period clock, filters, pagination, search-scope copy, focused-row index and former `showBoard` fallback selection. The chooser displays current/planned work and the four most recent completions. Archive searches all completions. Keyboard task navigation, task filters and completed-task pagination still use live selectors. |
| Unused store accessors, normalizer hook and storage writes | Removed `setState`, duplicate state/snapshot getters, four selector getters, the unused public notify method and a normalizer option passed only by the old boot path. Stopped saving stale screen, search, task-selection and old overview preferences. URL state owns navigation. Stored view, task filter, notes, task pagination and current/previous epic IDs are still read. |
| Duplicate selectors and workspace fallback data | Removed the second task-selection lookup, repeated task-group sorting, fallback slices of the old task list, unused render props and unused derived search text fields. The store provides active lanes in their displayed order and the completed-task slice. The workspace still uses the independent task filter preferences and current selection. |
| Redundant snapshot work in `state/utils.js` and `state/actions.js` | Removed an intermediate epic search index overwritten by the full index, unused client-side dependency record ID arrays and a second clone for each optimistic edit. The serial queue clones the input before applying the mutation. The canonical wire format and entity-ID relationships used in detail views are preserved. |
| `state/api.js` duplicated PATCH builders | Epic, task and subtask edits now share one request builder. Tests were the only callers of an explicit version override; they now exercise version lookup on the live snapshot. Removed unused `entityKind` and `entityId` queue entries. Version lookup still occurs when a queued edit starts. |
| Overlay scroll-lock depth in `app.js` | Removed the counter. Only the transition from zero open overlays to one calls lock, and only closing the last overlay calls unlock. Nested dialogs still trap focus and retain scroll lock. |
| Direct store access, old input formats and SSE recovery | Kept. Components, routing and the mutation queue read and write `model.store`. Normalization still accepts earlier snapshot shapes, status spellings, missing versions and older stored current-epic preferences. Full SSE snapshots recover missed deltas. Unversioned creates/deletes still need rollback without an If-Match version. |

## CLI, runtime and board server

Reviewed the executable entry, root dispatch, all command groups, output formats and server modules. Compared symbols against source and tests, checked identical function bodies and followed the history of retired commands, startup navigation and the WAL event cursor.

| Finding | Caller or evidence | Decision |
| --- | --- | --- |
| Daemon-era `redactStack` in `commands/error-utils.ts`. `CommandHandler` in `runtime/command-types.ts` | No references in source, tests, docs or bundled skill. The daemon spike was removed in `d70d7ba8`. Active error paths use `redactSensitive` and `safeErrorMessage`. Command functions take a context directly. | Removed both unused declarations. |
| Root dispatch in `runtime/cli-shell.ts` | A name list rejected unknown commands before a second switch dispatched exactly the same names. The switch’s `unhandled_command` branch was unreachable. | Replaced both lists with one ordered handler map. Unknown-command output keeps the same names and order. The published error-code registry retains the earlier code for consumers. |
| Entity search and option handling in `commands/epic.ts`, `task.ts`, `subtask.ts` and `sync.ts` | Three search commands separately validated the same fields, rendered matches and constructed the same result envelope. Four command groups copied unknown-option suggestions. Entity lists copied missing-value, extra-positional, CSV parsing and status ordering. | Removed the copies. The callers use `commands/search.ts`, `error-utils.ts`, `arg-parser.ts` and `task-readiness.ts`. Each search still uses its own domain scope. |
| Plan import and sync payload guards in `commands/epic-from-file.ts` and `sync/service.ts` | Both readers accepted exactly non-null objects other than arrays. | Shared the guard in `domain/validation.ts`. Each reader still validates its own payload fields. |
| Session sync queries in `commands/sync-helpers.ts` | Session and sync status both read the same worktree cursor and count the current branch’s events. Their pending-conflict queries have different scopes. | Shared `loadCursor` and `countAhead` from `sync/service.ts`. Kept the session’s repository-wide pending count and sync status’s worktree/branch count. |
| Startup epic reporting in `commands/board.ts` | Since `0356c452`, `startBoardServer` always sets `initialEpicId` to null and the browser chooses the opening view. A mock was the only producer of a non-null ID. | Removed the unreachable “Opening epic” message and replaced the mock-only path with an assertion on the actual token URL passed to the browser. Kept the null machine field, manual fallback URL and bookmark handling. |
| Board asset responses in `board/server.ts` | A missing asset and a request for the index ran identical authorization, bootstrap and response code. `readAssetPath` already normalizes the root URL. Redirect locations always start with a slash. The open database already holds the resolved storage paths. | Reused one HTML response, the existing path resolution and the actual redirect location. Kept the fallback and 500 response when assets are missing. |
| Mutation response helpers and snapshot selection in `board/routes.ts` | `buildMutationDeltaResponse` had no callers after responses started publishing SSE deltas. The remaining wrappers passed an unused domain argument and duplicated the publish-and-respond sequence. Routes also copied the snapshot selection type and aliased its builder. | Removed the unused helper and arguments. Routes call the snapshot builder directly and publish each successful change once. |
| Record IDs, dependency request fingerprints, cookie reads and event type in `board/{routes,wal-watcher,snapshot,server,event-bus}.ts` | Route replay and WAL reconciliation had identical ID readers. Dependency add/delete fingerprinted the same endpoints. API and HTML auth parsed the same cookie. The event bus alias represented its sole event type. | Shared each implementation. The fingerprint format, auth modes, replay data and event payloads are unchanged. |
| Write-only `lastSnapshotStale` flag in `board/wal-watcher.ts` | The event cursor and fallback assigned the flag, but no code read it. Fallback already compares the last full snapshot with live data. | Removed the flag and its assignments. Preserved cursor advancement after a successful publish. |
| Repeated migration branches in `commands/skills.ts` | Install removed symlinks and unexpected files identically. Update mapped all non-symlinks to the same legacy state. A wrapper repeated the existing “not installed” case in `repairSymlink`. | Removed the redundant branches. Kept conversion of old symlinks and directories, stale-link repair and skip-on-absent behavior. |
| Unread command test bindings in `tests/commands/{migrate,skills}.test.ts` | Unused migration imports, `existsSync` and an unused install result projection had no assertion or side effects. | Removed those bindings. The install still runs and its result is asserted. |
| Old CLI entry points and machine fields in `runtime/cli-shell.ts`, `commands/{epic,quickstart,board}.ts` | `update` calls `skills update`. Old `--compact` and `epic expand` invocations receive migration guidance. Scripts can consume `bootstrapLegacy`, `acceptedAliases` and `initialEpicId`. | Kept the alias, actionable errors and output keys. |
| Archived tasks, cycles and older status spelling in `commands/{task,task-readiness,session,epic}.ts` and `board/{progress,snapshot}.ts` | Scoped briefs, readiness, progress, dependency waves and session commands inspect saved epics with no pilot. Wave calculation must still terminate on stored cyclic graphs. Snapshot summaries count the documented pre-0.4 `in-progress` spelling. | Kept the read paths. Global scheduling still selects reviewed work. CLI creation requires a pilot, while the graph builder’s result type also supports older fixture graphs. |
| Storage recovery in `commands/{init,migrate,sync}.ts` and `runtime/cli-shell.ts` | Existing worktrees can contain old database locations and migration histories. Bootstrap and sync return recovery diagnostics for those states. | Kept recognition, recovery guidance, backup and migration handling. |
| Full snapshot and older events in `board/wal-watcher.ts` | An empty or pruned cursor, unreadable payload or unknown operation triggers full reconciliation. Events without parent IDs use a domain lookup. Tests compare optimized and full payloads and exercise failure recovery. | Kept both readers, the parity-test switch, and the full snapshot baseline. |
| Cookie and header auth in `board/{server,routes}.ts` | The shipped browser uses a same-origin session cookie. API clients can supply either supported header. The asset-root override can serve custom JS that reads the authenticated HTML bootstrap. | Kept independent server auth paths and the custom asset bootstrap schema. |

## Domain, storage, sync, planning, pilot and export

The review traced TypeScript declarations and class methods through production and test callers, checked compiler diagnostics for unused locals and parameters, and followed older event, database and plan formats through their readers.

| Finding | Use and disposition |
|---|---|
| `src/storage/types.ts` (`MutableRow`, `MigrationRecord`, `TrekoonStorageConfig`), `MutationOperation` in `src/domain/mutation-operations.ts` | Removed. No module or test referenced these types. Mutation writers and sync still use `ENTITY_OPERATIONS`. |
| `src/domain/tracker-domain.ts` (`getDependency`, `parseNodeKind`) | Removed. No caller. The board builds dependency deltas with batched lookups. Dependency operations still resolve node kinds from stored tasks and subtasks. |
| `TrackerDomain.collectSearchMatches`, `#resolveDependencyBatchSpec`, `#resolveEpicExpandSubtaskSpecs`, `#resolveEpicExpandDependencySpecs`, `#collectDependencyBatchIssues` | Removed five forwarding methods left after search and batch validation moved into separate modules. The three scoped searches and the graph expansion and dependency batch paths now call those functions directly. |
| Nonempty field checks, owner normalization, dependency node kind lookup in `src/domain` | Consolidated the copies used by graph validation, cascades, individual mutations and conditional board updates. The same domain errors, task-first lookup order and owner clearing behavior still apply. Shared validators live in `validation.ts` and `batch-validation.ts`. |
| Standalone `MutationService.createEpic` | Only tests used it to seed ordinary epics after CLI creation switched to reviewed graphs. Removed its duplicate transaction and event-emission implementation. The method now calls `createEpicGraph` with empty child lists so the many existing fixture callers still produce the canonical creation event. |
| `pendingConversationQuestions` in `domain/conversation.ts` | Only tests used this projection after check-in switched to `boardInbox`. Removed it. Tests now assert the returned questions and whether each reached the addressed recipient or the lead after reassignment. |
| `required` in `pilot/actions.ts` and `text` in `pilot/review.ts` | Both trimmed meaningful strings and returned the same error. Assignment, messages and review now use one `requiredText` check in `pilot/submission.ts`. |
| `resolveLegacyWorktreeStorageDir` in `storage/path.ts` | Only `resolveLegacyWorktreeDatabaseFile` used this intermediate path. Inlined the directory calculation. Recovery still checks the identical database location. |
| `pruneResolvedConflicts` and its options, summary and default in `storage/events-retention.ts` | Removed. The session command stopped deleting conflicts and no CLI or board operation called the function. Its two direct unit tests and their private fixture were its only consumers. Explicit event pruning, conflict resolution and session's read-only regression test remain. |
| `readMigrationVersionMarker`, bare-integer parser and `WriteMarkerResult` in `storage/migrations.ts` | Removed the test-only accessor. The marker test reads the actual sidecar. An old integer always forced a schema probe and rewrite, which the existing untrusted-marker path also performs. Both marker writers already excluded in-memory databases, so rollback now uses the write result directly to clear a stale marker. Tests cover old integer markers, backup restores and failed rollback marker writes. |
| `queryBranchEventsSince` in `sync/branch-db.ts` | Removed the unused wrapper and unused implicit limit. Both pull loops pass their batch size explicitly to `queryBranchEventsSinceBatch`. |
| `hasLocalDependencyRemovalForIdentity`, `hasLocalDependencyEditsForIdentity` and the `sourceBranch` parameter of `entityFieldConflict` in `sync/service.ts` | The removal lookup and parameter had no reads. The second lookup repeated the latest-operation query's branch and edge filter. The one remaining query distinguishes no history, a removal and an edit. Stored event operations are non-null. |
| `ExportExternalNode`, `ExportWarning`, `DependencyRecord` imports in `export/render-markdown.ts` and `export/types.ts` | Removed three unused type imports. The types themselves still describe data used elsewhere. |
| Unused declarations in `tests/storage/concurrency.test.ts` and `tests/sync/event-ordering.test.ts` | Removed the unused `writerResults` local and unread result member, uncalled serial `runSession` runner and uncalled `insertEventViaContext` helper. The tests exercise interleaved writers, real transactions and ordered events directly. |
| Old SQLite schemas and worktree-local databases | Kept migration steps, name and column backfills, rollback support and `inspectWorktreeDatabaseState`. Database open, migration commands and session diagnostics need these for existing installations, backups and conflicting worktree databases. |
| Old sync operations and conflict history | Kept `applyEntityFields` support for persisted `upsert` events. The sync integration fixtures replay these events. Kept `entityFieldConflictHistoryWalk` because dependency identity includes both endpoint IDs and kinds, and non-identifier payload keys require JS-side comparison. |
| Archived tracker records and unenrolled epics | Kept the old-status transition in `validateStatusTransition`, the optional pilot overview and ordinary-epic projection. Board and export still read unenrolled records. Existing owners can bring custom statuses forward, and pilot guards must recognize dependency edges touching reviewed items. |
| Cache reset and inspection hooks | Kept `clearStoragePathCache`, `clearGitContextCache`, `gitContextCacheSize`, `clearWorktreeInspectionCache` and `__resetIdempotencyPruneThrottleForTests`. Startup, worktree recovery and throttle tests use them to isolate process-level state and verify cache behavior. |

## Verification

| Check | Result |
| --- | --- |
| Complete Bun suite | Baseline: 986 passed. After cleanup: 971 passed across 100 files, with zero failures. The 15 fewer cases covered retired private selectors, actions, redundant token variants, conflict pruning, a marker accessor and a startup branch only a mock could produce. Current chooser, navigation, API and migration tests exercise their replacements. |
| CLI comparison | Ran 46 invocations against the same seeded database in human, default JSON, explicit JSON and TOON modes. Exit status, stdout and stderr matched the baseline in all 184 comparisons. |
| Chrome board journeys | At 1280 px and 390 px, exercised epic search, theme switching, board tools, list view, an archived task and subtask edit, posting a comment, reviewed task details and reload from a deep link. All 20 checkpoints matched the baseline measurements. At each checkpoint, applying the old stylesheets to the rendered DOM also produced the same sampled layout, typography, colors and pseudo-element styles. |
| Build and distribution | TypeScript passed with unused locals, unused parameters and unreachable code checks enabled. The production build and browser bundle passed. The CLI reported version 0.9.0 from the compiled file and from an extracted package with only production dependencies installed. The packaged launcher passed the installed-workflow integration test. |
| Historical export evaluator | Both Python unit tests passed. They cover the evaluator's handling of escaped pipes, HTML entities, split cells and missing rows. |

## Reviewing the cleanup commits

Each entry identifies one change on top of `01a77e3e`. Use `git show <commit>` to see the removal alongside its callers and test edits. The findings above explain which compatibility paths remain.

### CLI and runtime

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `9667140c3` | Skills tests — isolate global installs in a temporary home | The global install and update tests used to remove and restore entries under the real home directory. Run those invocations through the CLI with a temporary home and drop the unused install-result projection. |
| `3a5cdb5b9` | CLI types — remove the unused CommandHandler interface | No command implements the object-shaped interface. The shell invokes functions that accept CliContext directly. |
| `716ff9437` | CLI dispatch — remove the duplicate root-command list | The ordered handler map supplies both dispatch and the names returned for an unknown command. Reserve the former unhandled_command code in the published contract. |
| `9b55561d4` | CLI errors — remove the daemon-era redactStack helper | No command imports the stack helper. The active error paths still call redactSensitive and safeErrorMessage. |
| `4c765fb39` | Task CLI — remove duplicate search and list helpers | Task search delegates to the shared command while retaining its task scope. Task list and readiness use the same status priority. |
| `d2fb88847` | Epic CLI — replace local search and option handling | Epic search now uses the shared field validation, match formatter and output envelope. Epic list and argument errors use the shared CSV and error helpers. |
| `5f5874579` | Subtask CLI — reuse entity search, ordering and option errors | Remove the subtask copies of match formatting, CSV parsing, status ordering and option diagnostics. The subtask command still chooses its own search scope. |
| `756a4c739` | Sync CLI — remove its private unknown-option formatter | Sync uses the common option spelling suggestions and machine error fields. |
| `7b464ea1e` | Skill install — collapse duplicate removal of non-directories | Installing the canonical skill removes a symlink and an unexpected file the same way. Existing directories keep their separate migration path. |
| `f581cf886` | Skill update — remove the redundant link-repair wrapper | All non-symlinks produce the same legacy probe result. repairSymlink already skips absent installations and repairs stale links. |
| `26fa3873e` | Migration CLI tests — remove unused fixture imports | Delete the unused imports from the migration command suite. Its migration and recovery assertions still run. |
| `3f0d4bc1c` | TypeScript — remove the obsolete trekker exclusion | The old directory is absent. The compiler includes source and tests explicitly. |

### Domain, pilot and export

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `490ec6968` | Domain validation — share nonempty-field and owner checks | Remove duplicate field validation in tracker mutations, conditional updates and the cascade planner. The shared functions retain the domain error details and owner-clearing semantics. |
| `d380d424e` | Dependency batches — call graph validators directly | Graph expansion and dependency batches now pass their reader directly to the extracted functions. Single-edge and batch validation use the same task-first node-kind lookup. |
| `b301862fe` | Domain search — remove the private collectSearchMatches forwarder | Epic, task and subtask searches pass their existing scopes directly to the search module. |
| `1feb3e0b3` | Dependency reads — remove getDependency and parseNodeKind | Neither declaration has a caller. Board deltas still batch their lookups, and writes still resolve stored node kinds. |
| `d3849a95a` | Epic mutations — use the graph writer for single-epic creation | Fixture callers can still create an empty epic. The graph transaction now emits the same creation event without a second writer. |
| `112a4d656` | Mutation operations — remove the unused union type | Event writers and sync use ENTITY_OPERATIONS. No consumer imported MutationOperation. |
| `1f6a1c6a4` | Conversation inbox — remove the test-only question projection | Check-in reads boardInbox. Its regression tests now assert the questions and recipient roles from that production path. |
| `67e114406` | Pilot submissions — share required text checks with actions and review | Assignment, messaging and review used separate versions of the same trimmed-text check. All use requiredText and retain their field-specific messages. |
| `dfcb169ea` | Markdown export — remove three unused type imports | Drop ExportExternalNode, ExportWarning and DependencyRecord from modules that do not use them. Their definitions and export format remain available. |

### Storage and sync

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `d825b4dea` | JSON readers — share the record guard for imports and sync | Plan import and sync payload validation used identical object checks. Each reader still validates the fields of its own format. |
| `4b14422e5` | Storage types — remove three unreferenced row and config types | MutableRow, MigrationRecord and TrekoonStorageConfig had no source or test consumers. |
| `e855afc00` | Storage paths — inline the old worktree database directory | Only resolveLegacyWorktreeDatabaseFile used the directory helper. Recovery still looks for the same worktree-local database. |
| `eb4e15567` | Migration markers — remove the integer reader and write-result wrapper | Integer sidecars already required a schema probe and rewrite. The marker tests now inspect the sidecar, and rollback uses the write result to clean up stale markers. |
| `fa8d19211` | Conflict retention — remove the unused resolved-conflict pruner | No command prunes resolved conflicts. Remove the retention default, types, private fixture and direct tests. Explicit event pruning stays available. |
| `738909070` | Storage concurrency tests — remove unused serial-session machinery | The interleaved writer test tracks its actual operations. Remove its unused serial runner, result binding and unread field. |
| `c1a64346a` | Sync ordering tests — remove the unused context event inserter | The ordering fixtures create events through their active database paths. No test called insertEventViaContext. |
| `9ab26dabc` | Sync pull — remove the unused event-query wrapper | Both pull loops call queryBranchEventsSinceBatch with an explicit limit. Remove the unused convenience call and implicit batch size. |
| `cc7c3bc1e` | Session sync — reuse cursor and ahead-count queries | Session and sync status now share the cursor and branch-event queries. The session still counts pending conflicts across the repository. |
| `5edafbe97` | Sync conflicts — remove duplicate dependency-history lookups | One latest-operation query distinguishes a missing edge history, a removal and an edit. Remove the unused removal lookup and sourceBranch parameter. |

### Board server

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `8d8a83b79` | Board open — remove the unreachable opening-epic message | The server always returns a null initialEpicId. The command test checks the browser launch URL, and machine consumers still receive the null field. |
| `e2092ef26` | Board authentication — share the session-cookie reader | HTML authorization, API routes and the snapshot stream now parse the same cookie. Header authentication remains available to API clients. |
| `2baf13028` | Board startup — use the storage path and origin already in hand | Resolve the state file from the open database and return the origin directly as the fallback URL. |
| `f0bc7bfbd` | Board assets — use one authenticated HTML fallback | Missing assets and requests for the index now use the same bootstrap and authorization path. The missing-install response and token-stripping redirect remain. |
| `7129d4b0d` | Dependency HTTP routes — share replay fingerprints | Adding and removing a dependency serialize the same pair of endpoint IDs. Keep the existing fingerprint format for stored requests. |
| `5bac85adf` | WAL reconciliation — share the snapshot record ID reader | Snapshot comparisons and delta conflict suppression read IDs through the snapshot module. Export its selection type for route replay. |
| `ca017e275` | WAL watcher — remove the write-only stale snapshot flag | The flag had assignments and no reader. The event cursor still advances after publication, and full reconciliation compares the previous snapshot. |
| `cde6be56d` | Board mutation routes — remove response wrappers and duplicate delta types | Route replay uses the snapshot module for record IDs, selections and deltas. Successful mutations publish once through the shared response path. |
| `86fc4267d` | Board events — remove the alias for its only event type | Subscribers and publishers use BoardDeltaEvent directly. Each server retains its own event bus. |

### Board components and state

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `a795be0d5` | Board packaging — remove two unused asset inventories | Neither the build nor the loader reads assetMap.js or manifest.json. The manifest still listed the missing AppShell.js. |
| `8fde8b377` | Clamped text — remove the unused disclosure and its CSS | No board component renders ClampedText. Remove the toggle rules and reader exceptions while keeping the list-row preview clamp. |
| `54ab20dd1` | Epic chooser — remove the unused EpicRow renderer | The phase-based chooser renders native epic buttons. No import mounts or renders EpicRow. |
| `8b100506c` | Task cards — remove the unused lifecycle wrapper | Kanban and recently completed tasks call renderTaskCard directly. No caller creates a separate task-card component. |
| `82ea18f33` | Form preservation — remove the unused single-input saver | The board search keeps its input node. Editors use preserveFormState, so the standalone preserveInput helper has no caller. |
| `65500ce23` | Modal visibility — use the tested task and subtask predicates | The orchestrator repeated the flag-and-selection checks. It now uses the shared predicates and still routes reviewed tasks to their own pane. Remove the unread viewport probe. |
| `fa74bd697` | Overlay scroll — remove the redundant lock counter | Opening the first overlay locks the background and closing the last unlocks it. Nested overlays continue to share that lock. |
| `1ec3d7fb1` | Task inspector — remove the unmounted drawer | Delete createInspector and its private update and form-reset lifecycle. Keyboard focus now scrolls directly to the mounted task modal. |
| `b7ee3a132` | Task modal — remove the second reviewed-task renderer | ReviewedDetail owns reviewed tasks, drafts and focus restoration. The ordinary task modal now renders its only surface directly, with the same scroll and disclosure preservation. |
| `d27dd1c9a` | Reading helpers — retire old description and summary formatters | Reading panes call renderReadingBrief. Remove the previous collapse, body and section functions, the unused epic count summary and the unread task-meta argument. |
| `5ba3a6e87` | Board presentation — remove inert utility names and badge fallbacks | Strip classes without effective declarations from card, detail and shared renderers. Canonical statuses cover every badge, and no caller requests the icon-only button style. |
| `3c2b12612` | Board startup — mount once from the HTML entry module | main.js validates the mount element and calls bootBoard. Remove the sentinel, dynamic import, self-start and fallback mount lookup. |
| `130b31122` | Browser session — remove the redundant bearer-token path | The launch exchange authenticates HTML and issues the same-origin cookie used for requests and SSE. Remove token parsing, request plumbing and token-only test variants. Keep address-bar scrubbing. |
| `60e379f6b` | Mutation retry tests — remove the unread error collection | The failed-mutation test asserts the retry notice and mutation ID. Its local error array never received or supplied either value. |
| `1baafcc43` | Board bootstrap — normalize the initial snapshot once | The store normalizes the raw payload, including later replacements and deltas. Remove the injectable normalizer and second initial theme application. |
| `71e4c79ee` | Epic keyboard navigation — remove the bespoke row key handler | The chooser uses native buttons. Enter and Space activate the existing click path, so delegated keydown setup and teardown are redundant. |
| `4a2207f9f` | Workspace clicks — remove stale menu closing and duplicate dispatch | The workspace no longer renders the action menu. Remove its DOM queries and the second generic-action branch. The view-switch test still checks the dispatched view. |
| `f79f9fc82` | Board navigation — remove the former showBoard fallback | No controls emit data-nav-board or data-nav-detail. Remove these routes, showBoard and the tests that fabricated those controls. Opening a selected epic still uses the live navigation path. |
| `81cf8780c` | Bulk status — remove the retired browser form and mutation chain | The workspace emits no bulk form. Remove its submit handler, optimistic cascade, request method and mocks. The public HTTP cascade endpoint and its version checks are still supported. |
| `d12cddb19` | Board PATCH requests — share request construction across entity kinds | Epic, task and subtask edits resolve the current snapshot version when their queued request runs. Remove the three copied builders, explicit test override and unused queue metadata. |
| `6968d9a4a` | Optimistic updates — remove the second clone per edit | The mutation queue already hands each edit a cloned snapshot. Task, subtask and dependency edits mutate that owned copy before normalization. |
| `d2db66683` | Epic overview — retire status filters, pagination and the grace clock | The phase chooser and archive replaced the old overview. Remove its derived lists, search-scope copy, filter and pagination handlers, and tests for the former controls. Task filters and completed-task paging keep their own selectors. |
| `0e868288f` | Board preferences — stop persisting obsolete navigation fields | Store the preferences that initialization reads. The URL owns navigation, search and modal selection. Keep the previous epic ID for compatible restoration. |
| `95867308a` | Board store — remove unused accessors and public notify | Remove the shallow state getter, snapshot getter, unused setter and notification hook. Tests read the live model just as rendering, routing and the mutation queue do. |
| `259c665c2` | Snapshot normalization — discard unused dependency record IDs and index work | Detail views use related entity IDs. Drop separate arrays of dependency-row IDs and the epic search string overwritten during the same normalization pass. |
| `ab513f7c5` | Workspace lanes — use store groups, counts and completed-task slices | Remove the second group sorter, fallback visible-task slices and unused props. Both workspace views use the store ordering and lane counts, with matching drag and workspace fixtures. |

### Board styles and fonts

| Commit | Change | Why it was safe |
| --- | --- | --- |
| `3e67033be` | Board fonts — remove the unused Inter face and binary | The board uses system text fonts. Material Symbols Rounded continues to supply its icons. |
| `df1351cab` | Board layout CSS — remove retired shell and viewport rules | Drop former shell, top-bar, workspace layout and scroll-owner rules across breakpoints. Remove the source assertion on the absent mobile layout wrapper. |
| `f9c550dae` | Epic overview CSS — remove the old status table and sections | The phase chooser and archive replaced the dense overview. Remove its header, legend, table columns, section controls and empty states. |
| `e9ae4c9b6` | Board toolbar CSS — remove the former shell header | Remove the old top-bar identity, navigation, search, icon buttons and metadata popover. The workspace control label and disabled-control rules still match current controls. |
| `53ee5a54d` | Board detail CSS — remove obsolete epic-row, card and detail selectors | Remove selectors for retired epic rows, detail layout and card subelements. Shared selector lists keep their live alternatives. |
| `d5cbda9d8` | Board controls CSS — remove stale workspace and pilot selectors | Drop styling for the missing workspace action menu, header metadata and old pilot rows. Active filter and pilot-heading styles remain. |
| `ec47e7358` | Layout utilities — remove unused sizes, spacing and breakpoint classes | Remove utility selectors for dimensions, spacing, corner radii and responsive layouts that no board markup or runtime toggle emits. |
| `292f3a6d8` | Theme utilities — remove unused text, color, hover and focus rules | Drop unused typography, paint and interaction utilities, the old skip-link class and unread theme values. Keep the live screen reader announcement styles. |
