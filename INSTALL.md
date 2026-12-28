# Set up Trekoon with a coding agent

Ask once in chat before changing anything. The setup commands below run without prompts.

## Check first

1. Run `git rev-parse --show-toplevel --git-common-dir`. If outside Git, ask which repo to use. Check for `.trekoon/trekoon.db` beside the common Git directory. Worktrees share it. Run the remaining checks from the Git root.
2. Check `bun --version` (1.2 or later), `command -v trekoon` and `./node_modules/.bin/trekoon`. For each available CLI, check `--version` and run `trekoon --toon skills status` with that executable.
3. If Bun or Trekoon is missing or an older CLI lacks `skills status`, check executables, config paths and existing skills using the [agent defaults](https://raw.githubusercontent.com/KristjanPikhof/Trekoon/main/docs/skill-discovery.md). Mark uncertain ownership as unknown. Report any other inspection failure and stop.

## Get one confirmation

Show the repo, detected agents, conflicts and all proposed changes together. Include any Bun prerequisite, CLI install or upgrade, package and lockfile changes, skill paths, links, ownership record (`.agents/skills/.trekoon.json`) and initialization (`.trekoon/`). Explain each conflict by path and owner. Preserve user-managed files, local edits and skills.sh installs. Reuse a compatible skill or skip that destination. Never replace it automatically or edit private settings or shell profiles.

Offer these choices and wait for confirmation.

- **Recommended** installs the Trekoon CLI globally, sets up the skill for detected agents and initializes this repo. Skip any step that's already complete.
- **Customize** lets the user change agents or skip initialization. Shared skills remain visible to agents that read them.
- **Repository only** keeps the CLI, skill and links inside this repo. It requires an existing Bun installation.

## Apply only the confirmed changes

1. Install or upgrade Bun only if approved. If needed, install or upgrade Trekoon with `bun add -g trekoon` globally or `bun add -d trekoon` for this repo. A skill installed through skills.sh still needs the CLI. For repository-only setup, use `./node_modules/.bin/trekoon` from the repo root for every command, including future plans.
2. Verify `--version` and run `skills status` with the chosen CLI. Stop for new conflicts or changes outside the approved plan. Skip step 3 if the selected agents already have a compatible skill in the confirmed scope.
3. If the skill still needs installation, use the confirmed scope.
   - Global setup uses `trekoon --toon skills install -g` to link `~/.agents/skills/trekoon` to the bundle. Only Claude Code and Antigravity IDE need extra global links. For custom selection, append one `--editor` per selected agent, for example `--editor claude --editor codex`. Include undetected agents only by explicit request.
   - Repository-only setup uses `./node_modules/.bin/trekoon --toon skills install` to copy the skill to `.agents/skills/trekoon`. For Claude Code, append `--link --editor claude` to the same command. Keep links inside the repo.
4. If initialization was selected and the database is missing, run `trekoon --toon init` with the chosen CLI and check `data.databaseFile`. If `meta.storageRootDiagnostics.recoveryRequired` is true at any step, stop writes and report `operatorAction`.

## Verify

Run `trekoon --toon skills status` or `./node_modules/.bin/trekoon --toon skills status`. Check the selected paths, link targets, owner and compatibility. Report what changed, any conflicts and whether initialization is complete. If ready, invite the user to ask for a first epic, for example `trekoon plan a CSV export`. Stop there.
