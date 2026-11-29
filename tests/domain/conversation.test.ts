import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { buildBoardSnapshot } from "../../src/board/snapshot";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { conversationVersions, listConversation, boardInbox, postConversation, replyToConversation } from "../../src/domain/conversation";
import { MutationService } from "../../src/domain/mutation-service";
import { steerPilot } from "../../src/pilot/messages";
import { createMigrationBackup } from "../../src/storage/backup";
import { openTrekoonDatabase } from "../../src/storage/database";
import { pruneEvents } from "../../src/storage/events-retention";
import { rollbackDatabase } from "../../src/storage/migrations";
import { syncPull } from "../../src/sync/service";
import pilotPlan from "../fixtures/pilot/session-renewal.json";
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
  expect(boardInbox(db, epicId, actor).questions).toEqual([]);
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
  expect(boardInbox(db, epicId, actor).questions).toEqual([{ ...q, delivery: "addressed" }]);
  expect(boardInbox(db, epicId, lead).questions).toEqual([]);
  expect(() => replyToConversation(db, cwd, reply, { ...actor, taskId: "other" })).toThrow("own assignment");
  mutations.updateTask(taskId, { owner: "Bob" });
  expect(postConversation(db, cwd, input)).toEqual(q);
  expect(() => postConversation(db, cwd, { ...input, requestId: "new" })).toThrow("recipient changed");
  expect(boardInbox(db, epicId, { ...actor, name: "Bob" }).questions).toEqual([]);
  expect(boardInbox(db, epicId, lead).questions).toEqual([{ ...q, delivery: "lead_fallback" }]);
  expect(() => replyToConversation(db, cwd, reply, actor)).toThrow("another recipient");
  expect(replyToConversation(db, cwd, reply, lead).author).toBe("Coordinator");
  const general = postConversation(db, cwd, { ...input, taskId: null, requestId: "general", expectedRecipient: { kind: "lead", name: "lead" } });
  const noOwner = mutations.createTask({ epicId, title: "Unassigned", description: "A brief." });
  const fallback = postConversation(db, cwd, { ...input, taskId: noOwner.id, requestId: "fallback", expectedRecipient: { kind: "lead", name: "lead" } });
  expect(boardInbox(db, epicId, lead).questions).toEqual([{ ...general, delivery: "addressed" }, { ...fallback, delivery: "addressed" }]);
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

test("a pilot plan owner needs a worker assignment to receive and answer board questions", () => {
  const f = openFixture({ ...pilotPlan, tasks: pilotPlan.tasks.map(task => ({ ...task, owner: "Planner" })) });
  cleanup.push(f.close);
  const taskId = f.graph.tasks[0]!.id;
  const lead = { kind: "lead" as const, name: f.lead.name };
  const planned = { kind: "owner" as const, name: "Planner", taskId };
  const post = { epicId: f.id, taskId, kind: "question" as const, text: "Who owns this?", requestId: "before" };
  const answer = { epicId: f.id, text: "I do", requestId: "answer" };
  expect(f.db.query("SELECT owner FROM tasks WHERE id=?").get(taskId)).toEqual({ owner: "Planner" });
  expect(() => postConversation(f.db, f.cwd, { ...post, expectedRecipient: { kind: "owner", name: "Planner" } })).toThrow("recipient changed");
  const before = postConversation(f.db, f.cwd, { ...post, expectedRecipient: { kind: "lead", name: "lead" } });
  expect(before).toMatchObject({ recipientKind: "lead", recipient: "lead" });
  expect(boardInbox(f.db, f.id, planned).questions).toEqual([]);
  expect(boardInbox(f.db, f.id, lead).questions).toEqual([{ ...before, delivery: "addressed" }]);
  expect(() => replyToConversation(f.db, f.cwd, { ...answer, replyTo: before.id }, planned)).toThrow("another recipient");

  f.worker(taskId, "Sofia");
  const assigned = { kind: "owner" as const, name: "Sofia", taskId };
  const toSofia = { ...post, requestId: "assigned", expectedRecipient: { kind: "owner" as const, name: "Sofia" } };
  const during = postConversation(f.db, f.cwd, toSofia);
  expect(during.recipient).toBe("Sofia");
  expect(boardInbox(f.db, f.id, assigned).questions).toEqual([{ ...during, delivery: "addressed" }]);
  expect(replyToConversation(f.db, f.cwd, { ...answer, replyTo: before.id }, lead).replyTo).toBe(before.id);

  const current = f.call(f.lead, "brief", { task: taskId });
  f.call(f.lead, "assign", { task: taskId, name: "Morgan", roleOut: join(f.cwd, "morgan.role"), ref: String(current.revision) });
  expect(postConversation(f.db, f.cwd, toSofia)).toEqual(during);
  expect(() => postConversation(f.db, f.cwd, { ...toSofia, requestId: "stale-preview" })).toThrow("recipient changed");
  expect(boardInbox(f.db, f.id, assigned).questions).toEqual([]);
  expect(boardInbox(f.db, f.id, lead).questions).toEqual([{ ...during, delivery: "lead_fallback" }]);
  expect(() => replyToConversation(f.db, f.cwd, { ...answer, replyTo: during.id }, assigned)).toThrow("another recipient");
  expect(replyToConversation(f.db, f.cwd, { ...answer, requestId: "fallback", replyTo: during.id }, lead).author).toBe(f.lead.name);
  const after = postConversation(f.db, f.cwd, { ...post, requestId: "reassigned", expectedRecipient: { kind: "owner", name: "Morgan" } });
  const newOwner = { ...assigned, name: "Morgan" };
  expect(boardInbox(f.db, f.id, newOwner).questions).toEqual([{ ...after, delivery: "addressed" }]);
  expect(replyToConversation(f.db, f.cwd, { ...answer, replyTo: after.id }, newOwner).author).toBe("Morgan");
});

test("lead transfer routes questions on accepted self-work to the successor and keeps a normal worker grant addressable", () => {
  const f = openFixture();
  cleanup.push(f.close);
  f.call(f.lead, "self", { task: "api" });
  const selfId = f.graph.tasks[0]!.id;
  const formerLead = { kind: "lead" as const, name: f.lead.name };
  // Same display name, separate worker role, on a different task.
  const normal = f.worker("docs", f.lead.name);
  const normalId = normal.taskId!;
  const worker = { kind: "owner" as const, name: normal.name, taskId: normalId };
  const domain = new TrackerDomain(f.db);
  const progress = () => buildBoardSnapshot(domain).epics.find(e => e.id === f.id)!.progress.tasks;
  const ask = (taskId: string, requestId: string) => postConversation(f.db, f.cwd, {
    epicId: f.id, taskId, requestId, kind: "question", text: requestId, expectedRecipient: progress()[taskId]!.questionRecipient,
  });
  for (const [role, task, criterion] of [[f.lead, "api", "contract"], [normal, "docs", "guide"]] as const) {
    f.call(role, "claim", { task });
    const input = { criteriaRevision: 1, summary: "Verified", artifact: "fixture-v1", evidence: { [criterion]: "fixture-v1" } };
    const submission = f.call(role, "submit", { task, input }).submission;
    f.call(f.lead, "accept", { task, ref: String(submission), text: "Reviewed results." });
  }
  const selfBefore = ask(selfId, "self before transfer");
  const normalBefore = ask(normalId, "normal before transfer");
  expect(selfBefore).toMatchObject({ recipient: formerLead.name, recipientKind: "owner" });
  expect(boardInbox(f.db, f.id, formerLead).questions).toEqual([{ ...selfBefore, delivery: "addressed" }]);
  expect(boardInbox(f.db, f.id, worker).questions).toEqual([{ ...normalBefore, delivery: "addressed" }]);
  f.call(f.lead, "transfer", { name: "Successor", roleOut: join(f.cwd, "successor.role") });
  const successor = { kind: "lead" as const, name: "Successor" };
  const afterTransfer = progress();
  expect(afterTransfer[selfId]).toMatchObject({ owner: formerLead.name, questionRecipient: { kind: "lead", name: "lead" } });
  expect(afterTransfer[normalId]).toMatchObject({ owner: normal.name, questionRecipient: { kind: "owner", name: normal.name } });
  const selfAfter = ask(selfId, "self after transfer");
  const normalAfter = ask(normalId, "normal after transfer");
  expect(selfAfter).toMatchObject({ recipientKind: "lead", recipient: "lead" });
  expect(boardInbox(f.db, f.id, successor).questions).toEqual([{ ...selfBefore, delivery: "lead_fallback" }, { ...selfAfter, delivery: "addressed" }]);
  expect(boardInbox(f.db, f.id, formerLead).questions).toEqual([]);
  expect(boardInbox(f.db, f.id, worker).questions).toEqual([{ ...normalBefore, delivery: "addressed" }, { ...normalAfter, delivery: "addressed" }]);
  const answer = { epicId: f.id, requestId: "r1", replyTo: selfBefore.id, text: "Reviewed again." };
  expect(() => replyToConversation(f.db, f.cwd, answer, formerLead)).toThrow("another recipient");
  expect(replyToConversation(f.db, f.cwd, answer, successor).author).toBe(successor.name);
  expect(replyToConversation(f.db, f.cwd, { ...answer, requestId: "r2", replyTo: selfAfter.id }, successor).author).toBe(successor.name);
  expect(replyToConversation(f.db, f.cwd, { ...answer, replyTo: normalAfter.id }, worker).author).toBe(normal.name);
  expect(listConversation(f.db, f.id).find(m => m.id === selfBefore.id)).toEqual(selfBefore);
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
