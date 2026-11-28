import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { createBoardApiHandler } from "../../src/board/routes";
import { ENTITY_OPERATIONS } from "../../src/domain/mutation-operations";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase } from "../../src/storage/database";
import { withLegacyMutations } from "../fixtures/legacy";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-mutation-conformance-"));
  tempDirs.push(workspace);
  return workspace;
}

function boardRequest(input: string, init?: RequestInit): Request {
  const url = new URL(input);
  url.searchParams.delete("token");
  const headers = new Headers(init?.headers);
  headers.set("authorization", "Bearer board-token");
  return new Request(url.toString(), { ...init, headers });
}

function eventOperationsForEntity(cwd: string, entityKind: string, entityId: string): string[] {
  return eventRowsForEntity(cwd, entityKind, entityId).map((row) => row.operation);
}

function eventRowsForEntity(
  cwd: string,
  entityKind: string,
  entityId: string,
): Array<{ operation: string; payload: { fields?: Record<string, unknown> } }> {
  const storage = openTrekoonDatabase(cwd);
  try {
    const rows = storage.db
      .query("SELECT operation, payload FROM events WHERE entity_kind = ? AND entity_id = ? ORDER BY created_at ASC;")
      .all(entityKind, entityId) as Array<{ operation: string; payload: string }>;

    return rows.map((row) => ({
      operation: row.operation,
      payload: JSON.parse(row.payload) as { fields?: Record<string, unknown> },
    }));
  } finally {
    storage.close();
  }
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("mutation conformance", (): void => {
  test("epic task and subtask mutations append canonical events", async (): Promise<void> => {
    const cwd = createWorkspace();

    const { epicId, taskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      m.updateEpic(epicId, { status: "in_progress" });
      const taskId = m.createTask({ epicId, title: "Implement", description: "Code" }).id;
      m.updateTask(taskId, { status: "in_progress" });
      const subtaskId = m.createSubtask({ taskId, title: "Write tests", description: "" }).id;
      m.updateSubtask(subtaskId, { status: "in_progress" });
      m.updateSubtask(subtaskId, { status: "done" });
      m.deleteSubtask(subtaskId);
      m.deleteTask(taskId);
      return { epicId, taskId, subtaskId };
    });

    expect(eventOperationsForEntity(cwd, "epic", epicId)).toEqual([
      ENTITY_OPERATIONS.epic.created,
      ENTITY_OPERATIONS.epic.updated,
    ]);
    expect(eventOperationsForEntity(cwd, "task", taskId)).toEqual([
      ENTITY_OPERATIONS.task.created,
      ENTITY_OPERATIONS.task.updated,
      ENTITY_OPERATIONS.task.deleted,
    ]);
    expect(eventOperationsForEntity(cwd, "subtask", subtaskId)).toEqual([
      ENTITY_OPERATIONS.subtask.created,
      ENTITY_OPERATIONS.subtask.updated,
      ENTITY_OPERATIONS.subtask.updated,
      ENTITY_OPERATIONS.subtask.deleted,
    ]);
  });

  test("dependency add/remove append canonical events", async (): Promise<void> => {
    const cwd = createWorkspace();

    const { taskAId, taskBId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      const taskAId = m.createTask({ epicId, title: "Task A", description: "A" }).id;
      const taskBId = m.createTask({ epicId, title: "Task B", description: "B" }).id;
      m.addDependency(taskAId, taskBId);
      m.removeDependency(taskAId, taskBId);
      return { taskAId, taskBId };
    });

    const dependencyEventId = `task:${taskAId}->task:${taskBId}`;
    expect(eventOperationsForEntity(cwd, "dependency", dependencyEventId)).toEqual([
      ENTITY_OPERATIONS.dependency.added,
      ENTITY_OPERATIONS.dependency.removed,
    ]);

    const storage = openTrekoonDatabase(cwd);
    try {
      const addedRow = storage.db
        .query("SELECT operation FROM events WHERE entity_kind = 'dependency' AND operation = ? LIMIT 1;")
        .get(ENTITY_OPERATIONS.dependency.added) as { operation: string } | null;
      expect(addedRow?.operation).toBe(ENTITY_OPERATIONS.dependency.added);
    } finally {
      storage.close();
    }
  });

  test.each([1, 10, 200])("reviewed import emits a canonical event for each of %i dependency edges", async count => {
    const cwd = createWorkspace();
    const tasks = Array.from({ length: count + 1 }, (_, i) => ({
      key: "t" + i, title: "Task " + i, description: "Imported task",
    }));
    const deps = tasks.slice(1).map(task => ({ source: "@" + task.key, dependsOn: "@t0" }));
    writeFileSync(join(cwd, "plan.json"), JSON.stringify({ title: "Import", description: "Batch edges", tasks, deps, pilot: {} }));
    const created = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });
    expect(created.ok).toBe(true);
    const { dependencies } = created.data as { dependencies: Array<{sourceId: string; dependsOnId: string}> };
    expect(dependencies).toHaveLength(count);
    const storage = openTrekoonDatabase(cwd);
    try {
      const rows = storage.db.query<{ id: string }, [string]>(
        "SELECT entity_id AS id FROM events WHERE entity_kind = 'dependency' AND operation = ?",
      ).all(ENTITY_OPERATIONS.dependency.added);
      expect(rows.map(row => row.id).sort()).toEqual(
        dependencies.map(edge => `task:${edge.sourceId}->task:${edge.dependsOnId}`).sort(),
      );
    } finally {
      storage.close();
    }
  });

  test("subtask update events preserve explicit empty descriptions", async (): Promise<void> => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epic = mutations.createEpic({ title: "Roadmap", description: "Scope" });
      const task = mutations.createTask({ epicId: epic.id, title: "Implement", description: "Code" });
      const subtask = mutations.createSubtask({
        taskId: task.id,
        title: "Write tests",
        description: "Regression coverage",
      });

      mutations.updateSubtask(subtask.id, {
        status: "in_progress",
      });

      const updatedSubtask = mutations.updateSubtask(subtask.id, {
        description: "",
        status: "done",
      });

      expect(updatedSubtask).toEqual(expect.objectContaining({ description: "", status: "done" }));
      expect(eventRowsForEntity(cwd, "subtask", subtask.id)).toEqual([
        {
          operation: ENTITY_OPERATIONS.subtask.created,
          payload: {
            fields: {
              task_id: task.id,
              title: "Write tests",
              description: "Regression coverage",
              status: "todo",
            },
          },
        },
        {
          operation: ENTITY_OPERATIONS.subtask.updated,
          payload: {
            fields: {
              task_id: task.id,
              title: "Write tests",
              description: "Regression coverage",
              status: "in_progress",
              owner: null,
            },
          },
        },
        {
          operation: ENTITY_OPERATIONS.subtask.updated,
          payload: {
            fields: {
              task_id: task.id,
              title: "Write tests",
              description: "",
              status: "done",
              owner: null,
            },
          },
        },
      ]);
    } finally {
      storage.close();
    }
  });

  test("subtask delete emits dependency removal events for touching rows", async (): Promise<void> => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epic = mutations.createEpic({ title: "Roadmap", description: "Scope" });
      const blocker = mutations.createTask({ epicId: epic.id, title: "Blocker", description: "First" });
      const task = mutations.createTask({ epicId: epic.id, title: "Implement", description: "Code" });
      const subtask = mutations.createSubtask({ taskId: task.id, title: "Write tests", description: "Coverage" });
      const helper = mutations.createSubtask({ taskId: task.id, title: "Prep fixtures", description: "Setup" });

      mutations.addDependency(subtask.id, blocker.id);
      mutations.addDependency(helper.id, subtask.id);

      const result = mutations.deleteSubtask(subtask.id);

      expect(result.deletedDependencyIds).toHaveLength(2);
      expect(eventOperationsForEntity(cwd, "dependency", `subtask:${subtask.id}->task:${blocker.id}`)).toEqual([
        ENTITY_OPERATIONS.dependency.added,
        ENTITY_OPERATIONS.dependency.removed,
      ]);
      expect(eventOperationsForEntity(cwd, "dependency", `subtask:${helper.id}->subtask:${subtask.id}`)).toEqual([
        ENTITY_OPERATIONS.dependency.added,
        ENTITY_OPERATIONS.dependency.removed,
      ]);
    } finally {
      storage.close();
    }
  });

  test("task delete emits canonical subtree and dependency cascade events", async (): Promise<void> => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epic = mutations.createEpic({ title: "Roadmap", description: "Scope" });
      const blocker = mutations.createTask({ epicId: epic.id, title: "Blocker", description: "First" });
      const task = mutations.createTask({ epicId: epic.id, title: "Implement", description: "Code" });
      const subtaskA = mutations.createSubtask({ taskId: task.id, title: "Write tests", description: "Coverage" });
      const subtaskB = mutations.createSubtask({ taskId: task.id, title: "Prep fixtures", description: "Setup" });

      const taskDependency = mutations.addDependency(task.id, blocker.id);
      const subtaskDependency = mutations.addDependency(subtaskA.id, blocker.id);
      const reverseSubtaskDependency = mutations.addDependency(blocker.id, subtaskB.id);

      const result = mutations.deleteTask(task.id);

      expect(result.deletedSubtaskIds.sort()).toEqual([subtaskA.id, subtaskB.id].sort());
      expect(result.deletedDependencyIds.sort()).toEqual([
        taskDependency.id,
        subtaskDependency.id,
        reverseSubtaskDependency.id,
      ].sort());

      expect(eventOperationsForEntity(cwd, "task", task.id)).toEqual([
        ENTITY_OPERATIONS.task.created,
        ENTITY_OPERATIONS.task.deleted,
      ]);
      expect(eventOperationsForEntity(cwd, "subtask", subtaskA.id)).toEqual([
        ENTITY_OPERATIONS.subtask.created,
        ENTITY_OPERATIONS.subtask.deleted,
      ]);
      expect(eventOperationsForEntity(cwd, "subtask", subtaskB.id)).toEqual([
        ENTITY_OPERATIONS.subtask.created,
        ENTITY_OPERATIONS.subtask.deleted,
      ]);

      const deletedTask = storage.db.query("SELECT id FROM tasks WHERE id = ?;").get(task.id) as { id: string } | null;
      const deletedSubtasks = storage.db.query("SELECT id FROM subtasks WHERE task_id = ?;").all(task.id) as Array<{ id: string }>;
      const deletedDependencies = storage.db
        .query("SELECT id FROM dependencies WHERE source_id IN (?, ?, ?) OR depends_on_id IN (?, ?, ?);")
        .all(task.id, subtaskA.id, subtaskB.id, task.id, subtaskA.id, subtaskB.id) as Array<{ id: string }>;

      expect(deletedTask).toBeNull();
      expect(deletedSubtasks).toEqual([]);
      expect(deletedDependencies).toEqual([]);

      const taskDeleteEvent = eventRowsForEntity(cwd, "task", task.id).at(-1);
      const taskDeleteEventIdRow = storage.db
        .query("SELECT id FROM events WHERE entity_kind = 'task' AND entity_id = ? AND operation = ? ORDER BY created_at DESC, id DESC LIMIT 1;")
        .get(task.id, ENTITY_OPERATIONS.task.deleted) as { id: string } | null;

      expect(taskDeleteEvent).toEqual({
        operation: ENTITY_OPERATIONS.task.deleted,
        payload: {
          fields: expect.objectContaining({
            epic_id: expect.any(String),
          }),
        },
      });
      expect(taskDeleteEventIdRow?.id).toBeString();

      for (const dependencyEventId of [
        `task:${task.id}->task:${blocker.id}`,
        `subtask:${subtaskA.id}->task:${blocker.id}`,
        `task:${blocker.id}->subtask:${subtaskB.id}`,
      ]) {
        const rows = eventRowsForEntity(cwd, "dependency", dependencyEventId);
        expect(rows.at(-1)).toEqual({
          operation: ENTITY_OPERATIONS.dependency.removed,
          payload: {
            fields: expect.objectContaining({
              source_event_id: taskDeleteEventIdRow?.id,
            }),
          },
        });
      }
    } finally {
      storage.close();
    }
  });

  test("task delete scales across sqlite variable chunk limits", async (): Promise<void> => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epic = mutations.createEpic({ title: "Roadmap", description: "Scope" });
      const blocker = mutations.createTask({ epicId: epic.id, title: "Blocker", description: "First" });
      const task = mutations.createTask({ epicId: epic.id, title: "Implement", description: "Code" });
      const now = Date.now();

      const createdSubtasks = Array.from({ length: 1000 }, (_, index) => ({
        id: randomUUID(),
        title: `Subtask ${index + 1}`,
      }));
      const dependencyIds = createdSubtasks.map(() => randomUUID());

      for (const [index, subtask] of createdSubtasks.entries()) {
        const dependencyId = dependencyIds[index];
        if (!dependencyId) {
          throw new Error(`Missing dependency id for subtask ${subtask.id}`);
        }
        storage.db
          .query("INSERT INTO subtasks (id, task_id, title, description, status, created_at, updated_at, version) VALUES (?, ?, ?, ?, 'todo', ?, ?, 1);")
          .run(subtask.id, task.id, subtask.title, "Coverage", now + index, now + index);
        storage.db
          .query("INSERT INTO dependencies (id, source_id, source_kind, depends_on_id, depends_on_kind, created_at, updated_at, version) VALUES (?, ?, 'subtask', ?, 'task', ?, ?, 1);")
          .run(dependencyId, subtask.id, blocker.id, now + index, now + index);
      }

      const result = mutations.deleteTask(task.id);

      expect(result.deletedSubtaskIds).toHaveLength(createdSubtasks.length);
      expect(result.deletedDependencyIds).toHaveLength(dependencyIds.length);

      const deletedTask = storage.db.query("SELECT id FROM tasks WHERE id = ?;").get(task.id) as { id: string } | null;
      const deletedSubtasks = storage.db.query("SELECT id FROM subtasks WHERE task_id = ?;").all(task.id) as Array<{ id: string }>;
      const deletedDependencies = storage.db
        .query("SELECT id FROM dependencies WHERE source_id = ? OR depends_on_id = ? OR depends_on_id = ?;")
        .all(task.id, task.id, blocker.id) as Array<{ id: string }>;

      expect(deletedTask).toBeNull();
      expect(deletedSubtasks).toEqual([]);
      expect(deletedDependencies).toEqual([]);
    } finally {
      storage.close();
    }
  });

  test("board mutation routes append canonical task update events", async (): Promise<void> => {
    const cwd = createWorkspace();

    const taskId = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "Ship board" }).id;
      return taskId;
    });

    const storage = openTrekoonDatabase(cwd);
    try {
      const handler = createBoardApiHandler({ db: storage.db, cwd, token: "board-token" });
      const response = await handler(boardRequest(`http://board.test/api/tasks/${taskId}?token=board-token`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "if-match": "1",
        },
        body: JSON.stringify({ status: "in_progress" }),
      }));

      expect(response.status).toBe(200);
    } finally {
      storage.close();
    }

    expect(eventOperationsForEntity(cwd, "task", taskId)).toEqual([
      ENTITY_OPERATIONS.task.created,
      ENTITY_OPERATIONS.task.updated,
    ]);
  });

  test("board routes append subtask and dependency mutation events", async (): Promise<void> => {
    const cwd = createWorkspace();

    const { taskId, blockerTaskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "Ship board" }).id;
      const blockerTaskId = m.createTask({ epicId, title: "Blocker", description: "Finish first" }).id;
      const subtaskId = m.createSubtask({ taskId, title: "Write tests", description: "Cover board API" }).id;
      return { taskId, blockerTaskId, subtaskId };
    });

    const storage = openTrekoonDatabase(cwd);
    try {
      const handler = createBoardApiHandler({ db: storage.db, cwd, token: "board-token" });

      const updatedSubtask = await handler(boardRequest(`http://board.test/api/subtasks/${subtaskId}?token=board-token`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "if-match": "1",
        },
        body: JSON.stringify({ status: "blocked" }),
      }));
      expect(updatedSubtask.status).toBe(200);

      const addedDependency = await handler(boardRequest("http://board.test/api/dependencies?token=board-token", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ sourceId: taskId, dependsOnId: blockerTaskId }),
      }));
      expect(addedDependency.status).toBe(201);

      const removedDependency = await handler(boardRequest(`http://board.test/api/dependencies?token=board-token&sourceId=${encodeURIComponent(taskId)}&dependsOnId=${encodeURIComponent(blockerTaskId)}`, {
        method: "DELETE",
      }));
      expect(removedDependency.status).toBe(200);
    } finally {
      storage.close();
    }

    expect(eventOperationsForEntity(cwd, "subtask", subtaskId)).toEqual([
      ENTITY_OPERATIONS.subtask.created,
      ENTITY_OPERATIONS.subtask.updated,
    ]);

    const dependencyRows = eventRowsForEntity(cwd, "dependency", `task:${taskId}->task:${blockerTaskId}`);
    expect(dependencyRows.at(-1)).toEqual({
      operation: ENTITY_OPERATIONS.dependency.removed,
      payload: {
        fields: expect.objectContaining({
          source_id: taskId,
          depends_on_id: blockerTaskId,
        }),
      },
    });

    const storageCheck = openTrekoonDatabase(cwd);
    try {
      const addedDependencyRow = storageCheck.db
        .query("SELECT operation FROM events WHERE entity_kind = 'dependency' AND operation = ? LIMIT 1;")
        .get(ENTITY_OPERATIONS.dependency.added) as { operation: string } | null;
      expect(addedDependencyRow?.operation).toBe(ENTITY_OPERATIONS.dependency.added);
    } finally {
      storageCheck.close();
    }
  });

  test("board epic cascade route appends canonical update events for every changed record", async (): Promise<void> => {
    const cwd = createWorkspace();

    const { epicId, taskId, subtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      const taskId = m.createTask({ epicId, title: "Implement", description: "Ship board" }).id;
      const subtaskId = m.createSubtask({ taskId, title: "Write tests", description: "Cover board API" }).id;
      return { epicId, taskId, subtaskId };
    });

    const storage = openTrekoonDatabase(cwd);
    try {
      const handler = createBoardApiHandler({ db: storage.db, cwd, token: "board-token" });
      const response = await handler(boardRequest(`http://board.test/api/epics/${epicId}/cascade?token=board-token`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "if-match": "1",
        },
        body: JSON.stringify({ status: "done" }),
      }));

      expect(response.status).toBe(200);
    } finally {
      storage.close();
    }

    expect(eventRowsForEntity(cwd, "epic", epicId).at(-1)).toEqual({
      operation: ENTITY_OPERATIONS.epic.updated,
      payload: {
        fields: {
          title: "Roadmap",
          description: "Scope",
          status: "done",
        },
      },
    });
    expect(eventRowsForEntity(cwd, "task", taskId).at(-1)).toEqual({
      operation: ENTITY_OPERATIONS.task.updated,
      payload: {
        fields: {
          epic_id: epicId,
          title: "Implement",
          description: "Ship board",
          status: "done",
          owner: null,
        },
      },
    });
    expect(eventRowsForEntity(cwd, "subtask", subtaskId).at(-1)).toEqual({
      operation: ENTITY_OPERATIONS.subtask.updated,
      payload: {
        fields: {
          task_id: taskId,
          title: "Write tests",
          description: "Cover board API",
          status: "done",
          owner: null,
        },
      },
    });
  });

  test("board epic cascade route rolls back without partial update events", async (): Promise<void> => {
    const cwd = createWorkspace();

    const { epicId, blockerTaskId, blockedTaskId, blockedSubtaskId } = withLegacyMutations(cwd, m => {
      const epicId = m.createEpic({ title: "Roadmap", description: "Scope" }).id;
      const blockerTaskId = m.createTask({ epicId, title: "Blocker", description: "Finish first" }).id;
      const blockedTaskId = m.createTask({ epicId, title: "Implement", description: "Ship board" }).id;
      const blockedSubtaskId = m.createSubtask({ taskId: blockedTaskId, title: "Write tests", description: "Cover board API" }).id;
      m.addDependency(blockedTaskId, blockerTaskId);
      return { epicId, blockerTaskId, blockedTaskId, blockedSubtaskId };
    });

    const storage = openTrekoonDatabase(cwd);
    try {
      const handler = createBoardApiHandler({ db: storage.db, cwd, token: "board-token" });
      const response = await handler(boardRequest(`http://board.test/api/epics/${epicId}/cascade?token=board-token`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "if-match": "1",
        },
        body: JSON.stringify({ status: "in_progress" }),
      }));

      expect(response.status).toBe(409);
    } finally {
      storage.close();
    }

    expect(eventOperationsForEntity(cwd, "epic", epicId)).toEqual([ENTITY_OPERATIONS.epic.created]);
    expect(eventOperationsForEntity(cwd, "task", blockerTaskId)).toEqual([ENTITY_OPERATIONS.task.created]);
    expect(eventOperationsForEntity(cwd, "task", blockedTaskId)).toEqual([ENTITY_OPERATIONS.task.created]);
    expect(eventOperationsForEntity(cwd, "subtask", blockedSubtaskId)).toEqual([ENTITY_OPERATIONS.subtask.created]);
  });
});
