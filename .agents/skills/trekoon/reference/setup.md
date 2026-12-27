# Set up or repair Trekoon

Check `bun --version` (1.2 or later) and look for both `trekoon` on PATH and `./node_modules/.bin/trekoon` at the Git root. For repository-only work, use the local executable when installed and keep all fixes inside the repo.

If available, run `trekoon --toon skills status` or `./node_modules/.bin/trekoon --toon skills status`. Check each path's scope, manager, link target and compatibility. If an older CLI doesn't recognize `skills status`, propose a CLI upgrade in the same scope. For other errors, report the failed check and stop.

Show all planned changes and wait for confirmation before installing or repairing anything.

## Missing CLI or first project

skills.sh installs the skill alone. If the CLI is missing, propose `bun add -g trekoon` globally or `bun add -d trekoon` for this repo. Recheck status after installing the CLI. Keep an existing skills.sh install under its own manager.

Only if requested, run `trekoon --toon init` or `./node_modules/.bin/trekoon --toon init` in the Git repo. Check the returned database path, then resume the original request.

## Conflicts and version drift

Explain conflicts by path and owner. Preserve user-managed copies, unrelated links and local edits, including changes under `reference/`. Ask what to keep before replacing anything. Never edit private settings or ownership records by hand.

With matching CLI majors, different versions are compatible. A major mismatch is incompatible. If compatibility is unknown, check the skill's metadata before relying on it. Use `older` to choose which side to update. If the CLI is older, upgrade it first and recheck before touching the skill.

| Older component | Global | Repository only |
| --- | --- | --- |
| CLI | `bun add -g trekoon` | `bun add -d trekoon` |
| Trekoon-managed skill | `trekoon --toon skills update` | `./node_modules/.bin/trekoon --toon skills update --local` |
| skills.sh skill | `npx skills update -g trekoon` | `npx skills update -p trekoon` |

If only a global CLI is available, refresh a Trekoon-managed project copy with `trekoon --toon skills update --local`. Unscoped `skills update` checks both installed scopes. Use it only when both are in scope. To repair just the global Trekoon install, rerun `trekoon --toon skills install -g` with the approved agents.

Recheck `skills status` with the same executable and verify link health separately from version compatibility.
