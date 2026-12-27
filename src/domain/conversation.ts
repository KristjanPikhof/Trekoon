import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";

import { loadPilot, questionRecipient, type Pilot, type QuestionRecipient } from "../pilot/workflow";
import { writeTransaction } from "../storage/database";
import { appendEventWithGitContext, nextEventTimestamp, withTransactionEventContext } from "../sync/event-writes";
import { resolveGitContext } from "../sync/git-context";
import { DomainError, type ErrorCode } from "./types";

export interface ConversationMessage {
  id: string;
  epicId: string;
  taskId: string | null;
  kind: "comment" | "question" | "reply" | "instruction";
  text: string;
  author: string;
  createdAt: number;
  replyTo: string | null;
  recipient: string | null;
  recipientKind: "lead" | "owner" | null;
  sourceId: string;
}

export interface ConversationActor {
  kind: "lead" | "owner";
  name: string;
  /** An assigned pilot role can act only in this task. */
  taskId?: string;
}

export interface ConversationPost {
  epicId: string;
  taskId?: string | null;
  kind: "question" | "comment";
  expectedRecipient?: QuestionRecipient;
  text: string;
  requestId: string;
}

type ConversationReply = Pick<ConversationPost, "epicId" | "text" | "requestId"> & { replyTo: string };

const COLUMNS = `id,epic_id AS epicId,task_id AS taskId,kind,text,author,created_at AS createdAt,
  reply_to AS replyTo,recipient,recipient_kind AS recipientKind,id AS sourceId`;

function fail(code: ErrorCode, message: string): never {
  throw new DomainError({ code, message });
}

function ownerOf(db: Database, epicId: string, taskId: string): { owner: string | null } | null {
  return db.query<{ owner: string | null }, [string, string]>(
    "SELECT owner FROM tasks WHERE epic_id=? AND id=?",
  ).get(epicId, taskId);
}

// Only steerPilot created human/<task> instructions addressed to the lead.
// Role-to-role handoffs, questions, and free-form brief text have no board visibility.
function boardInstructions(db: Database, epicId: string, selectedTask?: string): ConversationMessage[] {
  const pilot = loadPilot(db, epicId);
  if (!pilot) return [];
  const out: ConversationMessage[] = [];
  for (const message of pilot.state.messages) {
    if (message.kind !== "instruction" || message.sender !== "board user" ||
      message.to !== "lead" || !message.from.startsWith("human/")) continue;
    const taskId = message.from.slice("human/".length);
    if (!pilot.titles.has(taskId) || (selectedTask && selectedTask !== taskId)) continue;
    const original: ConversationMessage = {
      id: message.id, sourceId: message.id, epicId, taskId, kind: "instruction", text: message.text,
      author: message.sender, createdAt: message.at, replyTo: null, recipient: "lead", recipientKind: "lead",
    };
    out.push(original);
    if (!message.answer || !message.answeredBy) continue;
    let answeredAt = message.answeredAt;
    if (answeredAt === undefined) {
      // Old answers recorded time on the history entry, without a message ID.
      // Match only when both sides uniquely identify the exchange.
      const sameAnswer = pilot.state.messages.filter(m => m.answer === message.answer && m.answeredBy === message.answeredBy);
      const history = pilot.state.history.filter(h => h.action === "answered" && h.actor === message.answeredBy &&
        h.detail === message.answer && h.at >= message.at);
      if (sameAnswer.length === 1 && history.length === 1) answeredAt = history[0]!.at;
    }
    if (answeredAt !== undefined) out.push({
      ...original, id: message.id + "/answer", kind: "reply", text: message.answer, createdAt: answeredAt,
      author: message.answeredBy, replyTo: message.id, recipient: null, recipientKind: null,
    });
  }
  return out;
}

export function listConversation(db: Database, epicId: string, taskId?: string): ConversationMessage[] {
  if (!db.query("SELECT 1 FROM epics WHERE id=?").get(epicId)) fail("not_found", "Epic not found.");
  const query = `SELECT ${COLUMNS} FROM conversation_messages WHERE epic_id=?`;
  const stored = taskId
    ? db.query<ConversationMessage, [string, string]>(query + " AND task_id=?").all(epicId, taskId)
    : db.query<ConversationMessage, [string]>(query).all(epicId);
  return stored.concat(boardInstructions(db, epicId, taskId))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

interface ConversationActivity {
  count: number;
  updatedAt: number;
}

export function conversationActivity(db: Database) {
  const rows = db.query<ConversationActivity & { epicId: string; taskId: string | null }, []>(
    `SELECT epic_id AS epicId, task_id AS taskId, COUNT(*) AS count, MAX(created_at) AS updatedAt
     FROM conversation_messages GROUP BY epic_id, task_id`,
  ).all();
  const epics = new Map<string, ConversationActivity>();
  const tasks = new Map<string, ConversationActivity>();
  for (const { epicId, taskId, count, updatedAt } of rows) {
    const epic = epics.get(epicId);
    epics.set(epicId, { count: (epic?.count ?? 0) + count, updatedAt: Math.max(epic?.updatedAt ?? 0, updatedAt) });
    if (taskId) tasks.set(taskId, { count, updatedAt });
  }
  return { epics, tasks };
}

export function conversationVersions(db: Database): Map<string, number> {
  return new Map(Array.from(conversationActivity(db).epics, ([id, activity]) => [id, activity.count]));
}

function deliveryFor(question: ConversationMessage, actor: ConversationActor, taskOwner: string | null, pilot: Pilot | null): "addressed" | "lead_fallback" | null {
  if (actor.taskId && actor.taskId !== question.taskId) return null;
  const currentLead = actor.kind === "lead" && (!pilot || actor.name === pilot.row.lead_name);
  if (question.recipientKind === "lead") return currentLead ? "addressed" : null;
  const current = questionRecipient(pilot, question.taskId, taskOwner);
  if (current.kind === "lead" || current.name !== question.recipient) return currentLead ? "lead_fallback" : null;
  if (pilot && question.taskId) {
    const selfAssigned = pilot.state.tasks[question.taskId]?.worker?.hash === "";
    if (selfAssigned) return currentLead ? "addressed" : null;
  }
  return actor.kind === "owner" && actor.name === question.recipient ? "addressed" : null;
}

export interface BoardInbox {
  label: string;
  replyCommand?: string;
  questions: (ConversationMessage & { delivery: "addressed" | "lead_fallback" })[];
}

export function boardInbox(db: Database, epicId: string, actor: ConversationActor): BoardInbox {
  const rows = db.query<ConversationMessage & { owner: string | null }, [string]>(
    `SELECT ${COLUMNS}, (SELECT owner FROM tasks WHERE id=q.task_id AND epic_id=q.epic_id) AS owner
     FROM conversation_messages q WHERE epic_id=? AND kind='question'
     AND NOT EXISTS(SELECT 1 FROM conversation_messages r WHERE r.reply_to=q.id) ORDER BY created_at,id`,
  ).all(epicId);
  const pilot = rows.length ? loadPilot(db, epicId) : null;
  const questions = rows.flatMap(({ owner, ...question }) => {
    const delivery = deliveryFor(question, actor, owner, pilot);
    return delivery ? [{ ...question, delivery }] : [];
  });
  const identity = pilot ? "" : actor.kind === "lead" ? " --lead" : " --owner <name>";
  return {
    label: actor.kind === "lead" ? "Lead inbox" : "Owner inbox",
    questions,
    ...(questions.length ? { replyCommand: `trekoon --toon epic reply ${epicId} --ref <question-id> --text <reply> --request-id <key>${identity}` } : {}),
  };
}

function validateWrite(text: string, author: string, requestId: string): void {
  if (![text, author, requestId].every(value => typeof value === "string" && value.trim().length > 0)) {
    fail("invalid_input", "Supply a message, author and stable request ID.");
  }
}

function retry(db: Database, epicId: string, author: string, requestId: string): ConversationMessage | null {
  return db.query<ConversationMessage, [string, string, string]>(
    `SELECT ${COLUMNS} FROM conversation_messages WHERE epic_id=? AND author=? AND request_id=?`,
  ).get(epicId, author, requestId);
}

function record(db: Database, cwd: string, fields: Omit<ConversationMessage, "id" | "sourceId" | "createdAt">, requestId: string): ConversationMessage {
  const id = randomUUID();
  // Monotonic within an epic, including independent processes posting in the same millisecond.
  const latest = db.query<{ at: number | null }, [string]>(
    "SELECT MAX(created_at) AS at FROM conversation_messages WHERE epic_id=?",
  ).get(fields.epicId);
  const createdAt = Math.max(nextEventTimestamp(db), (latest?.at ?? 0) + 1);
  const message = { ...fields, id, sourceId: id, createdAt };
  db.query(`INSERT INTO conversation_messages
    (id,epic_id,task_id,kind,text,author,created_at,reply_to,recipient,recipient_kind,request_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, fields.epicId, fields.taskId, fields.kind, fields.text,
      fields.author, createdAt, fields.replyTo, fields.recipient, fields.recipientKind, requestId);
  const eventId = appendEventWithGitContext(db, cwd, { entityKind: "conversation", entityId: id, operation: "conversation.created",
    fields: { ...message, requestId } });
  db.query("INSERT INTO conversation_applied_events(event_id) VALUES (?)").run(eventId);
  return message;
}

export const BOARD_USER = "board user";

export function postConversation(db: Database, cwd: string, input: ConversationPost, author = BOARD_USER): ConversationMessage {
  validateWrite(input.text, author, input.requestId);
  if (input.kind !== "comment" && input.kind !== "question") fail("invalid_input", "Choose comment or question.");
  const git = resolveGitContext(cwd);
  return writeTransaction(db, () => withTransactionEventContext(db, git, () => {
    const taskId = input.taskId ?? null;
    const old = retry(db, input.epicId, author, input.requestId);
    if (old) {
      if (old.kind !== input.kind || old.taskId !== taskId || old.text !== input.text) {
        fail("invalid_input", "This request ID identifies a different message.");
      }
      return old;
    }
    if (!db.query("SELECT 1 FROM epics WHERE id=?").get(input.epicId)) fail("not_found", "Epic not found.");
    const task = taskId !== null ? ownerOf(db, input.epicId, taskId) : null;
    if (taskId !== null && !task) fail("not_found", "Task not found in this epic.");
    const address = input.kind === "question"
      ? questionRecipient(task ? loadPilot(db, input.epicId) : null, taskId, task?.owner ?? null) : null;
    const recipientKind = address?.kind ?? null;
    const recipient = address?.name ?? null;
    if (input.expectedRecipient && (recipientKind !== input.expectedRecipient.kind || recipient !== input.expectedRecipient.name)) {
      throw new DomainError({
        code: "precondition_failed",
        message: "The recipient changed. Review the current recipient and send again.",
        details: { currentRecipient: { kind: recipientKind, name: recipient }, expectedRecipient: input.expectedRecipient },
      });
    }
    return record(db, cwd, { epicId: input.epicId, taskId, kind: input.kind, text: input.text,
      author, replyTo: null, recipient, recipientKind }, input.requestId);
  }));
}

export function replyToConversation(db: Database, cwd: string, input: ConversationReply, actor: ConversationActor): ConversationMessage {
  validateWrite(input.text, actor.name, input.requestId);
  const git = resolveGitContext(cwd);
  return writeTransaction(db, () => withTransactionEventContext(db, git, () => {
    const question = db.query<ConversationMessage, [string, string]>(
      `SELECT ${COLUMNS} FROM conversation_messages WHERE epic_id=? AND id=? AND kind='question'`,
    ).get(input.epicId, input.replyTo);
    if (!question) fail("not_found", "Question not found in this epic.");
    if (actor.taskId && actor.taskId !== question.taskId) fail("permission_denied", "Use your own assignment.");
    const currentOwner = question.taskId ? ownerOf(db, input.epicId, question.taskId)?.owner ?? null : null;
    if (!deliveryFor(question, actor, currentOwner, loadPilot(db, input.epicId))) fail("permission_denied", "This question is addressed to another recipient.");
    const old = retry(db, input.epicId, actor.name, input.requestId);
    if (old) {
      if (old.replyTo !== question.id || old.text !== input.text) fail("invalid_input", "This request ID identifies a different message.");
      return old;
    }
    if (db.query("SELECT 1 FROM conversation_messages WHERE reply_to=?").get(question.id)) {
      fail("invalid_input", "This question already has a reply.");
    }
    return record(db, cwd, { epicId: question.epicId, taskId: question.taskId, kind: "reply", text: input.text,
      author: actor.name, replyTo: question.id, recipient: null, recipientKind: null }, input.requestId);
  }));
}
