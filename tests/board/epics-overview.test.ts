import { expect, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createEpicsOverview } from "../../src/board/assets/components/EpicsOverview.js";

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
  expect(html.indexOf("Current")).toBeLessThan(html.indexOf("Planned"));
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
