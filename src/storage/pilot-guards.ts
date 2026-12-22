import { type Database } from "bun:sqlite";

import { DomainError } from "../domain/types";

const GUARD_MESSAGE = "This change requires an authorized pilot action.";

// These predicates are also used for NEW values so moving a row into or out
// of an enrolled epic cannot sidestep its original or destination scope.
function isPilotEpic(epicId: string): string {
  return `EXISTS (SELECT 1 FROM pilot_epics WHERE epic_id = ${epicId})`;
}

function isPilotTask(taskId: string): string {
  return `EXISTS (SELECT 1 FROM tasks t JOIN pilot_epics p ON p.epic_id = t.epic_id WHERE t.id = ${taskId})`;
}

function isPilotNode(nodeId: string): string {
  // Look up both kinds. Entity IDs identify nodes in the legacy dependency
  // APIs and we must not trust an incoming event's claimed endpoint kind.
  return `(${isPilotTask(nodeId)} OR EXISTS (
    SELECT 1 FROM subtasks s JOIN tasks t ON t.id = s.task_id JOIN pilot_epics p ON p.epic_id = t.epic_id
    WHERE s.id = ${nodeId}
  ))`;
}

function touchesPilot(row: string): string {
  return `(${isPilotNode(`${row}.source_id`)} OR ${isPilotNode(`${row}.depends_on_id`)})`;
}

function guardTable(table: string, membership: (row: string) => string, replaced?: string): string[] {
  const enrolled = table === "pilot_epics" ? "" : "EXISTS (SELECT 1 FROM pilot_epics) AND ";
  const oldRow = membership("OLD");
  const newRow = membership("NEW");
  // SQLite REPLACE can remove a conflicting primary key without firing
  // DELETE triggers. Inspect the overwritten row before INSERT/UPDATE.
  const incoming = replaced ? `(${newRow} OR ${replaced})` : newRow;
  return [
    ["INSERT", incoming],
    ["UPDATE", `(${oldRow} OR ${incoming})`],
    ["DELETE", oldRow],
  ].map(([operation, predicate]) => `
    CREATE TRIGGER guard_pilot_${table}_${operation} BEFORE ${operation} ON ${table}
    WHEN NOT EXISTS (SELECT 1 FROM pilot_write_scope) AND ${enrolled}${predicate}
    BEGIN SELECT RAISE(ABORT, '${GUARD_MESSAGE}'); END;
  `);
}

export const PILOT_GUARD_STATEMENTS: readonly string[] = [
  // A scope lives only inside the writer's transaction. The deferred FK
  // prevents even an accidental COMMIT from persisting the authorization.
  `CREATE TABLE pilot_write_scope (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    uncommittable INTEGER NOT NULL DEFAULT 0 CHECK(uncommittable = 0)
      REFERENCES pilot_write_scope(id) DEFERRABLE INITIALLY DEFERRED
  );`,
  ...guardTable("pilot_epics", () => "1"),
  ...guardTable("epics", row => isPilotEpic(`${row}.id`)),
  ...guardTable("tasks", row => isPilotEpic(`${row}.epic_id`), isPilotTask("NEW.id")),
  ...guardTable("subtasks", row => isPilotTask(`${row}.task_id`),
    `EXISTS (SELECT 1 FROM subtasks s WHERE s.id = NEW.id AND ${isPilotTask("s.task_id")})`),
  ...guardTable("dependencies", touchesPilot,
    `EXISTS (SELECT 1 FROM dependencies d WHERE d.id = NEW.id AND ${touchesPilot("d")})`),
  // Worktrees share the same SQLite rows. Replaying a previously committed
  // pilot event would replace newer review state with an older projection.
  `CREATE TABLE pilot_applied_events (event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE);`,
  `CREATE TRIGGER track_applied_pilot_event AFTER INSERT ON events
    WHEN EXISTS (SELECT 1 FROM pilot_write_scope)
    BEGIN INSERT INTO pilot_applied_events(event_id) VALUES (NEW.id); END;`,
];

export const PILOT_GUARD_DOWN_STATEMENTS: readonly string[] = [
  ...["pilot_epics", "epics", "tasks", "subtasks", "dependencies"].flatMap(table =>
    ["INSERT", "UPDATE", "DELETE"].map(operation => `DROP TRIGGER guard_pilot_${table}_${operation};`)),
  "DROP TRIGGER track_applied_pilot_event;",
  "DROP TABLE pilot_applied_events;",
  "DROP TABLE pilot_write_scope;",
];

export function translatePilotWriteError(error: unknown): unknown {
  if (error instanceof Error && error.message === GUARD_MESSAGE && "code" in error && error.code === "SQLITE_CONSTRAINT_TRIGGER") {
    return new DomainError({ code: "permission_denied", message: GUARD_MESSAGE });
  }
  return error;
}

/** Trusted pilot actions verify role and assignment inside this synchronous transaction. */
export function withPilotWrite<T>(db: Database, action: () => T extends PromiseLike<unknown> ? never : T): T {
  return db.transaction(() => {
    const acquired = db.query("INSERT OR IGNORE INTO pilot_write_scope(id, protocol) VALUES (1, 2)").run();
    const result = action();
    if (result && typeof (result as { then?: unknown }).then === "function") {
      throw new TypeError("Pilot writes require a synchronous callback.");
    }
    if (acquired.changes === 1) db.exec("DELETE FROM pilot_write_scope");
    return result;
  }).immediate();
}
