import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { runEpic } from "../../src/commands/epic";
import { runPilotAction } from "../../src/pilot/actions";
import { readRole } from "../../src/pilot/role";
import { readPilotOverview } from "../../src/pilot/workflow";
import { openTrekoonDatabase } from "../../src/storage/database";

test("steering only pauses its target, rejects an old revision and delivers once across a restart", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-pilot-steer-"));
  let storage = openTrekoonDatabase(cwd);
  try {
    const plan = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", join(import.meta.dir, "../fixtures/pilot/session-renewal.json")] });
    expect(plan.ok).toBe(true);
    const { epic } = plan.data as { epic: { id: string } };
    const leadFile = join(cwd, "lead.role");
    runPilotAction(storage.db, cwd, epic.id, "lead", { role: null, name: "Lead", roleOut: leadFile });
    const role = readRole(leadFile);
    for (const task of ["api", "docs"]) {
      runPilotAction(storage.db, cwd, epic.id, "self", { role, task });
      runPilotAction(storage.db, cwd, epic.id, "claim", { role, task });
    }
    const overview = readPilotOverview(storage.db, epic.id)!;
    const task = overview.tasks.find(t => t.title === "Publish the renewal contract")!;
    const handler = createBoardApiHandler({ db: storage.db, cwd, token: "test-session" });
    const steer = (revision: number) => handler(new Request(`http://board.test/api/epics/${epic.id}/tasks/${task.id}/steer`, {
      method: "PATCH", headers: { authorization: "Bearer test-session", "content-type": "application/json",
        "if-match": String(revision), "x-trekoon-idempotency-key": "instruction-1" },
      body: JSON.stringify({ instruction: "Verify the denial fixture." }),
    }));
    const stale = await steer(task.revision - 1);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: "precondition_failed", details: { currentVersion: task.revision } } });
    expect((await steer(task.revision)).status).toBe(200);
    expect((await steer(task.revision)).status).toBe(200);
    storage.close();
    storage = openTrekoonDatabase(cwd);
    const reopened = createBoardApiHandler({ db: storage.db, cwd, token: "test-session" });
    const read = async () => (await reopened(new Request(`http://board.test/api/epics/${epic.id}/conversation`, {
      headers: { authorization: "Bearer test-session" },
    }))).json();
    const { data } = await read();
    expect(data.messages).toEqual([expect.objectContaining({ taskId: task.id, kind: "instruction", recipientKind: "lead" })]);
    expect(data.activity).toContainEqual(expect.objectContaining({ id: data.messages[0].id, taskId: task.id, status: "paused" }));
    const lead = runPilotAction(storage.db, cwd, epic.id, "resume", { role: readRole(leadFile) });
    expect(lead).toMatchObject({ inbox: [expect.objectContaining({ text: "Verify the denial fixture.", to: "lead" })],
      tasks: expect.arrayContaining([expect.objectContaining({ id: task.id, state: "paused" }),
        expect.objectContaining({ title: "Document when renewal runs", state: "active" })]) });
    runPilotAction(storage.db, cwd, epic.id, "send", { role, target: "docs", requestId: "private", text: "PRIVATE-NOTE" });
    for (let i = 0; i < 2; i++) {
      runPilotAction(storage.db, cwd, epic.id, "answer", { role, ref: data.messages[0].id, text: "Denied access as expected." });
    }
    const after = await read();
    expect(after.data.messages).toEqual([
      data.messages[0], expect.objectContaining({ kind: "reply", replyTo: data.messages[0].id, taskId: task.id, author: "Lead" }),
    ]);
    expect(JSON.stringify(after)).not.toContain("PRIVATE-NOTE");
  } finally {
    storage.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
