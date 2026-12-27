# Board Architecture Guide

Follow [docs/design.md](../../docs/design.md) for button styles, touch targets, and visual checks. Verify board changes with `bunx tsc --noEmit && bun test tests/board`, and run `bun run build` before testing updated assets through the compiled CLI.

## Orchestrator and modules

- `src/board/assets/app.js` is the orchestrator. Put shared UI logic in `components/`, `state/`, or `runtime/`, not `app.js`.
- Stateful UI components follow `mount`, `update`, `unmount`.
- Route board actions through `data-*` hooks in `src/board/assets/runtime/delegation.js`. Attach permanent listeners once. The notice owns its Retry button and binds it when replacing that button.
- Shared helpers live in `src/board/assets/components/helpers.js` and `src/board/assets/state/utils.js`. `escapeHtml` covers all 5 HTML characters including `'`.

## Rerender stability

- Do not regress input values, cursor position, search text, or `<details>` open state on update.
- `preserveFormState` caches controls by form and clears its internal Map after the DOM write. Use `resetFormIds` to skip draft and focus restoration for reset forms.
- `deriveBoardState` is memoized via `createBoardStateMemo` (reference-stable until `notify()`). Time-sensitive selectors must include a `Math.floor(Date.now() / BUCKET_MS)` dependency so long-open pages re-evaluate.

## Overlays, accessibility, and URL state

- Each overlay has its own open flag (`ideaModalOpen`, `taskModalOpen`, `subtaskModalOpen`). Gate rendering on `flag === true && selectedX !== null`, and flip both flag and selection in `open<X>` / `close<X>`.
- Selection mutations (drag-drop, status patches) must not alter `selectedTaskId` or `taskModalOpen`.
- Preserve inert background, focus trap, opener-focus restoration, and dialog/live-region semantics.
- Keep the focus trap lazy (`src/board/assets/runtime/focus-trap.js`): call `attach()` when an overlay opens and `detach()` when none remain. Never register `document` `keydown`/`focusin` listeners unconditionally.
- Refresh-survivable and deep-link state goes through `src/board/assets/state/url.js`. `hashToState` must set the matching `<X>ModalOpen = true` whenever `idea=`, `task=`, or `subtask=` is present.
- Local-only UI state goes to board storage; do not invent parallel persistence mechanisms.

## Mutations, preconditions, and realtime

- Serialize client mutations through the queue in `src/board/assets/state/api.js` (no "drop while mutating" and no one-off `fetch` flows that bypass rollback).
- Assign each enqueued mutation `mutationId = crypto.randomUUID()`, and clear `lastFailedMutation` by `mutationId`, not function reference.
- Roll back using `computeInverseDelta` against the post-optimistic snapshot (never `replaceSnapshot(previous)`) so concurrent server-pushed deltas on unrelated entities survive.
- Preserve CLI-equivalent canonical per-entity events and full payloads, and keep multi-entity cascades atomic (no partial writes, snapshots, or events on dep-blocked failures).
- PATCH preconditions on `/api/epics/:id`, `/api/tasks/:id`, `/api/subtasks/:id`, and `/api/epics/:id/cascade` require `If-Match: <version>` (bare, quoted, or `W/`-prefixed weak ETag). Missing header returns `428 precondition_required`; mismatch returns `409 precondition_failed` with `currentVersion` and `providedVersion`.
- `/api/snapshot/stream` SSE events come from `src/board/event-bus.ts`, which is per-server-instance (not a module-level singleton) so concurrent test servers stay isolated.
- `src/board/wal-watcher.ts` watches `.trekoon/trekoon.db-wal` mtime, debounces, diffs the snapshot, and publishes deltas to the same bus so external CLI writes show up within ~1s.

## Security

- Board HTML routes are auth-gated. Unauthenticated `GET /` returns `401` with no snapshot or token.
- Bootstrap fetches `/api/snapshot` client-side after auth; never inline the snapshot in `index.html`.
- `trekoon board open` redacts the token from default machine output (`--reveal-token` opts in).
