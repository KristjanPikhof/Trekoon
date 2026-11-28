import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase } from "../../src/storage/database";

test("a board question survives retries, keeps its author and checks the displayed recipient", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-board-discussion-"));
  const storage = openTrekoonDatabase(cwd);
  try {
    const tracker = new MutationService(storage.db, cwd);
    const epic = tracker.createEpic({ title: "Articles", description: "Restore a paragraph." });
    const task = tracker.createTask({ epicId: epic.id, title: "Reader", description: "Open on mobile.", owner: "Leo" });
    const handle = createBoardApiHandler({ cwd, db: storage.db, token: "fixture" });
    const url = `http://board.test/api/epics/${epic.id}/conversation`;
    const headers = { authorization: "Bearer fixture", "content-type": "application/json" };
    const send = (requestId: string, kind = "question") => handle(new Request(url, {
      method: "POST", headers: { ...headers, "x-trekoon-idempotency-key": requestId },
      body: JSON.stringify({ taskId: task.id, kind, text: "Which paragraph?", author: "Leo",
        expectedRecipient: { kind: "owner", name: "Leo" } }),
    }));
    expect((await handle(new Request(url))).status).toBe(401);
    const first = await (await send("q1")).json();
    expect(first.data.message).toMatchObject({ author: "board user", recipient: "Leo", kind: "question" });
    expect(first.data.snapshotDelta.epics[0]).toMatchObject({ conversationVersion: 1 });
    tracker.updateTask(task.id, { owner: "Mira" });
    expect((await (await send("q1")).json()).data.message.id).toBe(first.data.message.id);
    expect((await send("q2")).status).toBe(409);
    expect((await send("r1", "reply")).status).toBe(400);
    const read = await (await handle(new Request(url, { headers }))).json();
    expect(read.data.messages).toEqual([first.data.message]);
    expect(read.data.activity).toEqual([]);
  } finally {
    storage.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
