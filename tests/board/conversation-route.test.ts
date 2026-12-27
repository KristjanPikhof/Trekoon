import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { replyToConversation } from "../../src/domain/conversation";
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

    const comment = () => handle(new Request(url, {
      method: "POST", headers: { ...headers, "x-trekoon-idempotency-key": "epic-comment" },
      body: JSON.stringify({ taskId: null, kind: "comment", text: "Check both layouts." }),
    }));
    expect((await comment()).ok).toBe(true);
    expect((await comment()).ok).toBe(true);
    const answer = { epicId: epic.id, replyTo: first.data.message.id, text: "The opening paragraph.", requestId: "reply" };
    const sameAnswer = () => replyToConversation(storage.db, cwd, answer, { kind: "lead", name: "Lead" });
    const reply = sameAnswer();
    expect(sameAnswer()).toEqual(reply);
    const after = await (await handle(new Request(url, { headers }))).json();
    expect(after.data.messages).toEqual([
      first.data.message,
      expect.objectContaining({ kind: "comment", text: "Check both layouts.", taskId: null }),
      expect.objectContaining({ kind: "reply", id: reply.id, replyTo: first.data.message.id, taskId: task.id }),
    ]);
  } finally {
    storage.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("response redaction keeps ordinary prose and safe links while hiding credentials and local files", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-board-prose-"));
  const storage = openTrekoonDatabase(cwd);
  try {
    const tracker = new MutationService(storage.db, cwd);
    const description = [
      "Study basic fractions. See https://example.test/home/student for examples.",
      "Authorization: Basic PRIVATE-MARKER",
      "Authorization: Bearer PRIVATE-MARKER",
      "trekoon_board_session=SYNTHETIC-CREDENTIAL",
      "trekoon_board_session_31415=SYNTHETIC-CREDENTIAL",
      'Proof at "/Users/fake/Paper Studio/PRIVATE-MARKER/test.txt" is local.',
      'Read "/Users/fake/Paper Studio/PRIVATE-MARKER.txt". Then continue.',
      "See `/home/example/Paper Studio/PRIVATE-MARKER.txt` or '/tmp/Paper Studio/PRIVATE-MARKER.txt'!",
      "Unquoted /Users/fake/Paper Studio/PRIVATE-MARKER/test.txt and /tmp/Paper\\ Studio/PRIVATE-MARKER.txt",
      "Basic dXNlcjpwYXNz",
    ].join("\n");
    const epic = tracker.createEpic({ title: "Basic exercises", description });
    const handle = createBoardApiHandler({ cwd, db: storage.db, token: "fixture" });
    const headers = { authorization: "Bearer fixture", "content-type": "application/json" };
    const snapshot = await handle(new Request("http://board.test/api/snapshot", { headers }));
    const response = await handle(new Request(`http://board.test/api/epics/${epic.id}/conversation`, {
      method: "POST", headers: { ...headers, "x-trekoon-idempotency-key": "prose" },
      body: JSON.stringify({ kind: "comment", text: description }),
    }));
    for (const payload of [await snapshot.text(), await response.text()]) {
      expect(payload).toContain("Basic exercises");
      expect(payload).toContain("Study basic fractions.");
      expect(payload).toContain("https://example.test/home/student");
      expect(payload).toContain("is local.");
      expect(payload).toContain("Then continue.");
      expect(payload).not.toMatch(/PRIVATE-MARKER|SYNTHETIC-CREDENTIAL|dXNlcjpwYXNz|Paper Studio/iu);
    }
  } finally {
    storage.close();
    rmSync(cwd, { force: true, recursive: true });
  }
});
