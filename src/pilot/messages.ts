import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { nextEventTimestamp } from "../sync/event-writes";
import { changePilot, note } from "./record";
import type { PilotRole } from "./role";
import type { Message } from "./state";
import { meaningful } from "./submission";
import { type Pilot, taskFor } from "./workflow";

export class PilotConflict extends Error {
  readonly code = "precondition_failed";
  constructor(readonly currentVersion: number, readonly providedVersion: number) {
    super("The submission has changed. Review the current revision before sending an instruction.");
  }
}
export function address(role: PilotRole) {
  return role.kind === "lead" ? "lead" : role.kind === "reviewer" ? "reviewer/" + role.taskId : role.taskId!;
}
function recipient(p: Pilot, target: string | undefined): string {
  if (target === "lead") return "lead";
  return taskFor(p, target).spec.id;
}
export function addMessage(
  p: Pilot,
  who: string,
  from: string,
  to: string,
  kind: Message["kind"],
  text: string,
  requestId: string,
): Message {
  if (!meaningful(text) || !meaningful(requestId)) {
    throw Error("Supply the message and a stable request ID for retry.");
  }
  const old = p.state.messages.find((m) => m.from === from && m.requestId === requestId);
  if (old) {
    if (old.text !== text || old.to !== to || old.kind !== kind) {
      throw Error("This request ID already identifies a different message.");
    }
    return old;
  }
  const item: Message = {
    id: randomUUID(),
    sender: who,
    from,
    to,
    kind,
    text,
    answer: null,
    answeredBy: null,
    readBy: [],
    requestId,
    at: Date.now(),
  };
  p.state.messages.push(item);
  note(p, who, kind, to === "lead" ? null : to, text);
  return item;
}
export function notifyAssignment(p: Pilot, actor: string, taskId: string, kind: string, detail: string): void {
  const work = p.state.tasks[taskId];
  if (!work?.worker) return;
  const to = work.worker.hash === "" ? "lead" : taskId;
  addMessage(p, actor, "lead", to, "handoff", detail, kind + "/" + taskId + "/" + work.revision);
}
export function sendMessage(
  p: Pilot,
  role: PilotRole,
  to: string | undefined,
  kind: string | undefined,
  text: string,
  requestId: string,
) {
  if (kind !== "handoff" && kind !== "question") throw Error("Choose question or handoff.");
  return addMessage(p, role.name, address(role), recipient(p, to), kind, text, requestId);
}
export function inbox(p: Pilot, role: PilotRole) {
  const to = address(role);
  return p.state.messages.filter((m) =>
    ((m.to === to && !m.answer) || (m.from === to && m.answer)) &&
    (!m.readBy.includes(to) || (m.kind === "question" && !m.answer))
  );
}
export function reply(db: Database, p: Pilot, role: PilotRole, id: string, text: string, ack: boolean) {
  const me = address(role);
  const m = p.state.messages.find((m) => m.id === id);
  if (!m || !(m.to === me || (ack && m.from === me && m.answer))) {
    throw Error("This item is not addressed to this role.");
  }
  if (ack) {
    if (!m.readBy.includes(me)) {
      m.readBy.push(me);
      note(p, role.name, "read", role.taskId, id);
    }
  } else {
    if (!meaningful(text)) throw Error("Supply the answer.");
    if (m.answer && m.answer !== text) throw Error("This item has already been answered.");
    if (!m.answer) {
      m.answer = text;
      m.answeredBy = role.name;
      m.answeredAt = nextEventTimestamp(db);
      m.readBy = m.readBy.filter((v) => v !== m.from);
      note(p, role.name, "answered", role.taskId, text);
    }
  }
  return { id: m.id, answer: m.answer };
}

export function steerPilot(
  db: Database,
  epicId: string,
  taskId: string,
  expectedRevision: number,
  instruction: string,
  requestId: string,
  cwd = process.cwd(),
): void {
  changePilot(db, cwd, epicId, (p) => {
    const { spec, work } = taskFor(p, taskId);
    const from = "human/" + spec.id;
    const prior = p.state.messages.find((m) => m.from === from && m.requestId === requestId);
    if (prior && prior.text === instruction) return;
    if (work.revision !== expectedRevision) throw new PilotConflict(work.revision, expectedRevision);
    if (p.row.status === "done" || work.state === "accepted") {
      throw Error("Reopen the accepted work before pausing it.");
    }
    const message = addMessage(p, "board user", from, "lead", "instruction", instruction, requestId);
    message.at = nextEventTimestamp(db);
    work.pause = instruction;
    work.revision++;
    note(p, "board user", "paused", spec.id, instruction, { messageId: message.id });
  });
}
