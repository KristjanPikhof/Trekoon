import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";

import { runDep } from "../../src/commands/dep";
import { runEpic } from "../../src/commands/epic";
import { runSubtask } from "../../src/commands/subtask";
import { runTask } from "../../src/commands/task";
import { resolveStoragePaths } from "../../src/storage/path";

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
  test("description is optional on create", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });
    expect(created.ok).toBeTrue();
    expect((created.data as { subtask: { description: string; status: string } }).subtask.description).toBe("");
    expect((created.data as { subtask: { status: string } }).subtask.status).toBe("todo");
  });

  test("supports list/update/delete", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { subtasks: unknown[] }).subtasks.length).toBe(1);

    const updated = await runSubtask({ cwd, mode: "human", args: ["update", subtaskId, "--status", "in_progress"] });
    expect(updated.ok).toBeTrue();
    expect((updated.data as { subtask: { status: string } }).subtask.status).toBe("in_progress");

    const removed = await runSubtask({ cwd, mode: "human", args: ["delete", subtaskId] });
    expect(removed.ok).toBeTrue();
  });

  test("accepts --desc as description alias for create and update", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", taskId, "--title", "A subtask", "--desc", "first desc"],
    });
    expect(created.ok).toBeTrue();
    const subtaskId = (created.data as { subtask: { id: string; description: string } }).subtask.id;
    expect((created.data as { subtask: { description: string } }).subtask.description).toBe("first desc");

    const updated = await runSubtask({
      cwd,
      mode: "toon",
      args: ["update", subtaskId, "--desc", "next desc"],
    });
    expect(updated.ok).toBeTrue();
    expect((updated.data as { subtask: { description: string } }).subtask.description).toBe("next desc");
  });

  test("create-many creates subtasks in input order with compact mappings", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        "--task",
        taskId,
        "--subtask",
        "seed-1|First|Desc one|todo",
        "--subtask",
        "seed-2|Second|Desc two|done",
      ],
    });

    expect(created.ok).toBeTrue();
    expect((created.data as { subtasks: Array<{ title: string; status: string }> }).subtasks).toMatchObject([
      { title: "First", status: "todo" },
      { title: "Second", status: "done" },
    ]);
    expect((created.data as { result: { mappings: Array<{ kind: string; tempKey: string; id: string }> } }).result.mappings).toMatchObject([
      { kind: "subtask", tempKey: "seed-1" },
      { kind: "subtask", tempKey: "seed-2" },
    ]);
    expect(created.human.indexOf("First")).toBeLessThan(created.human.indexOf("Second"));
  });

  test("create-many accepts 3-field subtask specs and defaults missing status to todo", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        "--task",
        taskId,
        "--subtask",
        "seed-1|First|Desc one",
        "--subtask",
        "seed-2|Second|Desc two|done",
      ],
    });

    expect(created.ok).toBeTrue();
    expect((created.data as { subtasks: Array<{ title: string; status: string }> }).subtasks).toMatchObject([
      { title: "First", status: "todo" },
      { title: "Second", status: "done" },
    ]);
  });

  test("create-many rejects 5-field subtask specs as invalid_input", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        "--task",
        taskId,
        "--subtask",
        "seed-1|First|Desc|todo|extra",
      ],
    });

    expect(created.ok).toBeFalse();
    expect(created.error?.code).toBe("invalid_input");
    expect(created.human).toContain("Subtask specs must use");
  });

  test("create-many prevalidates full batch before inserting subtasks", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        "--task",
        taskId,
        "--subtask",
        "seed-1|First|Desc one|todo",
        "--subtask",
        "seed-2||Desc two|done",
      ],
    });

    expect(created.ok).toBeFalse();
    expect(created.error?.code).toBe("invalid_input");

    const listed = await runSubtask({ cwd, mode: "toon", args: ["list", "--task", taskId, "--all"] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { subtasks: unknown[] }).subtasks).toEqual([]);
  });

  test("create-many accepts positional task id and rejects duplicate temp keys atomically", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        taskId,
        "--subtask",
        "seed-1|First|Desc one|todo",
        "--subtask",
        "seed-1|Second|Desc two|done",
      ],
    });

    expect(created.ok).toBeFalse();
    expect(created.error?.code).toBe("invalid_input");
    expect(created.human).toContain("Duplicate temp key 'seed-1'");

    const listed = await runSubtask({ cwd, mode: "toon", args: ["list", "--task", taskId, "--all"] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { subtasks: unknown[] }).subtasks).toEqual([]);
  });

  test("create-many rejects conflicting positional task id and --task", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const firstTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const secondTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Review", "--description", "task desc"],
    });
    const firstTaskId = (firstTask.data as { task: { id: string } }).task.id;
    const secondTaskId = (secondTask.data as { task: { id: string } }).task.id;

    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: [
        "create-many",
        firstTaskId,
        "--task",
        secondTaskId,
        "--subtask",
        "seed-1|First|Desc one|todo",
      ],
    });

    expect(created.ok).toBeFalse();
    expect(created.error?.code).toBe("invalid_input");
    expect(created.human).toContain("Conflicting task ids for subtask create-many");
  });

  test("list defaults to table and supports compact view", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });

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
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    for (let index = 0; index < 9; index += 1) {
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", `Todo ${index}`, "--status", "todo"],
      });
    }

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "In progress", "--status", "in_progress"],
    });

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "In-progress-2", "--status", "in_progress"],
    });

    for (let index = 0; index < 5; index += 1) {
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", `Done ${index}`, "--status", "done"],
      });
    }

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId] });
    expect(listed.ok).toBeTrue();

    const subtasks = (listed.data as { subtasks: Array<{ status: string }> }).subtasks;
    expect(subtasks.length).toBe(10);
    expect(subtasks.every((subtask) => subtask.status === "in_progress" || subtask.status === "todo")).toBeTrue();
  });

  test("list --status done returns done items", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Done", "--status", "done"],
    });
    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Todo", "--status", "todo"],
    });

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--status", "done"] });
    expect(listed.ok).toBeTrue();

    const statuses = (listed.data as { subtasks: Array<{ status: string }> }).subtasks.map((subtask) => subtask.status);
    expect(statuses).toEqual(["done"]);
  });

  test("list uses id tie-break when timestamps match", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const originalNow = Date.now;
    Date.now = (): number => 1_700_000_000_000;

    try {
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", "C", "--status", "todo"],
      });
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", "A", "--status", "todo"],
      });
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", "B", "--status", "todo"],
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
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    for (let index = 0; index < 12; index += 1) {
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", `Subtask ${index}`, "--status", index % 2 === 0 ? "done" : "todo"],
      });
    }

    const listed = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--all"] });
    expect(listed.ok).toBeTrue();

    const subtasks = (listed.data as { subtasks: Array<{ status: string }> }).subtasks;
    expect(subtasks.length).toBe(12);
    expect(subtasks.some((subtask) => subtask.status === "done")).toBeTrue();
  });

  test("machine list exposes pagination metadata", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    for (let index = 0; index < 3; index += 1) {
      await runSubtask({
        cwd,
        mode: "human",
        args: ["create", "--task", taskId, "--title", `Subtask ${index}`, "--status", "todo"],
      });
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
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const missingTask = await runSubtask({ cwd, mode: "human", args: ["create", "--task", "--title", "A subtask"] });
    expect(missingTask.ok).toBeFalse();
    expect(missingTask.error?.code).toBe("invalid_input");
    expect((missingTask.data as { option: string }).option).toBe("task");

    const missingView = await runSubtask({ cwd, mode: "human", args: ["list", "--task", taskId, "--view"] });
    expect(missingView.ok).toBeFalse();
    expect(missingView.error?.code).toBe("invalid_input");
    expect((missingView.data as { option: string }).option).toBe("view");

    const missingIds = await runSubtask({ cwd, mode: "human", args: ["update", "--ids", "--append", "note"] });
    expect(missingIds.ok).toBeFalse();
    expect(missingIds.error?.code).toBe("invalid_input");
    expect((missingIds.data as { option: string }).option).toBe("ids");
  });

  test("bulk update supports --ids with --append and --status", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const first = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });
    const second = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "B subtask"] });
    const firstId = (first.data as { subtask: { id: string } }).subtask.id;
    const secondId = (second.data as { subtask: { id: string } }).subtask.id;

    const updated = await runSubtask({
      cwd,
      mode: "human",
      args: ["update", "--ids", `${firstId},${secondId}`, "--append", "follow policy", "--status", "blocked"],
    });

    expect(updated.ok).toBeTrue();
    expect((updated.data as { ids: string[] }).ids).toEqual([firstId, secondId]);
    const subtasks = (updated.data as { subtasks: Array<{ description: string; status: string }> }).subtasks;
    expect(subtasks[0]?.description).toContain("follow policy");
    expect(subtasks[1]?.description).toContain("follow policy");
    expect(subtasks[0]?.status).toBe("blocked");
    expect(subtasks[1]?.status).toBe("blocked");
  });

  test("returns database_busy when bulk update hits a SQLite lock", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;
    const lockHolder = new Database(resolveStoragePaths(cwd).databaseFile);

    try {
      lockHolder.query("PRAGMA busy_timeout = 1;").run();
      lockHolder.query("BEGIN EXCLUSIVE;").run();

      const updated = await runSubtask({
        cwd,
        mode: "toon",
        args: ["update", "--ids", subtaskId, "--append", "follow policy"],
      });

      expect(updated.ok).toBeFalse();
      expect(updated.error?.code).toBe("database_busy");
      expect(updated.error?.message).toContain("Trekoon database is busy:");
      expect(updated.error?.message).toMatch(/locked|busy/i);
      expect(updated.data).toEqual(
        expect.objectContaining({
          code: "database_busy",
          reason: "database_busy",
          databaseMessage: expect.stringMatching(/locked|busy/i),
        }),
      );
    } finally {
      lockHolder.query("ROLLBACK;").run();
      lockHolder.close(false);
    }
  });

  test("bulk update rejects --all with --ids", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const created = await runSubtask({ cwd, mode: "human", args: ["create", "--task", taskId, "--title", "A subtask"] });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

    const result = await runSubtask({
      cwd,
      mode: "human",
      args: ["update", "--all", "--ids", subtaskId, "--append", "follow policy"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("update <id> --all behaves like a validated single-subtask status update", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", taskId, "--title", "A subtask", "--status", "todo"],
    });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

    const updated = await runSubtask({ cwd, mode: "toon", args: ["update", subtaskId, "--all", "--status", "todo"] });
    expect(updated.ok).toBeTrue();
    expect((updated.data as { subtask: { id: string; status: string } }).subtask).toMatchObject({
      id: subtaskId,
      status: "todo",
    });
  });

  test("update <id> --all rejects non-status cascade fields", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const created = await runSubtask({ cwd, mode: "toon", args: ["create", "--task", taskId, "--title", "A subtask"] });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

    const invalidStatus = await runSubtask({ cwd, mode: "toon", args: ["update", subtaskId, "--all", "--status", "blocked"] });
    expect(invalidStatus.ok).toBeFalse();
    expect(invalidStatus.error?.code).toBe("invalid_input");

    const withAppend = await runSubtask({
      cwd,
      mode: "toon",
      args: ["update", subtaskId, "--all", "--status", "done", "--append", "note"],
    });
    expect(withAppend.ok).toBeFalse();
    expect(withAppend.error?.code).toBe("invalid_input");

    const withOwner = await runSubtask({
      cwd,
      mode: "toon",
      args: ["update", subtaskId, "--all", "--status", "done", "--owner", "owner-lane"],
    });
    expect(withOwner.ok).toBeFalse();
    expect(withOwner.error?.code).toBe("invalid_input");
    expect((withOwner.data as { fields: { owner: boolean } }).fields.owner).toBeTrue();
  });

  test("update blocks in_progress/done when dependencies unresolved", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const blockedSubtask = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Blocked subtask", "--status", "todo"],
    });
    const blockerSubtask = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Blocker subtask", "--status", "todo"],
    });
    const blockedSubtaskId = (blockedSubtask.data as { subtask: { id: string } }).subtask.id;
    const blockerSubtaskId = (blockerSubtask.data as { subtask: { id: string } }).subtask.id;

    await runDep({ cwd, mode: "human", args: ["add", blockedSubtaskId, blockerSubtaskId] });

    const inProgress = await runSubtask({
      cwd,
      mode: "toon",
      args: ["update", blockedSubtaskId, "--status", "in_progress"],
    });
    expect(inProgress.ok).toBeFalse();
    expect(inProgress.error?.code).toBe("dependency_blocked");
    expect((inProgress.data as { unresolvedDependencyCount: number }).unresolvedDependencyCount).toBe(1);
    expect((inProgress.data as { unresolvedDependencyIds: string[] }).unresolvedDependencyIds).toEqual([blockerSubtaskId]);

    const done = await runSubtask({ cwd, mode: "toon", args: ["update", blockedSubtaskId, "--status", "done"] });
    expect(done.ok).toBeFalse();
    expect(done.error?.code).toBe("status_transition_invalid");
  });

  test("update allows done once dependencies are done", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const blockedSubtask = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Blocked subtask", "--status", "todo"],
    });
    const blockerSubtask = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Blocker subtask", "--status", "todo"],
    });
    const blockedSubtaskId = (blockedSubtask.data as { subtask: { id: string } }).subtask.id;
    const blockerSubtaskId = (blockerSubtask.data as { subtask: { id: string } }).subtask.id;

    await runDep({ cwd, mode: "human", args: ["add", blockedSubtaskId, blockerSubtaskId] });
    await runSubtask({ cwd, mode: "human", args: ["update", blockerSubtaskId, "--status", "in_progress"] });
    await runSubtask({ cwd, mode: "human", args: ["update", blockerSubtaskId, "--status", "done"] });

    const updated = await runSubtask({ cwd, mode: "toon", args: ["update", blockedSubtaskId, "--status", "in_progress"] });
    expect(updated.ok).toBeTrue();
    expect((updated.data as { subtask: { status: string } }).subtask.status).toBe("in_progress");
  });

  test("search and replace keep subtask literals and no-match stable", async (): Promise<void> => {
    const cwd = createWorkspace();
    const literalSearch = "(alpha)+?";
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const subtaskCreated = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", `Subtask ${literalSearch}`, "--description", `Desc ${literalSearch}`],
    });
    const subtaskId = (subtaskCreated.data as { subtask: { id: string } }).subtask.id;

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", `Sibling ${literalSearch}`, "--description", `Sibling ${literalSearch}`],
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

    const invalidMode = await runSubtask({
      cwd,
      mode: "toon",
      args: ["replace", subtaskId, "--search", literalSearch, "--replace", "beta", "--preview", "--apply"],
    });
    expect(invalidMode.ok).toBeFalse();
    expect(invalidMode.error?.code).toBe("invalid_input");

    const preview = await runSubtask({
      cwd,
      mode: "toon",
      args: ["replace", subtaskId, "--search", literalSearch, "--replace", "beta", "--fields", "title"],
    });
    expect(preview.ok).toBeTrue();
    expect((preview.data as { query: { search: string; replace: string; fields: string[]; mode: string } }).query).toEqual({
      search: literalSearch,
      replace: "beta",
      fields: ["title"],
      mode: "preview",
    });
    expect((preview.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number; mode: string } }).summary).toEqual({
      matchedEntities: 1,
      matchedFields: 1,
      totalMatches: 1,
      mode: "preview",
    });

    const noMatch = await runSubtask({
      cwd,
      mode: "toon",
      args: ["replace", subtaskId, "--search", "missing literal", "--replace", "beta", "--fields", "title", "--preview"],
    });
    expect(noMatch.ok).toBeTrue();
    expect((noMatch.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number; mode: string } }).summary).toEqual({
      matchedEntities: 0,
      matchedFields: 0,
      totalMatches: 0,
      mode: "preview",
    });
    expect((noMatch.data as { matches: unknown[] }).matches).toEqual([]);

    const applied = await runSubtask({
      cwd,
      mode: "toon",
      args: ["replace", subtaskId, "--search", literalSearch, "--replace", "beta", "--fields", "title", "--apply"],
    });
    expect(applied.ok).toBeTrue();
    expect((applied.data as { query: { mode: string } }).query.mode).toBe("apply");
    expect(applied.human).toContain('title(1) "Subtask beta"');
    expect(((applied.data as { matches: Array<{ fields: Array<{ field: string; snippet: string }> }> }).matches[0]?.fields[0])).toMatchObject({
      field: "title",
      snippet: "Subtask beta",
    });

    const updated = await runSubtask({ cwd, mode: "toon", args: ["list", "--task", taskId, "--all"] });
    const updatedSubtask = (updated.data as { subtasks: Array<{ title: string; description: string }> }).subtasks[0];
    const siblingSubtask = (updated.data as { subtasks: Array<{ title: string; description: string }> }).subtasks[1];
    expect(updatedSubtask?.title).toBe("Subtask beta");
    expect(updatedSubtask?.description).toBe(`Desc ${literalSearch}`);
    expect(siblingSubtask?.title).toBe(`Sibling ${literalSearch}`);
    expect(siblingSubtask?.description).toBe(`Sibling ${literalSearch}`);
  });

  test("show returns the subtask record with parent task id and title", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const created = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", taskId, "--title", "A subtask", "--description", "subtask desc", "--status", "in_progress"],
    });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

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
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;
    const created = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "A subtask", "--description", "subtask desc"],
    });
    const subtaskId = (created.data as { subtask: { id: string } }).subtask.id;

    const shown = await runSubtask({ cwd, mode: "human", args: ["show", subtaskId] });
    expect(shown.ok).toBeTrue();
    expect(shown.human).toContain("SUBTASK");
    expect(shown.human).toContain("PARENT TASK");
    expect(shown.human).toContain(subtaskId);
    expect(shown.human).toContain(taskId);
    expect(shown.human).toContain("A subtask");
    expect(shown.human).toContain("Implement");
  });

  test("show returns not_found for an unknown subtask id", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    expect(epicCreated.ok).toBeTrue();

    const shown = await runSubtask({ cwd, mode: "toon", args: ["show", "00000000-0000-0000-0000-000000000000"] });
    expect(shown.ok).toBeFalse();
    expect(shown.error?.code).toBe("not_found");
    expect((shown.data as { id: string }).id).toBe("00000000-0000-0000-0000-000000000000");
  });

  test("show returns wrong_entity_type with a hint for task and epic ids", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicCreated = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;
    const taskCreated = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "task desc"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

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
