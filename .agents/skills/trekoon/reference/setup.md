# Set up or repair Trekoon

At the Git root, check `bun --version` (1.2 or later), `command -v trekoon` and `./node_modules/.bin/trekoon`. For repository-only work, use the local executable and keep changes inside the repo.

For each available CLI, check `--version` and run `trekoon --toon skills status` or `./node_modules/.bin/trekoon --toon skills status`. An older CLI may need an upgrade in the same scope to support `skills status`. Report other inspection failures and stop.

With `TREKOON_ROLE_FILE` set, keep the role in place. Use `skills status` for inspection and leave changes to a repository operator.

Even on success, inspect `data.entries` by scope, path, manager, link target and compatibility. A missing project copy is normal with a working global install. Show all planned changes together and wait for confirmation before installing or repairing anything.

## Missing CLI, skill or agent link

skills.sh installs only the skill. If the CLI is missing, offer `bun add -g trekoon` globally or `bun add -d trekoon` for this repo. After installation, check the version and status again. Reuse a compatible skill and leave skills.sh copies in place.

For a first install or a new agent link, use the approved scope. `skills update` skips agents that were never installed.

- For a global install, `trekoon --toon skills install -g` links the bundle for detected agents. Repeat `--editor <agent>` to choose agents. Only Claude Code and Antigravity IDE need extra global links.
- For a project install, `./node_modules/.bin/trekoon --toon skills install` copies the whole skill into `.agents/skills/trekoon`. For Claude Code, append `--link --editor claude`. To repair a custom link, repeat its original install command with `--to`.

Only if requested, run `trekoon --toon init` or `./node_modules/.bin/trekoon --toon init` in the Git repo and check `data.databaseFile`. If `recoveryRequired` is true, follow [storage recovery](sync.md#worktrees-and-destructive-recovery). Otherwise resume the original request after verification.

## Conflicts and version drift

Explain conflicts by path and owner. Preserve user-managed copies, unrelated links and local edits, including changes under `reference/`. Ask what to keep before replacing anything. Never edit private settings or ownership records by hand.

Compare the CLI major with the skill's `cli-major`. A mismatch is incompatible. If compatibility is unknown, check the metadata before relying on it. Use `older` to choose which side to update. If the CLI is older, upgrade it first and recheck before touching the skill.

| Older component | Global | Repository only |
| --- | --- | --- |
| CLI | `bun add -g trekoon` | `bun add -d trekoon` |
| Trekoon-managed skill | `trekoon --toon skills update` | `./node_modules/.bin/trekoon --toon skills update --local` |
| skills.sh skill | `npx skills update -g trekoon` | `npx skills update -p trekoon` |

The project CLI updates only this repository. The global CLI checks both installed scopes by default. With the global CLI, use `trekoon --toon skills update --local` for just this project. To repair just the global Trekoon install, rerun `trekoon --toon skills install -g` with the approved agents.

Recheck `skills status` with the same executable. Verify the selected paths and links. Even at the same version, `inSync: false` means the files differ from the bundle. Check `modified` and the owner before refreshing a stale copy.
