import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runSubtask } from "../../src/commands/subtask";
import { withLegacyMutations } from "../fixtures/legacy";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-subtask-"));
  tempDirs.push(workspace);
  return workspace;
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("subtask command", (): void => {
  test("list defaults to table and supports compact view", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      m.createSubtask({ taskId, title: "A subtask", description: "" });
      return taskId;
    });

    const listedDefault = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId] });
    expect(listedDefault.ok).toBeTrue();
    expect(listedDefault.human).toContain("ID");
    expect(listedDefault.human).toContain("TASK");

    const listedCompact = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--view", "compact"] });
    expect(listedCompact.ok).toBeTrue();
    expect(listedCompact.human).toContain("task=");
  });

  test("default list returns only open statuses and max 10", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return taskId;
    });

    for (let index = 0; index < 9; index += 1) {
      withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: `Todo ${index}`, status: "todo", description: "" }));
    }

    withLegacyMutations(cwd, m => {
      m.createSubtask({ taskId, title: "In progress", status: "in_progress", description: "" });
      m.createSubtask({ taskId, title: "In-progress-2", status: "in_progress", description: "" });
    });

    for (let index = 0; index < 5; index += 1) {
      withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: `Done ${index}`, status: "done", description: "" }));
    }

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId] });
    expect(listed.ok).toBeTrue();

    const subtasks = (listed.data as { subtasks: Array<{ status: string }> }).subtasks;
    expect(subtasks.length).toBe(10);
    expect(subtasks.every((subtask) => subtask.status === "in_progress" || subtask.status === "todo")).toBeTrue();
  });

  test("list --status done returns done items", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      m.createSubtask({ taskId, title: "Done", status: "done", description: "" });
      m.createSubtask({ taskId, title: "Todo", status: "todo", description: "" });
      return taskId;
    });

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--status", "done"] });
    expect(listed.ok).toBeTrue();

    const statuses = (listed.data as { subtasks: Array<{ status: string }> }).subtasks.map((subtask) => subtask.status);
    expect(statuses).toEqual(["done"]);
  });

  test("list uses id tie-break when timestamps match", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return taskId;
    });
    const originalNow = Date.now;
    Date.now = (): number => 1_700_000_000_000;

    try {
      withLegacyMutations(cwd, m => {
        m.createSubtask({ taskId, title: "C", status: "todo", description: "" });
        m.createSubtask({ taskId, title: "A", status: "todo", description: "" });
        m.createSubtask({ taskId, title: "B", status: "todo", description: "" });
      });
    } finally {
      Date.now = originalNow;
    }

    const listed = await runSubtask({ cwd, mode: "toon", args: ["list", "--task", taskId, "--all"] });
    expect(listed.ok).toBeTrue();

    const ids = (listed.data as { subtasks: Array<{ id: string }> }).subtasks.map((subtask) => subtask.id);
    expect(ids).toEqual([...ids].sort());
  });

  test("list --all includes done items and bypasses default limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return taskId;
    });

    for (let index = 0; index < 12; index += 1) {
      withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: `Subtask ${index}`, status: index % 2 === 0 ? "done" : "todo", description: "" }));
    }

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--all"] });
    expect(listed.ok).toBeTrue();

    const subtasks = (listed.data as { subtasks: Array<{ status: string }> }).subtasks;
    expect(subtasks.length).toBe(12);
    expect(subtasks.some((subtask) => subtask.status === "done")).toBeTrue();
  });

  test("machine list exposes pagination metadata", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return taskId;
    });

    for (let index = 0; index < 3; index += 1) {
      withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: `Subtask ${index}`, status: "todo", description: "" }));
    }

    const firstPage = await runSubtask({
      cwd,
      mode: "toon",
      args: ["list", "--task", taskId, "--status", "todo", "--limit", "2"],
    });
    expect(firstPage.ok).toBeTrue();
    expect(firstPage.meta).toMatchObject({
      pagination: { hasMore: true, nextCursor: "2" },
      defaults: { statuses: null, limit: null, cursor: 0, view: "table" },
      filters: { taskId, statuses: ["todo"], includeAll: false },
      truncation: { applied: true, returned: 2, limit: 2 },
    });
    expect((firstPage.data as { subtasks: unknown[] }).subtasks.length).toBe(2);

    const secondPage = await runSubtask({
      cwd,
      mode: "toon",
      args: ["list", "--task", taskId, "--status", "todo", "--limit", "2", "--cursor", "2"],
    });
    expect(secondPage.ok).toBeTrue();
    expect(secondPage.meta).toMatchObject({
      pagination: { hasMore: false, nextCursor: null },
      defaults: { statuses: null, limit: null, cursor: null, view: "table" },
      filters: { taskId, statuses: ["todo"], includeAll: false },
      truncation: { applied: false, returned: 1, limit: 2 },
    });
    expect((secondPage.data as { subtasks: unknown[] }).subtasks.length).toBe(1);
  });

  test("list rejects --all with --status", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runSubtask({ cwd, mode: "human", args: ["list", "--all", "--status", "done"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("list rejects --all with --limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runSubtask({ cwd, mode: "human", args: ["list", "--all", "--limit", "5"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("list rejects invalid --limit values", async (): Promise<void> => {
    const cwd = createWorkspace();

    const zeroLimit = await runSubtask({ cwd, mode: "human", args: ["list", "--limit", "0"] });
    expect(zeroLimit.ok).toBeFalse();
    expect(zeroLimit.error?.code).toBe("invalid_input");

    const nonNumericLimit = await runSubtask({ cwd, mode: "human", args: ["list", "--limit", "abc"] });
    expect(nonNumericLimit.ok).toBeFalse();
    expect(nonNumericLimit.error?.code).toBe("invalid_input");

    const leadingZeroLimit = await runSubtask({ cwd, mode: "human", args: ["list", "--limit", "01"] });
    expect(leadingZeroLimit.ok).toBeFalse();
    expect(leadingZeroLimit.error?.code).toBe("invalid_input");
  });

  test("errors when value-required subtask options are missing values", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return taskId;
    });

    const missingView = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--view"] });
    expect(missingView.ok).toBeFalse();
    expect(missingView.error?.code).toBe("invalid_input");
    expect((missingView.data as { option: string }).option).toBe("view");
  });

  test("search keeps subtask literals and no-match stable", async (): Promise<void> => {
    const cwd = createWorkspace();
    const literalSearch = "(alpha)+?";
    const subtaskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      const subtaskId = m.createSubtask({ taskId, title: `Subtask ${literalSearch}`, description: `Desc ${literalSearch}` }).id;
      m.createSubtask({ taskId, title: `Sibling ${literalSearch}`, description: `Sibling ${literalSearch}` });
      return subtaskId;
    });

    const search = await runSubtask({ cwd, mode: "toon", args: ["search", subtaskId, literalSearch] });
    expect(search.ok).toBeTrue();
    expect((search.data as { scope: { kind: string; id: string } }).scope).toEqual({ kind: "subtask", id: subtaskId });
    expect((search.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number } }).summary).toEqual({
      matchedEntities: 1,
      matchedFields: 2,
      totalMatches: 2,
    });
    expect(search.human).toContain(`title(1) "Subtask ${literalSearch}"`);
    expect(((search.data as { matches: Array<{ fields: Array<{ field: string; snippet: string }> }> }).matches[0]?.fields[1])).toMatchObject({
      field: "description",
      snippet: `Desc ${literalSearch}`,
    });
  });

  test("show returns the subtask record with parent task id and title", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { taskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      const subtaskId = m.createSubtask({ taskId, title: "A subtask", description: "subtask desc", status: "in_progress" }).id;
      return { taskId, subtaskId };
    });

    const shown = await runSubtask({ cwd, mode: "toon", args: ["show", subtaskId] });
    expect(shown.ok).toBeTrue();
    expect(shown.command).toBe("subtask.show");
    expect((shown.data as { subtask: Record<string, unknown> }).subtask).toMatchObject({
      id: subtaskId,
      taskId,
      title: "A subtask",
      description: "subtask desc",
      status: "in_progress",
    });
    expect((shown.data as { parentTask: unknown }).parentTask).toEqual({
      id: taskId,
      title: "Implement",
    });
  });

  test("show renders subtask and parent task tables in human mode", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { taskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      const subtaskId = m.createSubtask({ taskId, title: "A subtask", description: "subtask desc" }).id;
      return { taskId, subtaskId };
    });

    const shown = await runSubtask({ cwd, mode: "human", args: ["show", subtaskId] });
    expect(shown.ok).toBeTrue();
    expect(shown.human).toContain("SUBTASK");
    expect(shown.human).toContain("PARENT TASK");
    expect(shown.human).toContain(subtaskId);
    expect(shown.human).toContain(taskId);
    expect(shown.human).toContain("todo");
    expect(shown.human).toContain("Implement");
  });

  test("show returns not_found for an unknown subtask id", async (): Promise<void> => {
    const cwd = createWorkspace();
    withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" }));

    const shown = await runSubtask({ cwd, mode: "toon", args: ["show", "00000000-0000-0000-0000-000000000000"] });
    expect(shown.ok).toBeFalse();
    expect(shown.error?.code).toBe("not_found");
    expect((shown.data as { id: string }).id).toBe("00000000-0000-0000-0000-000000000000");
  });

  test("show returns wrong_entity_type with a hint for task and epic ids", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { epicId, taskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "task desc" }).id;
      return { epicId, taskId };
    });

    const shownTask = await runSubtask({ cwd, mode: "toon", args: ["show", taskId] });
    expect(shownTask.ok).toBeFalse();
    expect(shownTask.error?.code).toBe("wrong_entity_type");
    expect(shownTask.human).toContain(`trekoon task show ${taskId}`);
    expect(shownTask.data as Record<string, unknown>).toMatchObject({
      expected: "subtask",
      actual: "task",
      hint: `trekoon task show ${taskId}`,
    });

    const shownEpic = await runSubtask({ cwd, mode: "toon", args: ["show", epicId] });
    expect(shownEpic.ok).toBeFalse();
    expect(shownEpic.error?.code).toBe("wrong_entity_type");
    expect(shownEpic.human).toContain(`trekoon epic show ${epicId}`);
    expect(shownEpic.data as Record<string, unknown>).toMatchObject({
      expected: "subtask",
      actual: "epic",
      hint: `trekoon epic show ${epicId}`,
    });
  });
});
