import { expect, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createEpicSidebar, createEpicsOverview } from "../../src/board/assets/components/EpicsOverview.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { sidebarSize } from "../../src/board/assets/runtime/sidebar.js";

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
  expect(html.indexOf("Planned")).toBeLessThan(html.indexOf("Recently completed"));
  expect(html.match(/data-open-epic=/g)).toHaveLength(6);
  expect(html).not.toContain("Epic 2");
  expect(html).toContain('data-pane="archive"');
});

test("a searchable archive includes older completions and excludes ongoing work", () => {
  expect(overview("archive").match(/data-open-epic=/g)).toHaveLength(6);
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
