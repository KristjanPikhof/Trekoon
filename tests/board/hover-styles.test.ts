import { expect, test } from "bun:test";

const readStyle = (name: string) =>
  Bun.file(new URL(`../../src/board/assets/styles/${name}`, import.meta.url)).text();

test("breadcrumb project button has balanced hover padding without shifting alignment", async () => {
  const board = await readStyle("board.css");
  const rule = board.match(/#board-shell \[data-slot="heading"\] \.frame-project \{([^}]+)\}/)?.[1] ?? "";
  expect(rule).toContain("padding: 4px 7px;");
  expect(rule).toContain("margin-inline: -7px -2px;");
});

test("primary, composer, and modal tab bars use inset ::before hover highlights", async () => {
  const [board, conversation, taskDetail] = await Promise.all([
    readStyle("board.css"),
    readStyle("conversation.css"),
    readStyle("task-detail.css"),
  ]);

  expect(board).toMatch(/\.frame-tabs \{[^}]*gap: 4px;/);
  expect(board).toMatch(/#board-shell \.frame-tabs button \{[^}]*min-height: 35px;[^}]*position: relative;[^}]*isolation: isolate;/s);
  expect(board).toMatch(/#board-shell \.frame-tabs button::before \{[^}]*inset: 4px 0 6px;[^}]*z-index: -1;/s);
  expect(board).toContain("#board-shell .frame-tabs button:is(:hover, :active) {background: transparent; color: var(--text)}");
  expect(board).toContain("#board-shell .frame-tabs button:hover::before {background: var(--hover)}");
  expect(board).toContain("#board-shell .frame-tabs button:active::before {background: var(--board-pressed)}");

  // Ensure the 44px touch target rule appears after the 875px min-height: 40px override.
  const narrow875 = board.indexOf("#board-shell .frame-tabs button {font-size: 12px; min-height: 40px}");
  const touch44 = board.indexOf("#board-shell .frame-tabs button {min-height: 44px}");
  expect(narrow875).toBeGreaterThan(-1);
  expect(touch44).toBeGreaterThan(narrow875);

  expect(conversation).toMatch(/\.thread-mode \{[^}]*gap: 4px;/);
  expect(conversation).toMatch(/\.reader-shell :is\(\.thread-mode, \.task-tabs\) button \{[^}]*position: relative; isolation: isolate;/s);
  expect(conversation).toMatch(/\.reader-shell :is\(\.thread-mode, \.task-tabs\) button::before \{[^}]*inset: 4px 0;[^}]*z-index: -1;/s);
  expect(conversation).toContain(".reader-shell :is(.thread-mode, .task-tabs) button:not(:disabled):is(:hover, :active) {background: transparent; color: var(--text)}");
  expect(conversation).toContain(".reader-shell :is(.thread-mode, .task-tabs) button:not(:disabled):hover::before {background: var(--hover)}");
  expect(conversation).toContain(".reader-shell :is(.thread-mode, .task-tabs) button:not(:disabled):active::before {background: var(--board-pressed)}");

  expect(taskDetail).toContain(".task-tabs {display: flex; gap: 8px; border-bottom: 1px solid var(--line); padding-inline: 12px}");
});

test("idea rows highlight as one unit in unchecked, checked, and active states", async () => {
  const board = await readStyle("board.css");
  expect(board).toContain(".idea-row:hover {background: var(--panel)}");
  expect(board).toContain(".idea-row:has(.board-list-row:active) {background: var(--board-pressed)}");
  expect(board).toContain(".idea-row:has(:checked) {background: var(--picked)}");
  expect(board).toContain(".idea-row:has(:checked):hover {background: color-mix(in srgb, var(--picked), var(--text) 7%)}");
  expect(board).toContain(".idea-row:has(:checked):has(.board-list-row:active) {background: color-mix(in srgb, var(--picked), var(--text) 14%)}");
  expect(board).toContain(
    '#board-shell .idea-row .board-list-row:is(:hover, :active, [aria-pressed="true"], :has([aria-pressed="true"])) {background: transparent}',
  );
});

test("inline text-link buttons stay text-only on hover and inline actions keep accent feedback", async () => {
  const [reading, conversation] = await Promise.all([readStyle("reading.css"), readStyle("conversation.css")]);

  expect(reading).toContain(
    '.reader-shell :is(button, summary, [role="button"]):where(:not(:disabled, .reader-link, .overview-link, .thread-link)):hover',
  );
  expect(reading).toContain(
    '.reader-shell :is(button, summary, [role="button"]):where(:not(:disabled, .reader-link, .overview-link, .thread-link)):active',
  );
  expect(reading).toMatch(/\.reader-shell \.board-inline-action, \.frame-copy:is\(:hover, :active\) \.board-inline-icon \{[^}]*border: 1px solid color-mix\(in srgb, var\(--accent\) 32%, transparent\);[^}]*border-radius: 6px;/s);
  expect(reading).toMatch(/\.frame-copy:active \.board-inline-icon \{[^}]*border-color: color-mix\(in srgb, var\(--accent\) 55%, transparent\);/s);
  expect(reading).toMatch(/\.reader-shell :is\(\.reader-link, \.overview-link, \.thread-link\):not\(:disabled\):is\(:hover, :active\) \{[^}]*background-color: transparent;[^}]*text-decoration: underline;/s);
  expect(reading).toMatch(/\.reader-shell :is\(\.reader-link, \.overview-link, \.thread-link\):not\(:disabled\):hover \{[^}]*color: var\(--board-accent-strong\);/s);
  expect(reading).toMatch(/\.reader-shell :is\(\.reader-link, \.overview-link, \.thread-link\):not\(:disabled\):active \{[^}]*color: color-mix\(in srgb, var\(--accent\), var\(--ink\) 24%\);/s);
  expect(reading).toMatch(/\.reader-shell \.board-inline-action:not\(\.board-detail-action--danger\):not\(:disabled\):hover \{[^}]*background-color: var\(--picked\);[^}]*color: var\(--accent\);/s);
  expect(reading).toMatch(/\.reader-shell \.board-detail-action--danger:not\(:disabled\):hover \{[^}]*color: var\(--board-danger\);/s);
  expect(reading).toMatch(/\.reader-shell \.board-detail-action--danger:not\(:disabled\):active \{[^}]*background-color: color-mix\(in srgb, var\(--board-danger\) 24%, transparent\);[^}]*color: var\(--board-danger\);/s);

  expect(conversation).toContain(".board-inline-action[data-revision]:hover {text-decoration: underline}");
  expect(conversation).not.toContain(".reader-shell .thread-link:not(:disabled):hover");
  expect(conversation).not.toContain(".reader-shell .thread-link:not(:disabled):active");
  expect(conversation).toMatch(/\.reader-shell \.thread-change \.thread-link:not\(:disabled\):hover\s*\{\s*color: var\(--accent\);?\s*\}/);
});

test("sidebar headers, brand, copy icons, and toolbar controls have clean hover and active rules", async () => {
  const board = await readStyle("board.css");

  expect(board).toContain("#epic-sidebar details {margin-top: 9px; padding-top: 6px; border-top: 1px solid var(--line)}");
  expect(board).toMatch(/#epic-sidebar details > summary \{[^}]*padding: 6px 8px;[^}]*min-height: 32px;[^}]*border-radius: 6px;/s);
  expect(board).toContain("#epic-sidebar details > summary:hover {color: var(--text)}");
  expect(board).toMatch(/@media \(max-width: 760px\), \(pointer: coarse\) \{[^}]*#epic-sidebar details > summary \{min-height: 44px\}/s);

  expect(board).toContain("#board-shell .frame-epic-row .frame-epic:is(:hover, :active) {background: transparent}");
  expect(board).toContain("#board-shell .frame-copy:is(:hover, :active) {background: transparent; color: var(--accent)}");
  expect(board).toContain(".frame-copy:is(:hover, :active) .board-inline-icon {box-sizing: content-box; padding: 3px; background: var(--hover)}");
  expect(board).toContain(".frame-copy:active .board-inline-icon {background: var(--board-pressed)}");
  expect(board).not.toMatch(/#epic-sidebar \.frame-epic,\s*\.frame-directory \.frame-epic/);
  expect(board).toMatch(/\.frame-directory \.frame-epic \{[^}]*font-size: 13px;[^}]*line-height: 18px;/s);

  const brandBase = board.indexOf("#board-shell .frame-top .frame-brand {");
  const brandHover = board.indexOf("#board-shell .frame-top .frame-brand:hover {");
  const brandActive = board.indexOf("#board-shell .frame-top .frame-brand:active {");
  expect(brandBase).toBeGreaterThan(-1);
  expect(brandHover).toBeGreaterThan(brandBase);
  expect(brandActive).toBeGreaterThan(brandHover);

  const activeBase = board.indexOf("#board-shell .task-tool.is-active {");
  const activeHover = board.indexOf("#board-shell .task-tool.is-active:not(:disabled):hover {");
  const activePress = board.indexOf("#board-shell .task-tool.is-active:not(:disabled):active {");
  expect(activeBase).toBeGreaterThan(-1);
  expect(activeHover).toBeGreaterThan(activeBase);
  expect(activePress).toBeGreaterThan(activeHover);

  const primaryBase = board.indexOf("#board-shell :is(.task-tool[data-pane], .task-tool--primary) {");
  const primaryHover = board.indexOf("#board-shell :is(.task-tool[data-pane], .task-tool--primary):not(:disabled):hover {");
  const primaryPress = board.indexOf("#board-shell :is(.task-tool[data-pane], .task-tool--primary):not(:disabled):active {");
  const toolDisabled = board.indexOf("#board-shell .task-tool:disabled {");
  expect(primaryBase).toBeGreaterThan(-1);
  expect(primaryHover).toBeGreaterThan(primaryBase);
  expect(primaryPress).toBeGreaterThan(primaryHover);
  expect(toolDisabled).toBeGreaterThan(primaryPress);
});

test("broad frame hover excludes inline actions, copy, disabled, and current page while preserving accessibility", async () => {
  const [board, reading, conversation, taskDetail] = await Promise.all([
    readStyle("board.css"),
    readStyle("reading.css"),
    readStyle("conversation.css"),
    readStyle("task-detail.css"),
  ]);

  expect(board).toContain(
    '#board-shell :where(.frame-top, .frame-rail, #epic-sidebar, .frame-directory, [data-slot="heading"]) button:where(:not(:disabled, .board-inline-action, .frame-copy, [aria-current="page"])):hover',
  );
  expect(board).toContain(
    '#board-shell :where(.frame-top, .frame-rail, #epic-sidebar, .frame-directory, [data-slot="heading"]) button:where(:not(:disabled, .board-inline-action, .frame-copy, [aria-current="page"])):active',
  );
  expect(board).toContain("#board-shell :is(.frame-top, .frame-body, #epic-sidebar) :is(button, summary, h1):focus-visible");
  const touchBlock = board.slice(board.indexOf("@media (max-width: 760px), (pointer: coarse) {")).split("\n}")[0] ?? "";
  expect(touchBlock).toContain("#epic-sidebar .frame-all {min-height: 44px}");
  expect(board).toContain("@media (forced-colors: active)");
  expect(reading).toContain(".reader-shell :is(button, a, summary, input, textarea, select, [tabindex]):focus-visible");
  expect(reading).toContain("@media (forced-colors: active)");
  expect(reading).toContain("@media (max-width: 760px), (pointer: coarse)");
  expect(conversation).toContain("@media (forced-colors: active)");
  expect(taskDetail).toContain(".reader-shell .task-modal-toolbar button:focus-visible {outline-width: 2px; outline-offset: -2px}");
});
