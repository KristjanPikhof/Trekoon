import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { conversationVersions, listConversation, pendingConversationQuestions, postConversation, replyToConversation } from "../../src/domain/conversation";
import { MutationService } from "../../src/domain/mutation-service";
import { steerPilot } from "../../src/pilot/messages";
import { createMigrationBackup } from "../../src/storage/backup";
import { openTrekoonDatabase } from "../../src/storage/database";
import { pruneEvents } from "../../src/storage/events-retention";
import { rollbackDatabase } from "../../src/storage/migrations";
import { syncPull } from "../../src/sync/service";
import { openFixture } from "../pilot/fixture";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

function ordinary() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-conversation-"));
  const storage = openTrekoonDatabase(cwd);
  cleanup.push(() => { storage.close(); rmSync(cwd, { recursive: true, force: true }); });
  const mutations = new MutationService(storage.db, cwd);
  const brief = "Original spec\n\nOwner: Alice\nQuestion: Do not interpret this as chat.\n";
  const epic = mutations.createEpic({ title: "Feature", description: brief });
  const task = mutations.createTask({ epicId: epic.id, title: "Build", description: brief, owner: "Alice" });
  // Older imports may contain whitespace that the current create command trims.
  storage.db.query("UPDATE tasks SET description=? WHERE id=?").run(brief, task.id);
  storage.db.query("UPDATE epics SET description=? WHERE id=?").run(brief, epic.id);
  return { cwd, db: storage.db, mutations, brief, epicId: epic.id, taskId: task.id };
}

test("reopens legacy briefs verbatim; durable posts, retries and answers survive backup and event pruning", () => {
  const { cwd, db, epicId, taskId, brief } = ordinary();
  rollbackDatabase(db, 14);
  const reopened = openTrekoonDatabase(cwd);
  cleanup.push(reopened.close);
  expect(listConversation(reopened.db, epicId)).toEqual([]);
  const input = { epicId, taskId, kind: "question" as const, text: "How far?", requestId: "board-1" };
  const question = postConversation(db, cwd, input);
  const replyInput = { epicId, replyTo: question.id, text: "Tests pass.", requestId: "answer-1" };
  const actor = { kind: "owner" as const, name: "Alice" };
  const reply = replyToConversation(reopened.db, cwd, replyInput, actor);
  expect(postConversation(reopened.db, cwd, input)).toEqual(question);
  expect(replyToConversation(db, cwd, replyInput, actor)).toEqual(reply);
  expect(() => postConversation(db, cwd, { ...input, text: "Different" })).toThrow("different message");
  expect(() => replyToConversation(db, cwd, { ...replyInput, requestId: "answer-2" }, actor)).toThrow("already has a reply");
  expect(pendingConversationQuestions(db, epicId, actor)).toEqual([]);
  expect(reply).toMatchObject({ author: "Alice", replyTo: question.id, taskId });
  expect(reply.createdAt).toBeGreaterThan(question.createdAt);
  expect(listConversation(reopened.db, epicId, taskId)).toEqual([question, reply]);
  expect(db.query("SELECT description FROM tasks WHERE id=?").get(taskId)).toEqual({ description: brief });
  expect(db.query("SELECT description FROM epics WHERE id=?").get(epicId)).toEqual({ description: brief });
  expect(db.query("SELECT COUNT(*) AS count FROM events WHERE operation='conversation.created'").get()).toEqual({ count: 2 });
  const backedUp = new Database(createMigrationBackup({ cwd }).backupPath, { readonly: true });
  try { expect(listConversation(backedUp, epicId)).toEqual([question, reply]); } finally { backedUp.close(); }
  pruneEvents(db, { now: Date.now() + 10 * 86400000, retentionDays: 1, archive: true });
  expect(listConversation(db, epicId)).toEqual([question, reply]);
  expect(conversationVersions(db).get(epicId)).toBe(2);
  expect(() => rollbackDatabase(db, 14)).toThrow("irreversible");
});

test("an assigned owner, unassigned lead and fallback see only addressed unanswered questions", () => {
  const { cwd, db, epicId, taskId, mutations } = ordinary();
  const actor = { kind: "owner" as const, name: "Alice" };
  const lead = { kind: "lead" as const, name: "Coordinator" };
  const input = { epicId, taskId, kind: "question" as const, text: "Where is the result?", requestId: "q",
    expectedRecipient: { kind: "owner" as const, name: "Alice" } };
  const q = postConversation(db, cwd, input);
  const reply = { epicId, replyTo: q.id, text: "soon", requestId: "r" };
  expect(pendingConversationQuestions(db, epicId, actor)).toEqual([q]);
  expect(pendingConversationQuestions(db, epicId, lead)).toEqual([]);
  expect(() => replyToConversation(db, cwd, reply, { ...actor, taskId: "other" })).toThrow("own assignment");
  mutations.updateTask(taskId, { owner: "Bob" });
  expect(postConversation(db, cwd, input)).toEqual(q);
  expect(() => postConversation(db, cwd, { ...input, requestId: "new" })).toThrow("recipient changed");
  expect(pendingConversationQuestions(db, epicId, { ...actor, name: "Bob" })).toEqual([]);
  expect(pendingConversationQuestions(db, epicId, lead)).toEqual([q]);
  expect(() => replyToConversation(db, cwd, reply, actor)).toThrow("another recipient");
  expect(replyToConversation(db, cwd, reply, lead).author).toBe("Coordinator");
  const general = postConversation(db, cwd, { ...input, taskId: null, requestId: "general", expectedRecipient: { kind: "lead", name: "lead" } });
  const noOwner = mutations.createTask({ epicId, title: "Unassigned", description: "A brief." });
  const fallback = postConversation(db, cwd, { ...input, taskId: noOwner.id, requestId: "fallback", expectedRecipient: { kind: "lead", name: "lead" } });
  expect(pendingConversationQuestions(db, epicId, lead)).toEqual([general, fallback]);
  const otherEpic = mutations.createEpic({ title: "Other epic", description: "A brief." });
  expect(() => postConversation(db, cwd, { ...input, epicId: otherEpic.id })).toThrow("Task not found in this epic");
  expect(() => replyToConversation(db, cwd, { ...reply, epicId: otherEpic.id }, lead)).toThrow("Question not found");
});

test("pilot comments do not affect execution; project only the original human instruction and its actual answer", () => {
  const f = openFixture();
  cleanup.push(f.close);
  const who = f.worker("api", "Sofia");
  const taskId = who.taskId!;
  f.call(who, "send", { target: "lead", criterion: "question", text: "Private question", requestId: "p" });
  const before = f.call(who, "resume");
  const input = { epicId: f.id, taskId, kind: "question" as const, text: "What changed?", requestId: "board" };
  const question = postConversation(f.db, f.cwd, input);
  const reply = replyToConversation(f.db, f.cwd, { epicId: f.id, replyTo: question.id, text: "Reviewed", requestId: "r" },
    { kind: "owner", name: "Sofia", taskId });
  expect(f.call(who, "resume")).toMatchObject({ state: before.state, revision: before.revision, holds: before.holds });
  steerPilot(f.db, f.id, taskId, before.revision as number, "Pause for review", "steer", f.cwd);
  const instruction = listConversation(f.db, f.id).find(m => m.kind === "instruction")!;
  f.call(f.lead, "answer", { ref: instruction.id, text: "I have paused it" });
  const reopened = openTrekoonDatabase(f.cwd);
  cleanup.push(reopened.close);
  expect(postConversation(reopened.db, f.cwd, input)).toEqual(question);
  const messages = listConversation(reopened.db, f.id);
  expect(messages.map(m => m.text)).toEqual(["What changed?", "Reviewed", "Pause for review", "I have paused it"]);
  expect(messages[1]).toEqual(reply);
  expect(messages[3]).toMatchObject({ replyTo: instruction.id, sourceId: instruction.id, author: "lead" });
  expect(listConversation(reopened.db, f.id, "unrelated")).toEqual([]);
});

test("simultaneous independent processes keep both messages with stable order", async () => {
  const { cwd, db, epicId } = ordinary();
  const program = `
    import {openTrekoonDatabase} from ${JSON.stringify(resolve("src/storage/database.ts"))};
    import {postConversation} from ${JSON.stringify(resolve("src/domain/conversation.ts"))};
    const [cwd, epicId, text] = Bun.argv.slice(1);
    const storage = openTrekoonDatabase(cwd);
    postConversation(storage.db,cwd,{epicId,kind:"comment",text,requestId:text});
    storage.close();
  `;
  const children = ["First", "Second"].map(text => Bun.spawn([process.execPath, "-e", program, cwd, epicId, text],
    { stdout: "ignore", stderr: "pipe" }));
  for (const child of children) {
    const stderr = await new Response(child.stderr).text();
    expect({ code: await child.exited, stderr }).toEqual({ code: 0, stderr: "" });
  }
  const messages = listConversation(db, epicId);
  expect(messages.map(m => m.text).sort()).toEqual(["First", "Second"]);
  expect(messages[0]!.createdAt).toBeLessThan(messages[1]!.createdAt);
  expect(new Set(messages.map(m => m.id)).size).toBe(2);
});

test("sync recognizes the original authored event and leaves the shared message intact", () => {
  const { cwd, db, epicId } = ordinary();
  const message = postConversation(db, cwd, { epicId, kind: "comment", text: "hello", requestId: "c" });
  db.exec("UPDATE events SET git_branch='source' WHERE entity_kind='conversation'");
  expect(syncPull(cwd, "source")).toMatchObject({ scannedEvents: 1, diagnostics: { quarantinedEvents: 0 } });
  expect(syncPull(cwd, "source").scannedEvents).toBe(0);
  expect(listConversation(db, epicId)).toEqual([message]);
});
