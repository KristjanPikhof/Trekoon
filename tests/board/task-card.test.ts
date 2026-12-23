import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderTaskCard } from "../../src/board/assets/components/TaskCard.js";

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
