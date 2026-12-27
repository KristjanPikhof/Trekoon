# How agents find the Trekoon skill

The shared locations are `~/.agents/skills/trekoon` for the user and
`.agents/skills/trekoon` in the repository. Trekoon links the global directory
to its bundled skill and copies the full skill into a project. Extra links point
to the shared directory in the same scope.

## Agent defaults

Append `/trekoon/SKILL.md` to each skills directory below. Check for an existing
user configuration or an executable on `PATH` without starting the agent or
creating directories. Shared folders such as `~/.agents` and `~/.gemini` alone
don't identify an agent. Skip undetected agents unless the user selects
them with `--editor` or `--all`.

| Agent | Detection signals | Reads shared global / project | Extra links and name conflicts |
| --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/skills#resolve-skills-that-share-a-name) | `claude`, `~/.claude` | No / no | Link `~/.claude/skills` globally and `.claude/skills` locally. Personal wins over project. |
| [Antigravity](https://antigravity.google/docs/skills/) | `agy`, `antigravity`, or Antigravity configuration under `~/.gemini` (see below) | App and CLI yes, IDE needs a link / yes | Link `~/.gemini/config/skills` for IDE support. No project link. |
| [Codex](https://developers.openai.com/codex/skills/) | `codex`, `~/.codex` | Yes / yes | No link. Both copies can appear. Codex CLI 0.180.0 listed the project first. Check older `~/.codex/skills` and `.codex/skills` too. |
| [OpenCode](https://opencode.ai/docs/skills/#precedence) | `opencode`, `~/.config/opencode` | Yes / yes | No link. In descending priority, OpenCode uses `.opencode/skills`, `~/.config/opencode/skills`, project shared, global shared, `.claude/skills`, `~/.claude/skills`. |
| [Pi](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/skills.md) | `pi`, `~/.pi/agent`, legacy `~/.pi` | Yes / trusted projects | No link. In Pi 1.11.0, `.pi/skills` wins over project shared, then `~/.pi/agent/skills`, then global shared. Untrusted projects skip both project paths. Pi ignored Trekoon's old `~/.pi/skills`. |
| [Cursor](https://cursor.com/docs/context/skills) | `cursor`, `cursor-agent`, `~/.cursor` | Yes / yes | No link. Also reads `.cursor/skills` and `~/.cursor/skills`, plus Claude and Codex locations. The docs specify no winner for duplicates. Report both paths. |

For Antigravity, look for `antigravity`, `antigravity-ide`,
`antigravity-cli`, `config/config.json` or `config/skills` under `~/.gemini`.
The [App and CLI](https://antigravity.google/docs/customization-discovery/#which-customization-wins)
prefer project skills to `~/.gemini/config/skills`, then `~/.agents/skills`.
The CLI also reads `~/.gemini/antigravity-cli/skills` and `~/.gemini/skills`
ahead of those locations. The IDE still supports `~/.gemini/antigravity/skills`.
Prefer current paths for setup. Report existing legacy paths, including the
[old project folder](https://codelabs.developers.google.com/codelabs/coding-jam/instructions)
`.agent/skills`, without replacing them or assuming the IDE's tie-break order.

## Who can update a skill?

Check each scope separately. Keep every distinct copy visible, even when an
agent prefers another one. A matching version or identical files don't prove
ownership.

1. **skills.sh** takes priority when the scope's lock contains a `skills.trekoon`
   entry. Preserve its files and links. The global lock is
   `~/.agents/.skill-lock.json` (v3, `skillFolderHash`) or
   `$XDG_STATE_HOME/skills/.skill-lock.json` when set. The project lock is
   `skills-lock.json` at the repository root (v2, `computedHash`).
2. **Trekoon** records its own links and the project copy's baseline digest in
   `.agents/skills/.trekoon.json` in the corresponding scope. Repair only known
   links, including unambiguous older links to the Trekoon bundle. Check the
   target exists first. A global update must never add a project link.
3. **User-managed or uncertain** covers unmarked copies, unrelated links and
   conflicting evidence. Preserve them. Before refreshing a managed copy,
   compare the whole tree with its baseline, including additions, deletions and
   changes in `reference/`. Explain any conflict and leave local edits intact.

With [skills 1.12.2](https://github.com/vercel-labs/skills/blob/248fea646fa7fdc2ebee05b7c083550047bc884b/docs/agents.md),
`npx skills add KristjanPikhof/Trekoon -g` installs globally. Omit `-g` for a
project. The default puts a copy in the shared directory and links selected
agents as above. [`--copy` and `--no-lockfile`](https://github.com/vercel-labs/skills/blob/248fea646fa7fdc2ebee05b7c083550047bc884b/docs/commands.md)
can leave independent copies or untracked installs. Preserve both.

## CLI and skill versions

Keep the skill at `.agents/skills/trekoon/SKILL.md` with `name: trekoon` and a
nonempty `description`. Add these [string metadata fields](https://agentskills.io/specification#metadata)
to the frontmatter, using the release version and supported CLI major.

```yaml
metadata:
  version: "10.7.0"
  cli-major: "10"
```

Compare the running CLI's package version with each skill. Missing or invalid
metadata means compatibility is unknown. A different CLI major from
`cli-major` means incompatible. With a matching major, equal versions are
current and unequal versions are compatible. Compare versions numerically
to identify the older side. Check file changes and link health separately.

| Older component | Global | Project only |
| --- | --- | --- |
| Trekoon-managed skill | `trekoon skills update` checks both installed scopes | `./node_modules/.bin/trekoon skills update --local` |
| skills.sh skill from GitHub | `npx skills update -g trekoon` | `npx skills update -p trekoon` |
| CLI | `bun add -g trekoon` | `bun add -d trekoon` |

Recheck with `trekoon skills status` using the same CLI. If the skill is newer,
upgrade the CLI first. For user-managed copies, compare changes with the source
and let the owner decide what to keep.
