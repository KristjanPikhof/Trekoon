import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { withLegacyMutations } from "../fixtures/legacy";
import { runTask } from "../../src/commands/task";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-task-"));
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

describe("task command", (): void => {
  test("task show preserves owner in tree payload and compact human output", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Owned", description: "desc", owner: "owner-lane" }).id;
      return taskId;
    });

    const shown = await runTask({ cwd, mode: "toon", args: ["show", taskId] });

    expect(shown.ok).toBeTrue();
    expect((shown.data as { task: { owner: string | null } }).task.owner).toBe("owner-lane");
    expect(shown.human).toContain("owner=owner-lane");
  });

  test("task show --all returns subtasks with descriptions", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "build it" }).id;
      m.createSubtask({ taskId, title: "Do part A", description: "subtask details" });
      return taskId;
    });

    const shown = await runTask({ cwd, mode: "toon", args: ["show", taskId, "--all"] });
    expect(shown.ok).toBeTrue();

    const task = (shown.data as { task: { description: string; subtasks: Array<{ description: string }> } }).task;
    expect(task.description).toBe("build it");
    expect(task.subtasks.length).toBe(1);
    expect(task.subtasks[0]?.description).toBe("subtask details");
    expect(shown.data).not.toHaveProperty("subtasksCount");
    expect(shown.data).not.toHaveProperty("includeAll");
    expect(shown.meta).toBeUndefined();
  });

  test("show defaults to tree in machine mode", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "build it" }).id;
      m.createSubtask({ taskId, title: "Do part A", description: "subtask details" });
      return taskId;
    });

    const shown = await runTask({ cwd, mode: "toon", args: ["show", taskId] });
    expect(shown.ok).toBeTrue();
    expect(shown.human).toContain("subtask");
    expect(shown.human).not.toContain("desc=");
  });

  test("list defaults to table and show supports table view", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "build it" }).id;
      return taskId;
    });

    const listed = await runTask({ cwd, mode: "human", args: ["list"] });
    expect(listed.ok).toBeTrue();
    expect(listed.human).toContain("ID");
    expect(listed.human).toContain("EPIC");
    expect(listed.human).toContain("TITLE");

    const shown = await runTask({ cwd, mode: "human", args: ["show", taskId, "--view", "table"] });
    expect(shown.ok).toBeTrue();
    expect(shown.human).toContain("TASK");
    expect(shown.human).toContain("SUBTASKS");
    expect(shown.human).toContain("DESCRIPTION");
  });

  test("default list returns only open statuses and max 10", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;

    for (let index = 0; index < 9; index += 1) {
      withLegacyMutations(cwd, m => m.createTask({ epicId, title: `Todo ${index}`, description: "todo", status: "todo" }));
    }

    withLegacyMutations(cwd, m => {
      m.createTask({ epicId, title: "In progress", description: "active", status: "in_progress" });
      m.createTask({ epicId, title: "In-progress-2", description: "active", status: "in_progress" });
    });

    for (let index = 0; index < 5; index += 1) {
      withLegacyMutations(cwd, m => m.createTask({ epicId, title: `Done ${index}`, description: "done", status: "done" }));
    }

    const listed = await runTask({ cwd, mode: "human", args: ["list"] });
    expect(listed.ok).toBeTrue();

    const tasks = (listed.data as { tasks: Array<{ status: string }> }).tasks;
    expect(tasks.length).toBe(10);
    expect(tasks.every((task) => task.status === "in_progress" || task.status === "todo")).toBeTrue();
  });

  test("default ordering puts in_progress before todo", async (): Promise<void> => {
    const cwd = createWorkspace();
    withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      m.createTask({ epicId, title: "Todo", description: "todo", status: "todo" });
      m.createTask({ epicId, title: "In progress 1", description: "active", status: "in_progress" });
      m.createTask({ epicId, title: "In progress 2", description: "active", status: "in_progress" });
    });

    const listed = await runTask({ cwd, mode: "human", args: ["list"] });
    expect(listed.ok).toBeTrue();

    const statuses = (listed.data as { tasks: Array<{ status: string }> }).tasks.map((task) => task.status);
    expect(statuses).toEqual(["in_progress", "in_progress", "todo"]);
  });

  test("list uses id tie-break when timestamps match", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;
    const originalNow = Date.now;
    Date.now = (): number => 1_700_000_000_000;

    try {
      withLegacyMutations(cwd, m => {
        m.createTask({ epicId, title: "C", description: "desc", status: "todo" });
        m.createTask({ epicId, title: "A", description: "desc", status: "todo" });
        m.createTask({ epicId, title: "B", description: "desc", status: "todo" });
      });
    } finally {
      Date.now = originalNow;
    }

    const listed = await runTask({ cwd, mode: "toon", args: ["list", "--all"] });
    expect(listed.ok).toBeTrue();

    const ids = (listed.data as { tasks: Array<{ id: string }> }).tasks.map((task) => task.id);
    expect(ids).toEqual([...ids].sort());
  });

  test("list --status done returns done items", async (): Promise<void> => {
    const cwd = createWorkspace();
    withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      m.createTask({ epicId, title: "Done", description: "done", status: "done" });
      m.createTask({ epicId, title: "Todo", description: "todo", status: "todo" });
    });

    const listed = await runTask({ cwd, mode: "human", args: ["list", "--status", "done"] });
    expect(listed.ok).toBeTrue();

    const statuses = (listed.data as { tasks: Array<{ status: string }> }).tasks.map((task) => task.status);
    expect(statuses).toEqual(["done"]);
  });

  test("list --all includes done items and bypasses default limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;

    for (let index = 0; index < 12; index += 1) {
      withLegacyMutations(cwd, m => m.createTask({ epicId, title: `Task ${index}`, description: "desc", status: index % 2 === 0 ? "done" : "todo" }));
    }

    const listed = await runTask({ cwd, mode: "human", args: ["list", "--all"] });
    expect(listed.ok).toBeTrue();

    const tasks = (listed.data as { tasks: Array<{ status: string }> }).tasks;
    expect(tasks.length).toBe(12);
    expect(tasks.some((task) => task.status === "done")).toBeTrue();
  });

  test("machine list exposes pagination metadata", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;

    for (let index = 0; index < 3; index += 1) {
      withLegacyMutations(cwd, m => m.createTask({ epicId, title: `Task ${index}`, description: "desc", status: "todo" }));
    }

    const firstPage = await runTask({ cwd, mode: "toon", args: ["list", "--status", "todo", "--limit", "2"] });
    expect(firstPage.ok).toBeTrue();
    expect(firstPage.meta).toMatchObject({
      pagination: { hasMore: true, nextCursor: "2" },
      defaults: { statuses: null, limit: null, cursor: 0, view: "table" },
      filters: { statuses: ["todo"], includeAll: false },
      truncation: { applied: true, returned: 2, limit: 2 },
    });
    expect((firstPage.data as { tasks: unknown[] }).tasks.length).toBe(2);

    const secondPage = await runTask({
      cwd,
      mode: "toon",
      args: ["list", "--status", "todo", "--limit", "2", "--cursor", "2"],
    });
    expect(secondPage.ok).toBeTrue();
    expect(secondPage.meta).toMatchObject({
      pagination: { hasMore: false, nextCursor: null },
      defaults: { statuses: null, limit: null, cursor: null, view: "table" },
      filters: { statuses: ["todo"], includeAll: false },
      truncation: { applied: false, returned: 1, limit: 2 },
    });
    expect((secondPage.data as { tasks: unknown[] }).tasks.length).toBe(1);
  });

  test("list rejects --all with --status", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runTask({ cwd, mode: "human", args: ["list", "--all", "--status", "done"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("list rejects --all with --limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runTask({ cwd, mode: "human", args: ["list", "--all", "--limit", "5"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("list rejects invalid --limit values", async (): Promise<void> => {
    const cwd = createWorkspace();

    const zeroLimit = await runTask({ cwd, mode: "human", args: ["list", "--limit", "0"] });
    expect(zeroLimit.ok).toBeFalse();
    expect(zeroLimit.error?.code).toBe("invalid_input");

    const nonNumericLimit = await runTask({ cwd, mode: "human", args: ["list", "--limit", "abc"] });
    expect(nonNumericLimit.ok).toBeFalse();
    expect(nonNumericLimit.error?.code).toBe("invalid_input");

    const leadingZeroLimit = await runTask({ cwd, mode: "human", args: ["list", "--limit", "01"] });
    expect(leadingZeroLimit.ok).toBeFalse();
    expect(leadingZeroLimit.error?.code).toBe("invalid_input");
  });

  test("errors when value-required task options are missing values", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "build it" }).id;
      return taskId;
    });

    const missingLimit = await runTask({ cwd, mode: "human", args: ["list", "--limit"] });
    expect(missingLimit.ok).toBeFalse();
    expect(missingLimit.error?.code).toBe("invalid_input");
    expect((missingLimit.data as { option: string }).option).toBe("limit");

    const missingView = await runTask({ cwd, mode: "human", args: ["show", taskId, "--view"] });
    expect(missingView.ok).toBeFalse();
    expect(missingView.error?.code).toBe("invalid_input");
    expect((missingView.data as { option: string }).option).toBe("view");
  });

  test("show returns helpful error when id is an epic", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;

    const shown = await runTask({ cwd, mode: "human", args: ["show", epicId] });
    expect(shown.ok).toBeFalse();
    expect(shown.error?.code).toBe("wrong_entity_type");
    expect(shown.human).toContain("trekoon epic show");
  });

  test("task show --all returns an empty subtasks array when none exist", async (): Promise<void> => {
    const cwd = createWorkspace();
    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "build it" }).id;
      return taskId;
    });

    const shown = await runTask({ cwd, mode: "toon", args: ["show", taskId, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { task: { subtasks: unknown[] } }).task.subtasks).toEqual([]);
    expect(shown.data).not.toHaveProperty("subtasksCount");
  });

  test("ready returns unblocked candidates with blocker summary", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;

    const { blockedTaskId, inProgressTaskId, todoTaskId, blockerId } = withLegacyMutations(cwd, m => {
      const blocked = m.createTask({ epicId, title: "Blocked", description: "desc" });
      const active = m.createTask({ epicId, title: "Active", description: "desc", status: "in_progress" });
      const todo = m.createTask({ epicId, title: "Todo", description: "desc" });
      const blocker = m.createSubtask({ taskId: todo.id, title: "Unfinished blocker", description: "desc" });
      m.addDependency(blocked.id, blocker.id);
      return { blockedTaskId: blocked.id, inProgressTaskId: active.id, todoTaskId: todo.id, blockerId: blocker.id };
    });

    const ready = await runTask({ cwd, mode: "toon", args: ["ready", "--epic", epicId] });
    expect(ready.ok).toBeTrue();

    const data = ready.data as {
      candidates: Array<{
        task: { id: string };
        readiness: { isReady: boolean; reason: string };
        blockerSummary: { blockedByCount: number; totalDependencies: number };
        ranking: { rank: number; blockerCount: number; statusPriority: number };
      }>;
      blocked: Array<{
        task: { id: string };
        blockerSummary: { blockedByCount: number; blockedBy: Array<{ id: string; kind: string; status: string }> };
      }>;
      summary: {
        totalOpenTasks: number;
        readyCount: number;
        returnedCount: number;
        appliedLimit: number | null;
        blockedCount: number;
        unresolvedDependencyCount: number;
      };
    };

    expect(data.candidates.map((item) => item.task.id)).toEqual([inProgressTaskId, todoTaskId]);
    expect(data.candidates.every((item) => item.readiness.isReady)).toBeTrue();
    expect(data.candidates.every((item) => item.readiness.reason === "all_dependencies_done")).toBeTrue();
    expect(data.candidates.map((item) => item.ranking.rank)).toEqual([1, 2]);
    expect(data.candidates.every((item) => item.ranking.blockerCount === 0)).toBeTrue();
    expect(data.summary).toEqual({
      totalOpenTasks: 3,
      readyCount: 2,
      returnedCount: 2,
      appliedLimit: null,
      blockedCount: 1,
      unresolvedDependencyCount: 1,
    });
    expect(data.blocked.length).toBe(1);
    expect(data.blocked[0]?.task.id).toBe(blockedTaskId);
    expect(data.blocked[0]?.blockerSummary.blockedByCount).toBe(1);
    expect(data.blocked[0]?.blockerSummary.blockedBy[0]).toEqual({ id: blockerId, kind: "subtask", status: "todo" });
  });

  test("ready ordering uses id tie-break for equal ranks", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Roadmap", description: "desc" })).id;
    const originalNow = Date.now;
    Date.now = (): number => 1_700_000_000_000;

    try {
      withLegacyMutations(cwd, m => {
        m.createTask({ epicId, title: "C", description: "desc", status: "todo" });
        m.createTask({ epicId, title: "A", description: "desc", status: "todo" });
        m.createTask({ epicId, title: "B", description: "desc", status: "todo" });
      });
    } finally {
      Date.now = originalNow;
    }

    const ready = await runTask({ cwd, mode: "toon", args: ["ready", "--epic", epicId] });
    expect(ready.ok).toBeTrue();

    const ids = (ready.data as { candidates: Array<{ task: { id: string } }> }).candidates.map((item) => item.task.id);
    expect(ids).toEqual([...ids].sort());
  });

  test("ready keeps total readyCount when --limit slices candidates", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      m.createTask({ epicId, title: "A", description: "desc", status: "in_progress" });
      m.createTask({ epicId, title: "B", description: "desc", status: "todo" });
      return epicId;
    });

    const ready = await runTask({ cwd, mode: "toon", args: ["ready", "--epic", epicId, "--limit", "1"] });
    expect(ready.ok).toBeTrue();

    const summary = (ready.data as {
      summary: {
        readyCount: number;
        returnedCount: number;
        appliedLimit: number | null;
      };
      candidates: Array<{ task: { id: string } }>;
    }).summary;
    const candidates = (ready.data as { candidates: Array<{ task: { id: string } }> }).candidates;

    expect(candidates.length).toBe(1);
    expect(summary.readyCount).toBe(2);
    expect(summary.returnedCount).toBe(1);
    expect(summary.appliedLimit).toBe(1);
  });

  test("next subcommand was removed and falls through to invalid_subcommand", async (): Promise<void> => {
    const cwd = createWorkspace();

    const result = await runTask({ cwd, mode: "toon", args: ["next"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_subcommand");
    expect(result.human).toContain("ready");
    expect(result.human).not.toContain("next");
  });

  test("search keeps task scope boundaries literal", async (): Promise<void> => {
    const cwd = createWorkspace();
    const literalSearch = "$alpha?";
    const { targetTaskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
      const targetTaskId = m.createTask({ epicId, title: `Task ${literalSearch}`, description: `Task ${literalSearch} desc` }).id;
      const siblingTaskId = m.createTask({ epicId, title: `Sibling ${literalSearch}`, description: `Sibling ${literalSearch} desc` }).id;
      const subtaskId = m.createSubtask({ taskId: targetTaskId, title: `Subtask ${literalSearch}`, description: `Subtask ${literalSearch} desc` }).id;
      m.createSubtask({ taskId: siblingTaskId, title: `Sibling subtask ${literalSearch}`, description: `Sibling subtask ${literalSearch} desc` });
      return { targetTaskId, subtaskId };
    });

    const search = await runTask({ cwd, mode: "toon", args: ["search", targetTaskId, literalSearch] });
    expect(search.ok).toBeTrue();
    expect((search.data as { scope: { kind: string; id: string } }).scope).toEqual({ kind: "task", id: targetTaskId });
    expect((search.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number } }).summary).toEqual({
      matchedEntities: 2,
      matchedFields: 4,
      totalMatches: 4,
    });
    expect(search.human).toContain(`title(1) "Task ${literalSearch}"`);
    expect(((search.data as { matches: Array<{ fields: Array<{ field: string; snippet: string }> }> }).matches[0]?.fields[0])).toMatchObject({
      field: "title",
      snippet: `Task ${literalSearch}`,
    });
    expect((search.data as { matches: Array<{ id: string }> }).matches.map((match) => match.id)).toEqual([targetTaskId, subtaskId]);
  });

  test("brief returns ordinary state with --owner and populated blockedBy", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { epicId, blockerId, targetId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Handoff epic", description: "epic desc" }).id;
      const blockerId = m.createTask({ epicId, title: "Blocker task", description: "blocker desc", status: "in_progress" }).id;
      const targetId = m.createTask({ epicId, title: "Target task", description: "full target description\nwith a second line" }).id;
      m.addDependency(targetId, blockerId);
      return { epicId, blockerId, targetId };
    });

    const brief = await runTask({ cwd, mode: "toon", args: ["brief", targetId, "--owner", "cli-lane"] });
    expect(brief.ok).toBeTrue();
    expect(brief.command).toBe("task.brief");

    const data = brief.data as {
      task: { id: string; title: string; description: string; status: string; owner: string | null };
      epic: { id: string; title: string; archived: boolean };
      blockedBy: Array<{ id: string; kind: string; title: string; status: string }>;
      nextCommand: string;
      standards: string | null;
    };
    expect(data.task).toEqual({
      id: targetId,
      title: "Target task",
      description: "full target description\nwith a second line",
      status: "todo",
      owner: null,
    });
    expect(data.epic).toEqual({ id: epicId, title: "Handoff epic", archived: false });
    expect(data.blockedBy).toEqual([{ id: blockerId, kind: "task", title: "Blocker task", status: "in_progress" }]);
    expect(data.nextCommand).toBe(`trekoon --toon epic show ${epicId}`);
    expect(data.standards).toBeNull();
  });

  test("brief offers inspection when --owner is omitted and blockers are empty", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { epicId, taskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Handoff epic", description: "epic desc" }).id;
      const taskId = m.createTask({ epicId, title: "Solo task", description: "solo desc" }).id;
      return { epicId, taskId };
    });

    const brief = await runTask({ cwd, mode: "toon", args: ["brief", taskId] });
    expect(brief.ok).toBeTrue();

    const data = brief.data as {
      blockedBy: unknown[];
      nextCommand: string;
      standards: string | null;
    };
    expect(data.blockedBy).toEqual([]);
    expect(data.nextCommand).toBe(`trekoon --toon epic show ${epicId}`);
    expect(data.standards).toBeNull();
  });

  test("brief includes verbatim standards.md contents when the file exists", async (): Promise<void> => {
    const cwd = createWorkspace();
    const { epicId, taskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Standards epic", description: "epic desc" }).id;
      const taskId = m.createTask({ epicId, title: "Standards task", description: "task desc" }).id;
      return { epicId, taskId };
    });

    const standardsContents = "# Team standards\n\n- Run tsc before done.\n- Append verification evidence.\n";
    mkdirSync(join(cwd, ".trekoon"), { recursive: true });
    writeFileSync(join(cwd, ".trekoon", "standards.md"), standardsContents, "utf8");

    const brief = await runTask({ cwd, mode: "toon", args: ["brief", taskId, "--owner", "docs-lane"] });
    expect(brief.ok).toBeTrue();
    expect((brief.data as { standards: string | null }).standards).toBe(standardsContents);

    const humanBrief = await runTask({ cwd, mode: "human", args: ["brief", taskId, "--owner", "docs-lane"] });
    expect(humanBrief.ok).toBeTrue();
    expect(humanBrief.human).toContain("Standards (.trekoon/standards.md):");
    expect(humanBrief.human).toContain("# Team standards");
    expect(humanBrief.human).toContain("Standards task");
    expect(humanBrief.human).toContain("task desc");
    expect(humanBrief.human).toContain(`Epic: Standards epic (${epicId})`);
    expect(humanBrief.human).toContain(`trekoon --toon epic show ${epicId}`);
  });

  test("brief returns not_found for a missing task id", async (): Promise<void> => {
    const cwd = createWorkspace();
    withLegacyMutations(cwd, m => m.createEpic({ title: "Any epic", description: "epic desc" }));

    const brief = await runTask({ cwd, mode: "toon", args: ["brief", "no-such-task"] });
    expect(brief.ok).toBeFalse();
    expect(brief.error?.code).toBe("not_found");
    expect((brief.data as { id: string }).id).toBe("no-such-task");
  });

  test("brief returns wrong_entity_type when given an epic id", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Not a task", description: "epic desc" })).id;

    const brief = await runTask({ cwd, mode: "toon", args: ["brief", epicId] });
    expect(brief.ok).toBeFalse();
    expect(brief.error?.code).toBe("wrong_entity_type");
    expect(brief.data).toMatchObject({
      id: epicId,
      expected: "task",
      actual: "epic",
      hint: `trekoon epic show ${epicId}`,
    });
  });
});
