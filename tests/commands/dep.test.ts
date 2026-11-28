import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runDep } from "../../src/commands/dep";
import { withLegacyMutations } from "../fixtures/legacy";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-dep-"));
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

async function createTaskGraph(cwd: string): Promise<{ epicId: string; taskA: string; taskB: string; subtask: string }> {
  const { epicId, taskAId, taskBId, subtask } = withLegacyMutations(cwd, m => {
    const epicId = m.createEpic({ title: "Roadmap", description: "desc" }).id;
    const taskAId = m.createTask({ epicId, title: "Task A", description: "desc a" }).id;
    const taskBId = m.createTask({ epicId, title: "Task B", description: "desc b" }).id;
    const subtask = m.createSubtask({ taskId: taskBId, title: "Subtask", description: "" });
    return { epicId, taskAId, taskBId, subtask };
  });

  return {
    epicId,
    taskA: taskAId,
    taskB: taskBId,
    subtask: subtask.id,
  };
}

describe("dep command", (): void => {
  test("lists stored dependencies", async (): Promise<void> => {
    const cwd = createWorkspace();
    const nodes = await createTaskGraph(cwd);

    withLegacyMutations(cwd, m => m.addDependency(nodes.taskA, nodes.subtask));

    const listed = await runDep({ cwd, mode: "human", args: ["list", nodes.taskA] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { dependencies: unknown[] }).dependencies.length).toBe(1);
  });

  test("returns reverse dependents with distance metadata", async (): Promise<void> => {
    const cwd = createWorkspace();
    const nodes = await createTaskGraph(cwd);

    withLegacyMutations(cwd, m => {
      m.addDependency(nodes.taskA, nodes.taskB);
      m.addDependency(nodes.taskB, nodes.subtask);
    });

    const reverse = await runDep({ cwd, mode: "human", args: ["reverse", nodes.subtask] });
    expect(reverse.ok).toBeTrue();

    const data = reverse.data as {
      targetId: string;
      targetKind: string;
      blockedNodes: Array<{ id: string; kind: string; distance: number; isDirect: boolean }>;
    };
    expect(data.targetId).toBe(nodes.subtask);
    expect(data.targetKind).toBe("subtask");
    expect(data.blockedNodes.map((node) => [node.id, node.distance, node.isDirect])).toEqual([
      [nodes.taskB, 1, true],
      [nodes.taskA, 2, false],
    ]);
  });

  test("returns reverse direct dependents in deterministic order", async (): Promise<void> => {
    const cwd = createWorkspace();
    const nodes = await createTaskGraph(cwd);

    withLegacyMutations(cwd, m => {
      const taskCId = m.createTask({ epicId: nodes.epicId, title: "Task C", description: "desc c" }).id;
      m.addDependency(nodes.taskA, nodes.subtask);
      m.addDependency(taskCId, nodes.subtask);
    });

    const reverse = await runDep({ cwd, mode: "human", args: ["reverse", nodes.subtask] });
    expect(reverse.ok).toBeTrue();

    const data = reverse.data as {
      blockedNodes: Array<{ id: string; kind: string; distance: number; isDirect: boolean }>;
    };

    const returnedIds = data.blockedNodes.map((node) => node.id);
    const sortedIds = [...returnedIds].sort((a, b) => a.localeCompare(b));
    expect(returnedIds).toEqual(sortedIds);
    expect(data.blockedNodes.every((node) => node.kind === "task")).toBeTrue();
    expect(data.blockedNodes.every((node) => node.distance === 1)).toBeTrue();
    expect(data.blockedNodes.every((node) => node.isDirect)).toBeTrue();
  });

  test("returns clear error for unknown reverse target id", async (): Promise<void> => {
    const cwd = createWorkspace();
    await createTaskGraph(cwd);

    const reverse = await runDep({ cwd, mode: "human", args: ["reverse", "missing-node-id"] });
    expect(reverse.ok).toBeFalse();
    expect(reverse.error?.code).toBe("not_found");
    expect((reverse.data as { id: string }).id).toBe("missing-node-id");
  });

  test("orphaned dependency rows do not crash traversal after task delete", async (): Promise<void> => {
    const cwd = createWorkspace();
    const nodes = await createTaskGraph(cwd);

    withLegacyMutations(cwd, m => m.addDependency(nodes.taskA, nodes.taskB));

    // Delete the depended-on task; CASCADE deletes the task but the dependency
    // row may reference an orphaned id depending on schema (our migration cleans
    // them, but the domain traversal must also handle this gracefully).
    withLegacyMutations(cwd, m => m.deleteTask(nodes.taskB));

    // Listing dependencies on taskA should not throw even if the dependency row
    // referenced a now-deleted node (the domain should skip missing nodes).
    const listed = await runDep({ cwd, mode: "human", args: ["list", nodes.taskA] });
    expect(listed.ok).toBeTrue();
    const deps = (listed.data as { dependencies: Array<{ sourceId: string; dependsOnId: string }> }).dependencies;
    // The orphaned dependency row persists (no FK on depends_on_id) but
    // listing must not crash.  Verify the returned list is well-formed.
    for (const dep of deps) {
      expect(typeof dep.sourceId).toBe("string");
      expect(typeof dep.dependsOnId).toBe("string");
    }
  });
});
