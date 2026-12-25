import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderTaskCard } from "../../src/board/assets/components/TaskCard.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { renderPilotTask } from "../../src/board/assets/components/PilotReview.js";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openWorksheetFixture, worksheetPlan } from "./worksheet-fixture";

test("Board and List name the reopened prerequisite once and keep the original instruction in details", () => {
  const plan = structuredClone(worksheetPlan);
  plan.pilot.deliverables.find(edge => edge.source === "preview")!.result = "Export a printable worksheet.";
  const f = openWorksheetFixture({ plan });
  try {
    f.advanceTo("reopened");
    const model = createStore(buildBoardSnapshot(new TrackerDomain(f.db)));
    model.syncState({ screen: "tasks", selectedEpicId: f.id });
    model.syncState({ boardOptions: { ...model.store.boardOptions, filter: "paused" } });
    const { taskGroups, selectedEpic } = model.getBoardState();
    const [item] = taskGroups[0].items;
    expect(item.task.id).toBe(f.ids.preview);
    for (const list of [true, false]) {
      const html = renderTaskCard({ ...item, list, tagged: true, reviewed: true });
      expect(html).toContain(">Paused<");
      expect(html).toContain('title="“Export a printable worksheet” was reopened."');
      const visible = html.replace(/<[^>]+>/gu, "");
      expect(visible).toContain("“Export a printable worksheet” was reopened.");
      expect(visible.match(/Export a printable worksheet/gu)).toHaveLength(1);
      expect(html).not.toContain("task-dependency");
    }
    const preview = selectedEpic.pilot.tasks.find((t: { id: string }) => t.id === f.ids.preview);
    expect(renderPilotTask(preview, f.id)).toContain("Recheck Export a printable worksheet. after Export a printable worksheet was reopened.");
  } finally { f.close(); }
});

describe("task card styling", () => {
  const task = {
    id: "task-1",
    title: "Review card radius",
    status: "todo",
    description: "",
    subtasks: [],
    blockedBy: [],
    updatedAt: 1_700_000_000_000,
  };

  test("shows the named owner, exact update time, changed marker and optional preview in both views", () => {
    for (const list of [true, false]) {
      const props = { task: { ...task, description: "<Brief>" }, owner: "Jo & Alex", changed: true, list };
      const html = renderTaskCard(props);
      expect(html).toContain(list ? "board-list-row" : "board-task-card");
      expect(html).toContain("Jo &amp; Alex");
      expect(html).toContain("Changed");
      expect(html).toContain('datetime="2023-11-14T22:13:20.000Z"');
      expect(html).toContain('title="Updated ');
      expect(html).not.toContain("Brief");
      expect(renderTaskCard({ ...props, descriptions: true })).toContain("&lt;Brief&gt;");
    }
  });

  test("labels unassigned work and protects reviewed and list tasks from dragging", () => {
    for (const props of [{ reviewed: true }, { list: true }]) {
      const html = renderTaskCard({ task, ...props });
      expect(html).toContain("Unassigned");
      expect(html).not.toContain("data-draggable-task");
      expect(html).toContain('data-task-id="task-1"');
    }
  });

  test("keeps mutable cards natively draggable for status drop", () => {
    const html = renderTaskCard({ task, isMutating: false });

    expect(html).toContain('draggable="true"');
    expect(html).toContain('data-draggable-task="true"');
  });

  test("disables native dragging while a mutation is in flight", () => {
    const html = renderTaskCard({ task, isMutating: true });

    expect(html).toContain('draggable="false"');
    expect(html).not.toContain("data-draggable-task");
  });
});
