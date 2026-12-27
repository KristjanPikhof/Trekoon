# Sync Reference

Linked worktrees share `<sharedStorageRoot>/.trekoon/trekoon.db`. Switching branches leaves tracker state intact. Pull imports cross-branch events. On the same branch it only advances the cursor through existing events. Never copy or commit the live database.

[Ideas](ideas.md), comments and task links are already shared. A pull skips their recorded event IDs. It quarantines unrecognized idea events as invalid `__apply__` conflicts. Replaying a rejected event does not create another conflict. Check the original discussion with `trekoon --toon idea show <idea-id>`.

## Inspect or sync

For inspection, use `sync status` and the conflict reads below. Pull only when authorized to import events.

```bash
trekoon --toon sync pull --from main
trekoon --toon sync conflicts list
trekoon --toon sync conflicts show <conflict-id>
trekoon --toon sync resolve <conflict-id> --use theirs --dry-run
```

## Conflict rules

Conflicts are field-level. Always inspect with `sync conflicts show`; `theirs` can overwrite in-progress work.

- `--use ours`: keep the current DB value and mark the conflict resolved.
- `--use theirs`: apply the source-branch value and mark it resolved.
- Pass `--dry-run` without a value to preview one conflict. Inspect `oursValue`, `theirsValue`, `wouldWrite` and `dryRun: true`.

For a preview, report `wouldWrite` and stop (use `--use ours` to preview keeping local work, and ask if the choice is unclear). To apply an approved preview, rerun the exact same command with only `--dry-run` removed, keeping the conflict ID, side, and filters unchanged, then verify the saved value.

Batch only uniform patterns; otherwise inspect individually or narrow by `--entity` / `--field`:

```bash
trekoon --toon sync resolve --all --use ours --dry-run
trekoon --toon sync resolve --all --use theirs --entity <id> --dry-run
trekoon --toon sync resolve --all --use ours --entity <id> --field description --dry-run
```

## Worktrees and destructive recovery

For worktree debugging, inspect `storageMode`, `repoCommonDir`, `worktreeRoot`, `sharedStorageRoot`, and `databaseFile`. Conflicts are per worktree/branch, so resolving here leaves peer conflicts intact.

If `recoveryRequired` is true, stop writing, read `operatorAction`, and report tracked storage or conflicting legacy databases to the operator without deleting files. Re-check `sync status` after repair.

Detached-HEAD worktrees write branchless events invisible to `sync status`/`sync pull` counts and conflict detection; check out a branch in worktrees whose work must sync.

`sharedStorageRoot` is source of truth. If user explicitly requests `trekoon wipe --yes --toon`, warn it deletes shared storage for repo/linked worktrees. Wipe has no preview. Use it only for requested destructive recovery. Fix tracking or ignore rules without wiping data.
