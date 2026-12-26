# Board design guide

## Choosing a button

Use **Revision 1** in Activity as the reference for a small action beside text.
For example, **Copy** beside a commit and **Try again** beside an error use the
same button. **Save task** submits a form and needs more space.

| Where the action appears | Reuse | Desktop size |
| --- | --- | --- |
| Beside text, evidence or a related item | `.board-inline-action` | 24px minimum height, 12px text, 6px corners |
| Epic ID in the list or header | `epicCopyButton(epic)` in [EpicsOverview.js](../src/board/assets/components/EpicsOverview.js) | 16px icon in a 24px square |
| Toolbar | `.task-tool`, plus `.task-tool--primary` for the main action | 26px minimum height, 34px in narrow workspaces |
| Top bar | `.frame-action` | 30px square |
| Left navigation | A button inside `.frame-rail` | 34px square |
| Comment composer | `.thread-send` | 34px minimum height |
| Form or dialog | [`buttonClasses()`](../src/board/assets/components/helpers.js) | 40px minimum height |

Keep toolbar commands such as **Edit details** and **Cancel** rectangular with
6px corners. Reserve pills for filters and view options such as **Group** and
**Sort**. Keep task titles in running text as plain links.

## Adding an inline action

```html
<button type="button" class="board-inline-action" data-refresh-idea>Try again</button>
```

Use a short verb. Add `.board-detail-action--danger` for **Remove**. Give an
icon-only button an accessible name that identifies its target, such as
“Copy epic ID for Printable worksheets”.

Keep the action and the button that opens its row as siblings. Moving onto
Copy should keep the row highlighted. Clicking Copy should leave focus on
the button and preserve the current view.

The shared size and theme colors live in [board.css](../src/board/assets/styles/board.css).
[reading.css](../src/board/assets/styles/reading.css) sets the inline border,
padding and touch targets. Change the shared rules when the same adjustment
applies across views. Use the existing theme colors for hover, focus and errors.

## Comment boxes

Use the shared `.thread-compose` styles in [conversation.css](../src/board/assets/styles/conversation.css)
for Ideas, tasks and epic Activity. Start with two lines. As text wraps or
the writer presses Enter, grow upward one line at a time. Keep **Post comment**
in place. Once the box fills half the discussion pane, scroll the text inside
it. On short screens, allow extra room for the posting controls.

## Checking a change

- Compare the control with its peers in light and dark themes. Check hover, keyboard focus, disabled and success states where applicable.
- At 375px wide or with a coarse pointer, check that inline actions have a 44px touch target. The epic copy highlight stays 24px square. Check that long labels wrap and adjacent targets never overlap.
- Run `bunx tsc --noEmit` and `bun test tests/board`. When testing the built CLI, run `bun run build` first so it serves the updated styles.
