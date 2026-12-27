# Trekoon Agent Guide

For tracked work, follow the [Trekoon skill](.agents/skills/trekoon/SKILL.md) and [execution guide](.agents/skills/trekoon/reference/execution.md).

## Workflow

- Follow the active session's commit workflow (for example, `acd finish` when ACD is active). Never run `git add`, `git commit`, or `git push` manually unless asked.
- `.trekoon/trekoon.db` is shared, repo-scoped state outside Git. Never commit it; `git checkout` does not roll back tracker state.
- Prefer minimal, targeted edits. Keep existing examples unless fixing a factual issue.
- The status-machine table lives in `docs/commands.md` (Status machine section); do not duplicate it elsewhere.

## Dev, build, and verify

- Run local source: `bun run run -- <subcommand>` (`bun run ./src/index.ts`).
- Rebuild bundled CLI and board assets before testing built output: `bun run build`.
- Verify before claiming done: `bunx tsc --noEmit` plus the touched test scope (`bun test tests/board`, `bun test tests/commands`, or a single file).

## Codebase invariants

- **Writes and sync:** Route writes through `MutationService` (`src/domain/mutation-service.ts`) so events and transactions stay atomic; `TrackerDomain` write methods require an active transaction. Preserve git context (`branch`, `head`, `worktree`) on sync writes.
- **Migrations:** Append-only in `src/storage/migrations.ts` with safe `up` and `down` handlers; never edit existing migrations.
- **CLI commands:** Validate flags with an `OPTIONS` const and `findUnknownOption`. Catch custom non-`DomainError` errors inside each `case` block (the outer `catch` turns unhandled errors into `internal_error`).
- **Errors and secrets:** Never swallow errors; include operation, target, and status code. Redact secrets from errors, logs, and machine output unless an explicit `--reveal-*` flag opts in.
- **Tests and portability:** Keep shell commands portable across macOS and Linux. When stubbing `globalThis.fetch` in tests, cast `as unknown as typeof fetch` (Bun's `fetch` type includes `preconnect`).
- **Board UI and server:** Read [src/board/AGENTS.md](src/board/AGENTS.md) and [docs/design.md](docs/design.md) before changing anything under `src/board/`.

## Documentation boundaries for CLI changes

Keep each rule in one primary home instead of repeating it across every doc, and write concise, plain text:

- **Always update for new commands or flags:** `src/commands/help.ts`, the handler's `default` usage string, `docs/commands.md`, and `CHANGELOG.md`.
- **Update when relevant:** `src/commands/quickstart.ts` (keep `powerUserCommands`/`machineExamples` current; keep terminal prose focused on the happy path), `docs/machine-contracts.md` (machine output changes), `.agents/skills/trekoon/` (agent workflow changes), and `README.md` / `docs/quickstart.md` / `docs/ai-agents.md` (only when getting-started or high-level flows change).
