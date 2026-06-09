import { readFileSync } from "node:fs";
import { join } from "node:path";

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
    updatedAt: 1_700_000_000,
  };

  test("uses a rounded class that is defined in the board stylesheet", () => {
    const html = renderTaskCard({
      task,
    });
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");

    expect(html).toContain("board-task-card");
    expect(html).toContain("rounded-xl");
    expect(cssSource).toMatch(/\.rounded-xl\s*\{\s*border-radius:\s*0\.75rem;\s*\}/);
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
