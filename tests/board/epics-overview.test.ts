import { expect, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { archiveDialog } from "../../src/board/assets/components/EpicArchive.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { createEpicSidebar, createEpicsOverview, epicStatus } from "../../src/board/assets/components/EpicsOverview.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { sidebarSize } from "../../src/board/assets/runtime/sidebar.js";

test("sidebar styles support either DOM order, keyboard focus and dragging", async () => {
  const css = await Bun.file(new URL("../../src/board/assets/styles/board.css", import.meta.url)).text();
  expect(css).toContain("width: var(--sidebar-width, clamp(222px, 17vw, 256px))");
  expect(css).toContain(".frame-body:has(> #epic-sidebar:not([hidden])) > .frame-divider");
  expect(css).toContain(".frame-main:has(~ #epic-sidebar:not([hidden]))");
  expect(css).not.toMatch(/(?:#epic-sidebar|\.frame-divider)\s*\{[^}]*\border:/);
  expect(css).toContain(".frame-divider:is(:focus-visible, [data-resizing]) {z-index: 5}");
  expect(css).toMatch(/#board-shell:has\(\[data-resizing\], \[data-moving\]\)\s*\{\s*-webkit-user-select: none; user-select: none/);
  expect(css).toMatch(/\[data-slot="drawer"\]\s*\{[^}]*inset-inline: 5px auto/);
  expect(css).toContain('[data-sidebar-side="right"] [data-slot="drawer"] {inset-inline: auto 5px}');
});

test("forced colors preserve divider, hold progress and composer focus indicators", async () => {
  const forced = async (file: string) => {
    const css = await Bun.file(new URL("../../src/board/assets/styles/" + file, import.meta.url)).text();
    return css.split("@media (forced-colors: active) {")[1]?.split("\n}")[0];
  };
  const board = await forced("board.css");
  expect(board).toContain(".frame-divider::before {forced-color-adjust: none; background: ButtonText");
  expect(board).toContain("[data-toggle-sidebar]:active::after {forced-color-adjust: none; background: Highlight");
  expect(await forced("conversation.css")).toContain(":has(textarea:focus-visible) {outline: 2px solid Highlight}");
});

test("the attention shortcut has hover, press and touch styles without an ID selector", async () => {
  const css = await Bun.file(new URL("../../src/board/assets/styles/board.css", import.meta.url)).text();
  expect(css).not.toContain("#board-shell [data-jump-attention]");
  expect(css).toContain("[data-jump-attention]:hover");
  expect(css).toContain("[data-jump-attention]:active");
  expect(css).toMatch(/\(pointer: coarse\)\s*\{\s*\.board-workspace \[data-jump-attention\] \{min-height: 44px/);
});

test("the sidebar snaps to its responsive default only while dragging", () => {
  expect(sidebarSize(1120, null).width).toBe(213);
  expect(sidebarSize(1280, null).width).toBe(222);
  expect(sidebarSize(1400, null).width).toBe(238);
  expect(sidebarSize(1920, null).width).toBe(256);
  expect(sidebarSize(1280, 228, true).width).toBe(222);
  expect(sidebarSize(1280, 228).width).toBe(228);
  expect(sidebarSize(1280, 350, true).width).toBe(350);
  expect(sidebarSize(1280, -50, true).width).toBe(200);
  expect(sidebarSize(1120, 640).width).toBe(492);
  expect(sidebarSize(1920, 2000).width).toBe(640);
});

function overview(pane: string, searchQuery = "") {
  const epics = ["current", "planned", ...Array(6).fill("completed")].map((phase, index) => ({
    id: String(index), title: `Epic ${index}`, searchText: `epic ${index}`, updatedAt: index,
    progress: { phase, completed: 0, total: 2, unit: "done" },
  }));
  const container = { innerHTML: "" };
  createEpicsOverview().mount(container).update({store: {pane, searchQuery, snapshot: { epics }}});
  return container.innerHTML;
}

test("the chooser shows each current and planned epic and the four most recent completions once", () => {
  const html = overview("conversation");
  expect(html).toContain("Active epics");
  expect(html.indexOf("Active epics")).toBeLessThan(html.indexOf("Planned"));
  expect(html.indexOf("Planned")).toBeLessThan(html.indexOf("Recently archived"));
  expect(html.match(/data-open-epic=/g)).toHaveLength(6);
  const rows = [...html.matchAll(/<div class="frame-epic-row">([\s\S]*?)<\/div>/g)];
  expect(rows).toHaveLength(6);
  for (const [, row] of rows) {
    const buttons = row?.match(/<button[^>]*>[^]*?<\/button>/g) ?? [];
    const id = buttons[0]?.match(/data-open-epic="(\d+)"/)?.[1];
    expect(id).toBeDefined();
    expect(buttons[0]).toContain("frame-count");
    expect(buttons[0]).not.toContain("data-copy-epic-id");
    expect(buttons[1]).toContain('type="button"');
    expect(buttons[1]).toContain(`data-copy-epic-id="${id}"`);
    expect(buttons[1]).toContain(`aria-label="Copy epic ID for Epic ${id}"`);
    expect(buttons[1]).not.toContain("data-open-epic");
    if (id === "0" || id === "1") {
      expect(buttons[2]).toContain(`data-archive-epic="${id}"`);
      expect(buttons[2]).not.toContain("data-open-epic");
    } else expect(buttons).toHaveLength(2);
  }
  expect(html).not.toContain("Epic 2");
  expect(html).toContain('data-pane="archive"');
  expect(html).toContain('class="frame-directory-head"');
  expect(html).toContain("1 active · 1 planned · 6 archived");
  expect(html).toContain('class="frame-directory-switch" data-pane="archive"');
  for (const [, row] of rows) {
    expect(row).toContain('class="frame-epic-progress"');
    expect(row).toMatch(/class="frame-copy"[\s\S]*?<\/button>\s*<span class="sr-only" aria-live="polite"><\/span>/);
  }
});

test("directory header and rows preserve summary text, sibling actions, and empty states", () => {
  const activeHtml = overview("conversation", "epic 1");
  expect(activeHtml).toContain("1 matching epic");
  expect(activeHtml).toContain('class="frame-directory-switch" data-pane="archive"');
  const cappedHtml = overview("conversation", "epic");
  expect(cappedHtml).toContain("6 of 8 matching epics");
  const archiveHtml = overview("archive");
  expect(archiveHtml).toContain("6 archived epics");
  expect(archiveHtml).toContain('class="frame-directory-switch" data-nav="epics"');
  const archiveFiltered = overview("archive", "epic 2");
  expect(archiveFiltered).toContain("1 matching archived epic");
  const archiveEmpty = overview("archive", "epic 1");
  expect(archiveEmpty).toContain("0 matching archived epics");
  expect(archiveEmpty).toContain('<p class="frame-directory-empty">No matching epics.</p>');
  const emptyContainer = { innerHTML: "" };
  createEpicsOverview().mount(emptyContainer).update({ store: { pane: "conversation", searchQuery: "", snapshot: { epics: [] } } });
  expect(emptyContainer.innerHTML).toContain("0 epics");
  expect(emptyContainer.innerHTML).toContain('<p class="frame-directory-empty">No epics yet.</p>');
});

test("directory styles use full width, clean dividers, unified row hover, and 44px touch targets", async () => {
  const css = await Bun.file(new URL("../../src/board/assets/styles/board.css", import.meta.url)).text();
  const directoryRule = css.match(/\.frame-directory \{([^}]+)\}/)?.[1] ?? "";
  expect(directoryRule).not.toContain("max-width: 860px");
  expect(directoryRule).not.toContain("margin-inline: auto");
  expect(css).toContain('.frame-main > [data-slot="epics-overview"] {container-type: inline-size}');
  expect(css).toContain(".frame-directory-panel {");
  expect(css).toContain(".frame-directory-head {");
  expect(css).toMatch(/\.frame-epic-row \{[^}]*padding-inline: 0 12px;[^}]*border-bottom: 1px solid var\(--line\);[^}]*border-radius: 0;/s);
  expect(css).not.toMatch(/\.frame-epic-row \{[^}]*border-top:/s);
  expect(css).not.toMatch(/\.frame-epic-row \{[^}]*border-radius: 6px/s);
  expect(css).toContain(".frame-epic-row:hover {background: var(--panel)}");
  expect(css).toContain(".frame-epic-row:has(> .frame-epic:active) {background: var(--board-pressed)}");
  expect(css).toContain("#board-shell .frame-epic-row .frame-epic:is(:hover, :active) {background: transparent}");
  expect(css).toContain(".frame-copy:is(:hover, :active) .board-inline-icon {box-sizing: content-box; padding: 3px; background: var(--hover)}");
  expect(css).toContain(".frame-copy:active .board-inline-icon {background: var(--board-pressed)}");
  const touchBlock = css.slice(css.indexOf("@media (max-width: 760px), (pointer: coarse) {")).split("\n}")[0] ?? "";
  expect(touchBlock).toContain("#board-shell .frame-copy {width: 44px; height: 44px; min-width: 44px; min-height: 44px}");
  expect(touchBlock).toContain("#board-shell .frame-directory-switch {min-height: 44px; padding-inline: 12px}");
  expect(touchBlock).toMatch(/\.frame-epic-row \[data-archive-epic\] \{[^}]*flex: 0 1 auto;[^}]*max-width: 100%;[^}]*min-height: 44px;/);
  const narrowBlock = css.slice(css.indexOf("@container (max-width: 640px) {")).split("\n}")[0] ?? "";
  expect(narrowBlock).toContain(".frame-directory {");
  expect(narrowBlock).toContain(".frame-epic-row {flex-wrap: wrap;");
  expect(narrowBlock).toMatch(/#board-shell \.frame-epic-row \.frame-epic \{[^}]*flex: 1 0 100%;[^}]*min-height: 44px;/s);
});

test("a searchable archive includes older completions and excludes ongoing work", () => {
  expect(overview("archive").match(/data-open-epic=/g)).toHaveLength(6);
  expect(overview("archive")).not.toContain("data-copy-epic-id");
  expect(overview("archive", "epic 2")).toContain("Epic 2");
  expect(overview("archive", "epic 1")).toContain("No matching epics.");
});

test("the sidebar and directory compare the same epics and disclose dated closures on request", () => {
  const epic = (id: string, title: string, phase: string, createdAt: number, completed = 0) => ({
    id, title, createdAt, updatedAt: createdAt, searchText: title.toLowerCase(),
    progress: { phase, completed, total: 5, unit: "accepted" },
  });
  const first = Date.parse("2026-03-10T12:00Z");
  const second = Date.parse("2026-04-04T12:00Z");
  const epics = [
    epic("first", "Reading lists", "current", 1),
    epic("next", "Reading list", "current", 2),
    { ...epic("active", "Reading lists <shared>", "current", 3, 2), progress: {
      phase: "current", completed: 2, total: 5, unit: "accepted",
      tasks: { a: { state: "in_progress" }, b: { state: "paused" }, c: { state: "blocked", unfinishedPrerequisiteIds: ["a"] } },
    } },
    epic("planned", "Annual plans", "planned", 4),
    { ...epic("spring", "March report", "completed", second, 5), pilot: { closure: { at: first } } },
    { ...epic("summer", "April report", "completed", first, 5), pilot: { closure: { at: second } } },
  ];
  const store = { snapshot: { epics }, screen: "tasks", selectedEpicId: "active", pane: "tools" };
  function sidebar(selectedEpicId: string) {
    const target = { innerHTML: "" };
    createEpicSidebar().mount(target).update({ store: { ...store, selectedEpicId }, workspaceName: "Paper & Ink" });
    return target.innerHTML;
  }
  const main = { innerHTML: "" };
  createEpicsOverview().mount(main).update({ store });
  const html = sidebar("active");
  expect(html).not.toContain("data-copy-epic-id");
  expect(main.innerHTML).toContain('aria-label="Copy epic ID for Reading lists &lt;shared&gt;"');
  for (const rendered of [html, main.innerHTML]) {
    expect(rendered.match(/data-open-epic=/g)).toHaveLength(6);
    expect(rendered).toContain("Reading lists &lt;shared&gt;");
    expect(rendered).toContain("1 in progress · 1 waiting");
    expect(rendered).toContain("1 needs attention");
    expect(rendered).toContain("2/5 accepted");
    expect(rendered).toContain("Annual plans");
    expect(rendered.indexOf("April report")).toBeLessThan(rendered.indexOf("March report"));
    expect(rendered).toContain("Closed 4 Apr 2026");
    expect(rendered).toContain("Closed 10 Mar 2026");
  }
  expect(html).toContain("Paper &amp; Ink");
  expect(html).toContain('Active epics<span class="frame-count">3');
  expect(html).not.toContain('data-pilot-section="archived" open');
  const direct = sidebar("spring");
  expect(direct).toContain('data-pilot-section="archived" open');
  expect(direct).toMatch(/data-open-epic="spring"[^>]+aria-current="page"/);
});

test("unfinished archived epics stay searchable with real progress and never open by default", () => {
  const epic = { id: "field", title: "Field work", createdAt: 20, archived: true,
    progress: { phase: "current", completed: 1, total: 4, unit: "done" } };
  const legacy = { ...epic, id: "old", title: "Old project", status: "done", archived: false,
    progress: { ...epic.progress, phase: "completed" } };
  const active = { ...epic, id: "open", title: "Current", archived: false, createdAt: 10 };
  const { store } = createStore({ epics: [epic, legacy, active],
    ideas: [{ id: "i", title: "Old idea", status: "planned", epicId: legacy.id, revision: 1 }] });
  expect(store.selectedEpicId).toBe("open");
  const host = { innerHTML: "" };
  const view = createEpicsOverview().mount(host);
  view.update({ store: { ...store, pane: "archive" } });
  expect(host.innerHTML).toContain('aria-label="1/4 done"');
  expect(host.innerHTML).toContain('data-archive-epic="old"');
  expect(host.innerHTML).not.toContain('data-open-epic="open"');
  for (const item of store.snapshot.epics.filter((e: { archived: boolean }) => e.archived)) {
    expect(epicStatus(item).label).toBe("Archived · Unfinished");
  }
  view.update({ store: { ...store, pane: "archive", searchQuery: "field" } });
  expect(host.innerHTML).toContain("Field work");
  expect(host.innerHTML).not.toContain("Old project");
});

test("only unfinished ideas offer release, and stale or unlinked work cannot skip review", () => {
  const epic = { title: "Paper & Ink" };
  const task = { id: "t", title: "Print <copies>", status: "todo" };
  const preview = { tasks: [task], unlinkedTasks: [task], unfinishedIdeas: [], finishedIdeas: [{ title: "Design & layout" }] };
  const bare = archiveDialog(epic, preview, false);
  expect(bare).toContain("Print &lt;copies&gt;");
  expect(bare).not.toContain('type="checkbox"');
  const finished = { ...preview, tasks: [{ ...task, status: "accepted" }], unlinkedTasks: [] };
  expect(archiveDialog(epic, finished, false)).toBe("");
  expect(archiveDialog(epic, finished, true)).toContain("This epic changed");
  const mixed = archiveDialog(epic, { ...preview, unlinkedTasks: [], unfinishedIdeas: [
    { id: "a", title: "First", unfinishedTaskIds: ["t"] }, { id: "b", title: "Second", unfinishedTaskIds: ["t"] },
  ] }, false);
  expect(mixed).toContain("Design &amp; layout");
  expect(mixed.match(/data-release-idea=/g)).toHaveLength(2);
  expect(mixed).toContain("data-release-all");
  expect(mixed).not.toContain(" checked");
  expect(mixed.match(/Print &lt;copies&gt;/g)).toHaveLength(2);
});
