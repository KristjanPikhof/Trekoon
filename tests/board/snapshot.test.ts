import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { openTrekoonDatabase } from "../../src/storage/database";
import { withPilotWrite } from "../../src/storage/pilot-guards";
import { openWorksheetFixture } from "./worksheet-fixture";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace: string = mkdtempSync(join(tmpdir(), "trekoon-snapshot-"));
  tempDirs.push(workspace);
  return workspace;
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next: string | undefined = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("buildBoardSnapshot", (): void => {
  test("groups tasks under their epics via map lookup (no global filter)", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epicA = mutations.createEpic({ title: "Alpha", description: "First epic" });
      const epicB = mutations.createEpic({ title: "Beta", description: "Second epic" });
      const taskA1 = mutations.createTask({ epicId: epicA.id, title: "A1", description: "task one" });
      const taskA2 = mutations.createTask({ epicId: epicA.id, title: "A2", description: "task two" });
      const taskB1 = mutations.createTask({ epicId: epicB.id, title: "B1", description: "task three" });

      const domain = new TrackerDomain(storage.db);
      const snapshot = buildBoardSnapshot(domain);

      const alpha = snapshot.epics.find((epic) => epic.id === epicA.id);
      const beta = snapshot.epics.find((epic) => epic.id === epicB.id);
      // Map lookup must produce identical taskIds to filtering snapshotTasks by epicId.
      const expectedAlphaIds = snapshot.tasks.filter((task) => task.epicId === epicA.id).map((task) => task.id);
      const expectedBetaIds = snapshot.tasks.filter((task) => task.epicId === epicB.id).map((task) => task.id);
      expect(alpha?.taskIds).toEqual(expectedAlphaIds);
      expect(beta?.taskIds).toEqual(expectedBetaIds);
      // Sanity check task IDs are present and disjoint between epics.
      expect(new Set(alpha?.taskIds)).toEqual(new Set([taskA1.id, taskA2.id]));
      expect(new Set(beta?.taskIds)).toEqual(new Set([taskB1.id]));
      // Counts must reflect grouped tasks, not the global task list.
      expect(alpha?.counts.todo).toBe(2);
      expect(beta?.counts.todo).toBe(1);
    } finally {
      storage.close();
    }
  });

  test("includes epics with zero tasks via empty default array", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epicEmpty = mutations.createEpic({ title: "Empty", description: "No tasks here" });
      const epicPopulated = mutations.createEpic({ title: "Populated", description: "Has work" });
      mutations.createTask({ epicId: epicPopulated.id, title: "T1", description: "first task" });

      const domain = new TrackerDomain(storage.db);
      const snapshot = buildBoardSnapshot(domain);

      const empty = snapshot.epics.find((epic) => epic.id === epicEmpty.id);
      expect(empty).toBeDefined();
      expect(empty?.taskIds).toEqual([]);
      expect(empty?.counts).toEqual({ todo: 0, blocked: 0, in_progress: 0, done: 0 });
      expect(empty?.searchText).toBe("empty no tasks here");
    } finally {
      storage.close();
    }
  });

  test("preserves searchText derivation aligned with domain task order", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const mutations = new MutationService(storage.db, cwd);
      const epic = mutations.createEpic({ title: "Roadmap", description: "Plan release" });
      mutations.createTask({ epicId: epic.id, title: "First", description: "alpha description" });
      mutations.createTask({ epicId: epic.id, title: "Second", description: "beta description" });
      mutations.createTask({ epicId: epic.id, title: "Third", description: "gamma description" });

      const domain = new TrackerDomain(storage.db);
      const snapshot = buildBoardSnapshot(domain);

      const epicSnapshot = snapshot.epics.find((entry) => entry.id === epic.id);
      // taskIds must mirror the same per-epic task order used to build searchText.
      const expected = snapshot.tasks.filter((task) => task.epicId === epic.id).map((task) => task.id);
      expect(epicSnapshot?.taskIds).toEqual(expected);
      // searchText concatenates epic + per-task search text in matching order.
      const expectedText = ["roadmap plan release", ...snapshot.tasks
        .filter((task) => task.epicId === epic.id)
        .map((task) => task.searchText)].join(" ").toLowerCase();
      expect(epicSnapshot?.searchText).toBe(expectedText);
    } finally {
      storage.close();
    }
  });
});

test("ending task review and verifying the integrated epic are independent records after restart", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("accepted");
    const reload = async () => {
      const saved = openTrekoonDatabase(f.cwd);
      try {
        const handle = createBoardApiHandler({ db: saved.db, cwd: f.cwd, token: "board" });
        const get = (path: string) => handle(new Request("http://board.test" + path, { headers: { cookie: "trekoon_board_session=board" } }));
        const response = await get(`/api/epics/${f.id}/closure`);
        expect(response.status).toBe(200);
        const { closure } = (await response.json()).data;
        const proof = closure?.proof?.print;
        if (proof?.href) expect(await (await get(proof.href)).text()).toBe("Portrait and landscape matched.");
        return { closure, epic: buildBoardSnapshot(new TrackerDomain(saved.db)).epics.find(e => e.id === f.id)! };
      } finally { saved.close(); }
    };
    const accepted = await reload();
    expect(accepted.epic.progress).toMatchObject({ completed: 13, total: 13, phase: "current" });
    expect(accepted.closure).toBeNull();
    f.advanceTo("closed");
    const closed = await reload();
    expect(closed.epic.progress.phase).toBe("completed");
    expect(closed.epic.pilot!.tasks.find(t => t.id === f.ids.publish)!.submissionVerdict?.at)
      .toBe(Date.parse("2026-12-23T18:41:49+02:00"));
    expect(closed.closure).toMatchObject({ at: Date.parse("2026-12-23T18:48:18+02:00"), verifiedBy: "lead",
      revision: "Worksheet build 3", observed: expect.stringContaining("Physical printers were not tested."),
      proof: { print: { label: "print-check.txt", status: "available" } } });
    expect(JSON.stringify(closed.closure)).not.toMatch(/sha256|snapshots|\.trekoon\//u);
    withPilotWrite(f.db, () => f.db.query(`UPDATE pilot_epics
      SET workflow=json_remove(workflow, '$.history[#-1]', '$.closure.snapshots') WHERE epic_id=?`).run(f.id));
    const partial = await reload();
    expect(partial.closure.at).toBeNull();
    expect(partial.closure.proof.print).toMatchObject({ status: "local-only", href: null });
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=json_remove(workflow, '$.closure') WHERE epic_id=?").run(f.id));
    const old = await reload();
    expect(old.closure).toBeNull();
    expect(old.epic.pilot?.closure).toBeUndefined();
  } finally { f.close(); }
});
