import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { runTask } from "../../src/commands/task";
import { createIdea, getIdea, linkIdeasToEpic } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase, type TrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { migrateDatabase, rollbackDatabase } from "../../src/storage/migrations";
import { withPilotWrite } from "../../src/storage/pilot-guards";
import { syncPull } from "../../src/sync/service";

const workspaces: string[] = [];
const connections: TrekoonDatabase[] = [];

function open(cwd: string): TrekoonDatabase {
  const storage = openTrekoonDatabase(cwd);
  connections.push(storage);
  return storage;
}

afterEach(() => {
  for (const storage of connections.splice(0)) storage.close();
  for (const cwd of workspaces.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-pilot-guards-"));
  workspaces.push(cwd);
  const { db } = open(cwd);
  const mutations = new MutationService(db, cwd);
  const legacyEpic = mutations.createEpic({ title: "Legacy", description: "Fixture" });
  const legacy = mutations.createTask({ epicId: legacyEpic.id, title: "Legacy task", description: "Fixture" });
  const legacySubtask = mutations.createSubtask({ taskId: legacy.id, title: "Legacy child", description: "Fixture" });
  const pilot = withPilotWrite(db, () => {
    const epic = mutations.createEpic({ title: "Pilot", description: "Fixture" });
    db.query("INSERT INTO pilot_epics(epic_id, plan) VALUES (?, '{}')").run(epic.id);
    const task = mutations.createTask({ epicId: epic.id, title: "Deliver", description: "Fixture" });
    const child = mutations.createSubtask({ taskId: task.id, title: "Verify", description: "Fixture" });
    const edge = mutations.addDependency(legacy.id, child.id);
    return { epic, task, child, edge };
  });
  return { cwd, db, mutations, legacyEpic, legacy, legacySubtask, ...pilot };
}

test("rejects generic writes, cascades, replacement, reparenting and either dependency endpoint", () => {
  const { db, mutations, epic, task, child, edge, legacyEpic, legacy, legacySubtask } = fixture();
  for (const attempt of [
    () => db.query("DELETE FROM epics WHERE id = ?").run(epic.id),
    () => mutations.updateEpicStatusCascadeWithIfMatch(epic.id, epic.version, "done"),
    () => mutations.createTask({ epicId: epic.id, title: "extra", description: "Fixture" }),
    () => mutations.updateSubtask(child.id, { status: "in_progress", owner: "worker" }),
    () => mutations.deleteTask(task.id),
    () => mutations.removeDependency(legacy.id, child.id),
    () => mutations.addDependency(task.id, legacy.id),
    () => db.query("UPDATE tasks SET epic_id = ? WHERE id = ?").run(legacyEpic.id, task.id),
    () => db.query("UPDATE subtasks SET task_id = ? WHERE id = ?").run(task.id, legacySubtask.id),
    () => db.query("UPDATE dependencies SET depends_on_id = ? WHERE id = ?").run(legacySubtask.id, edge.id),
    () => db.query("DELETE FROM pilot_epics WHERE epic_id = ?").run(epic.id),
    () => db.query(`INSERT OR REPLACE INTO tasks(id,epic_id,title,status,created_at,updated_at)
      VALUES (?,?,'replace','todo',1,1)`).run(task.id, legacyEpic.id),
  ]) expect(attempt).toThrow("authorized pilot action");
  expect(mutations.updateTask(legacy.id, { title: "Editable" }).title).toBe("Editable");
});

test("a refused bulk update, task done and authenticated board patch preserve rows and events", async () => {
  const { cwd, db, task, legacy } = fixture();
  const eventCount = () => db.query("SELECT count(*) AS count FROM events").get();
  const before = eventCount();
  for (const args of [["update", "--ids", `${legacy.id},${task.id}`, "--owner", "lead"], ["done", task.id]]) {
    const result = await runTask({ args, cwd, mode: "human" });
    expect(result.error?.code).toBe("invalid_subcommand");
  }
  const route = createBoardApiHandler({ db, cwd, token: "board-token" });
  const response = await route(new Request(`http://board.test/api/tasks/${task.id}`, {
    method: "PATCH",
    headers: { authorization: "Bearer board-token", "if-match": "1", "content-type": "application/json" },
    body: JSON.stringify({ title: "bypass" }),
  }));
  expect(response.status).toBe(403);
  expect(eventCount()).toEqual(before);
  expect(db.query("SELECT owner FROM tasks WHERE id = ?").get(legacy.id)).toEqual({ owner: null });
  expect(db.query("SELECT status, version FROM tasks WHERE id = ?").get(task.id)).toEqual({ status: "todo", version: 1 });
});

test("nested scopes roll back independently; other connections cannot see the writer's authorization", () => {
  const { cwd, db, task, mutations } = fixture();
  const peer = open(cwd).db;
  writeTransaction(db, () => {
    withPilotWrite(db, () => {
      mutations.updateTask(task.id, { title: "outer" });
      expect(() => withPilotWrite(db, () => {
        mutations.updateTask(task.id, { title: "discarded" });
        throw new Error("return to savepoint");
      })).toThrow("return to savepoint");
      expect(db.query("SELECT title FROM tasks WHERE id = ?").get(task.id)).toEqual({ title: "outer" });
      expect(peer.query("SELECT * FROM pilot_write_scope").all()).toEqual([]);
      peer.exec("PRAGMA busy_timeout = 1");
      expect(() => peer.query("UPDATE tasks SET title = 'peer' WHERE id = ?").run(task.id)).toThrow(/locked|busy/i);
    });
    expect(() => mutations.updateTask(task.id, { title: "late" })).toThrow("authorized pilot action");
  });
  expect(() => peer.query("UPDATE tasks SET title = 'peer' WHERE id = ?").run(task.id)).toThrow("authorized pilot action");
  expect(peer.query("SELECT title FROM tasks WHERE id = ?").get(task.id)).toEqual({ title: "outer" });
});

test("an abruptly terminated authorized writer leaves no permission, partial change or event", () => {
  const { db, task } = fixture();
  const library = new URL("../../src/storage/pilot-guards.ts", import.meta.url).href;
  const child = spawnSync(process.execPath, ["-e", `
    import { Database } from "bun:sqlite";
    import { withPilotWrite } from ${JSON.stringify(library)};
    const db = new Database(process.argv[1]);
    db.exec("PRAGMA foreign_keys=ON");
    withPilotWrite(db, () => {
      db.query("UPDATE tasks SET status = 'done' WHERE id = ?").run(process.argv[2]);
      process.kill(process.pid, "SIGKILL");
    });
  `, db.filename, task.id]);
  expect(child.signal).toBe("SIGKILL");
  expect(db.query("SELECT status FROM tasks WHERE id = ?").get(task.id)).toEqual({ status: "todo" });
  expect(() => db.query("UPDATE tasks SET status = 'done' WHERE id = ?").run(task.id)).toThrow("authorized pilot action");
});

test("sync acknowledges applied pilot events once and rejects a legacy replay touching a pilot row", () => {
  const { cwd, db, task, mutations } = fixture();
  db.exec("UPDATE events SET git_branch = 'source' WHERE id IN (SELECT event_id FROM pilot_applied_events)");
  withPilotWrite(db, () => mutations.updateTask(task.id, { title: "Latest review" }));
  const before = db.query("SELECT title, version FROM tasks WHERE id = ?").get(task.id);
  const first = syncPull(cwd, "source");
  expect(first.scannedEvents).toBeGreaterThan(0);
  expect(first.appliedEvents).toBe(0);
  expect(first.createdConflicts).toBe(0);
  expect(syncPull(cwd, "source").scannedEvents).toBe(0);
  db.query(`INSERT INTO events(id,entity_kind,entity_id,operation,payload,git_branch,created_at,updated_at)
    VALUES ('untrusted','task',?,'task.updated','{"fields":{"status":"done"}}','bypass',1,1)`).run(task.id);
  expect(() => syncPull(cwd, "bypass")).toThrow("authorized pilot action");
  expect(db.query("SELECT title, version FROM tasks WHERE id = ?").get(task.id)).toEqual(before);
  expect(db.query("SELECT 1 FROM sync_cursors WHERE source_branch = 'bypass'").get()).toBeNull();
});

test("a legacy pilot writer cannot bypass an explicit review or roll back its guard", () => {
  const { db } = fixture();
  expect(() => db.run("INSERT OR IGNORE INTO pilot_write_scope(id) VALUES (1)")).toThrow("Upgrade");
  expect(() => rollbackDatabase(db, 15)).toThrow("0016_explicit_review_writer");
  withPilotWrite(db, () => withPilotWrite(db, () => {
    expect(db.query("SELECT protocol FROM pilot_write_scope").get()).toEqual({ protocol: 2 });
  }));
  expect(db.query("SELECT * FROM pilot_write_scope").all()).toEqual([]);
});

test("migration 18 protects existing idea sources even from a protocol 2 amendment", () => {
  const { db, cwd, epic, task } = fixture();
  rollbackDatabase(db, 17);
  const idea = createIdea(db, cwd, { title: "Reuse an existing plan" });
  const source = { ideaId: idea.id, revision: idea.revision, taskKeys: ["deliver"] };
  const ideas = { selectedIds: [idea.id], sources: [source] };
  const update = db.query("UPDATE pilot_epics SET plan = ? WHERE epic_id = ?");
  withPilotWrite(db, () => {
    update.run(JSON.stringify({ ideas }), epic.id);
    linkIdeasToEpic(db, cwd, epic.id, [{ ...source, taskIds: [task.id] }]);
  });

  migrateDatabase(db);
  const changed = { ...ideas, sources: [{ ...source, revision: 2 }] };
  for (const replacement of [{}, { ideas: null }, { ideas: JSON.stringify(ideas) }, { ideas: changed }]) {
    expect(() => withPilotWrite(db, () => {
      db.query("UPDATE tasks SET title = 'Discarded' WHERE id = ?").run(task.id);
      update.run(JSON.stringify(replacement), epic.id);
    })).toThrow("idea sources");
  }
  expect(() => rollbackDatabase(db, 17)).toThrow("0018_preserve_plan_ideas");
  expect(db.query("SELECT title FROM tasks WHERE id = ?").get(task.id)).toEqual({ title: task.title });
  expect(getIdea(db, idea.id)).toMatchObject({ status: "planned", epicId: epic.id, taskIds: [task.id] });
  const amended = JSON.stringify({ intent: "Clarify delivery", ideas });
  withPilotWrite(db, () => update.run(amended, epic.id));
  expect(db.query("SELECT plan FROM pilot_epics WHERE epic_id = ?").get(epic.id)).toEqual({ plan: amended });

  const second = createIdea(db, cwd, { title: "Check both results" });
  const addition = { ...source, ideaId: second.id };
  const appended = { selectedIds: [idea.id, second.id], sources: [source, addition] };
  const save = (ideas: unknown) => withPilotWrite(db, () => update.run(JSON.stringify({ ideas }), epic.id));
  rollbackDatabase(db, 20);
  expect(() => save(appended)).toThrow("idea sources");
  migrateDatabase(db);
  withPilotWrite(db, () => {
    linkIdeasToEpic(db, cwd, epic.id, [{ ...addition, taskIds: [task.id] }]);
    save(appended);
  });
  for (const replacement of [ideas, { ...appended, selectedIds: [second.id, idea.id] },
    { ...appended, sources: [source, { ...addition, taskKeys: ["different"] }] }]) {
    expect(() => save(replacement)).toThrow("idea sources");
  }
  rollbackDatabase(db, 20);
  expect(() => save(ideas)).toThrow("idea sources");
  expect(db.query("SELECT plan FROM pilot_epics WHERE epic_id = ?").get(epic.id)).toEqual({
    plan: JSON.stringify({ ideas: appended }),
  });
});
