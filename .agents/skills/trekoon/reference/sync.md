# Sync and recovery

Linked worktrees share `<sharedStorageRoot>/.trekoon/trekoon.db`. Switching branches leaves tracker state intact. Never copy or commit the live database.

## Inspect or sync

Start with `trekoon --toon sync status --from main`. Substitute the local branch that recorded the events. Ahead and behind count tracker events. Pending conflicts belong to the current branch and worktree, regardless of `--from`.

With `TREKOON_ROLE_FILE` set, keep the role in place. You can inspect status and conflicts. Ask the repository operator to run pulls, resolution previews, writes and backups.

Only when authorized, run `trekoon --toon sync pull --from main` with that source. This replays local events without fetching Git changes. On the same branch it only advances the cursor. Check `data.diagnostics.errorHints`.

[Ideas](ideas.md), comments and task links are already shared. Pull skips their recorded event IDs. For quarantined events, use `trekoon --toon sync conflicts list --mode all`. Report invalid `__apply__` or `__payload__` rows separately. Only pending conflicts can be resolved.

## Preview and resolve

```bash
trekoon --toon sync conflicts list
trekoon --toon sync conflicts show <conflict-id>
trekoon --toon sync resolve <conflict-id> --use theirs --dry-run
```

Ask if the side is unclear. `ours` marks the conflict resolved and leaves the entity untouched. `theirs` applies the incoming change, which can overwrite work or delete an entity. JSON and TOON never prompt for confirmation.

Pass `--dry-run` without a value. For a preview request, report the result and stop.

- For one ID, compare `oursValue`, `theirsValue` and `wouldWrite`. These are recorded values. Check the live entity for later edits.
- For a uniform batch, preview with `trekoon --toon sync resolve --all --use ours --entity <id> --field description --dry-run`. Check `matchedCount`, `matchedIds` and `filters`. Both filters are optional and require `--all`.

For an approved resolution, remove only `--dry-run`. A separate batch command selects matches again. If approval covers only the previewed IDs, resolve those IDs individually with the approved side. Verify the entity and rerun `sync status`.

## Worktrees and destructive recovery

Check `meta.storageRootDiagnostics` for `storageMode`, `repoCommonDir`, `worktreeRoot`, `sharedStorageRoot` and `databaseFile`. If `recoveryRequired` is true, stop writes and report `operatorAction`, tracked files and conflicting databases. Preserve the files and recheck `sync status` after repair.

Detached HEAD events have no branch name. Use a named branch for work that needs to sync.

- For a requested backup, run `trekoon --toon migrate backup` and report `data.backupPath`. The default keeps ten snapshots. Retry `database_busy` after the other backup finishes. Leave `backup.lock` in place.
- Wipe has no preview. `trekoon --toon wipe` refuses with `confirmation_required` and shows `data.storageDir`. Warn that it includes backups and is shared across linked worktrees. Only on an explicit request to delete that state, run `trekoon --toon wipe --yes` with one bare `--yes`. Fix tracking or ignore rules without wiping.
