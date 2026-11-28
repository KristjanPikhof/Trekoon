/**
 * Verifies that deleteTask emits per-child delete events
 * (task.deleted and subtask.deleted) for each descendant — matching the
 * pattern used by deleteSubtask. Enables full event-log replay.
 */

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";

import { MutationService } from "../../src/domain/mutation-service";
import { migrateDatabase } from "../../src/storage/migrations";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type EventRow = {
  id: string;
  entity_kind: string;
  entity_id: string;
  operation: string;
  payload: string;
  created_at: number;
};

function createDb(): Database {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  migrateDatabase(db);
  return db;
}

function createService(): { db: Database; service: MutationService } {
  const db = createDb();
  const service = new MutationService(db, process.cwd());
  return { db, service };
}

function listDeleteEvents(db: Database): EventRow[] {
  return db
    .query(
      `SELECT id, entity_kind, entity_id, operation, payload, created_at
       FROM events
       WHERE operation IN ('epic.deleted', 'task.deleted', 'subtask.deleted')
       ORDER BY created_at ASC, id ASC`,
    )
    .all() as EventRow[];
}

function payloadFields(row: EventRow): Record<string, unknown> {
  const parsed = JSON.parse(row.payload) as { fields: Record<string, unknown> };
  return parsed.fields;
}

// ---------------------------------------------------------------------------
// deleteTask cascade
// ---------------------------------------------------------------------------

describe("deleteTask cascade events", (): void => {
  test("emits task.deleted and subtask.deleted for each child subtask", (): void => {
    const { db, service } = createService();

    const epic = service.createEpic({ title: "E1", description: "d" });
    const task = service.createTask({ epicId: epic.id, title: "T1", description: "d" });
    const sub1 = service.createSubtask({ taskId: task.id, title: "S1", description: "d" });
    const sub2 = service.createSubtask({ taskId: task.id, title: "S2", description: "d" });

    // Clear creation events to isolate deletion events
    db.exec("DELETE FROM events WHERE operation IN ('epic.created','task.created','subtask.created');");

    service.deleteTask(task.id);

    const events = listDeleteEvents(db);

    // Exactly 1 task.deleted + 2 subtask.deleted, no epic.deleted
    const taskDeletedEvents = events.filter((e) => e.operation === "task.deleted");
    const subtaskDeletedEvents = events.filter((e) => e.operation === "subtask.deleted");
    const epicDeletedEvents = events.filter((e) => e.operation === "epic.deleted");

    expect(taskDeletedEvents.length).toBe(1);
    expect(subtaskDeletedEvents.length).toBe(2);
    expect(epicDeletedEvents.length).toBe(0);

    expect(taskDeletedEvents[0]!.entity_id).toBe(task.id);

    const subtaskIds = subtaskDeletedEvents.map((e) => e.entity_id).sort();
    expect(subtaskIds).toEqual([sub1.id, sub2.id].sort());

    // Subtask events carry source_event_id pointing to the task.deleted event
    const taskEventId = taskDeletedEvents[0]!.id;
    for (const subtaskEvent of subtaskDeletedEvents) {
      const fields = payloadFields(subtaskEvent);
      expect(fields.source_event_id).toBe(taskEventId);
      expect(fields.task_id).toBe(task.id);
    }

    db.close(false);
  });

  test("emits only task.deleted when the task has no subtasks", (): void => {
    const { db, service } = createService();

    const epic = service.createEpic({ title: "E1", description: "d" });
    const task = service.createTask({ epicId: epic.id, title: "T1", description: "d" });

    db.exec("DELETE FROM events WHERE operation IN ('epic.created','task.created','subtask.created');");

    service.deleteTask(task.id);

    const events = listDeleteEvents(db);
    expect(events.length).toBe(1);
    expect(events[0]!.operation).toBe("task.deleted");
    expect(events[0]!.entity_id).toBe(task.id);

    db.close(false);
  });
});

describe("cascade event atomicity", (): void => {
  test("deleteTask emits all cascade events atomically — all present after call", (): void => {
    const { db, service } = createService();

    const epic = service.createEpic({ title: "E1", description: "d" });
    const task = service.createTask({ epicId: epic.id, title: "T1", description: "d" });
    service.createSubtask({ taskId: task.id, title: "S1", description: "d" });
    service.createSubtask({ taskId: task.id, title: "S2", description: "d" });

    service.deleteTask(task.id);

    // All 3 delete events must be present: 1 task + 2 subtasks
    const deleteEvents = listDeleteEvents(db);
    expect(deleteEvents.length).toBe(3);
    expect(deleteEvents.filter((e) => e.operation === "task.deleted").length).toBe(1);
    expect(deleteEvents.filter((e) => e.operation === "subtask.deleted").length).toBe(2);

    db.close(false);
  });
});
