import { createHash, randomUUID } from "node:crypto";

import type { Database } from "bun:sqlite";

import { writeTransaction } from "../storage/database";
import { appendEventWithGitContext, nextEventTimestamp, withTransactionEventContext } from "../sync/event-writes";
import { resolveGitContext } from "../sync/git-context";
import { DomainError } from "./types";
import { assertNonEmpty } from "./validation";

export type IdeaStatus = "open" | "archived" | "planned";

export interface IdeaRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: IdeaStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
  readonly commentCount: number;
  readonly epicId: string | null;
  readonly taskIds: readonly string[];
}

export interface IdeaComment {
  readonly id: string;
  readonly ideaId: string;
  readonly author: string;
  readonly text: string;
  readonly createdAt: number;
}

export interface IdeaThread extends IdeaRecord {
  readonly comments: readonly IdeaComment[];
}

export interface IdeaPlanLink {
  readonly ideaId: string;
  readonly revision: number;
  readonly taskIds: readonly string[];
}

type IdeaChange = "idea.created" | "idea.updated" | "idea.archived" | "idea.planned" | "idea.released";

export type IdeaEvent =
  | { operation: IdeaChange; fields: IdeaRecord }
  | { operation: "idea.commented"; fields: IdeaRecord & { comment: IdeaComment; requestId: string } };

type IdeaRow = Omit<IdeaRecord, "taskIds"> & { taskIds: string };

const SELECT_IDEAS = `SELECT id, title, description, status, created_at AS createdAt, updated_at AS updatedAt,
  revision, epic_id AS epicId, (SELECT count(*) FROM idea_comments WHERE idea_id = ideas.id) AS commentCount,
  (SELECT json_group_array(task_id) FROM (SELECT task_id FROM idea_tasks WHERE idea_id = ideas.id ORDER BY task_id)) AS taskIds
  FROM ideas`;
const SELECT_COMMENTS = `SELECT id, idea_id AS ideaId, author, text, created_at AS createdAt FROM idea_comments`;

function fromRow(row: IdeaRow): IdeaRecord {
  return { ...row, taskIds: JSON.parse(row.taskIds) as string[] };
}

export function listIdeas(db: Database, filter: { status?: IdeaStatus; epicId?: string; ids?: readonly string[] } = {}): IdeaRecord[] {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filter.ids !== undefined) {
    if (!filter.ids.length) return [];
    clauses.push("id IN (SELECT value FROM json_each(?))");
    values.push(JSON.stringify(filter.ids));
  }
  if (filter.status !== undefined) {
    clauses.push("status = ?");
    values.push(filter.status);
  }
  if (filter.epicId !== undefined) {
    clauses.push("epic_id = ?");
    values.push(filter.epicId);
  }
  const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
  return db.query<IdeaRow, string[]>(`${SELECT_IDEAS}${where} ORDER BY created_at DESC, id DESC`).all(...values).map(fromRow);
}

export function getIdea(db: Database, ideaId: string): IdeaRecord {
  const row = db.query<IdeaRow, [string]>(`${SELECT_IDEAS} WHERE id = ?`).get(ideaId);
  if (!row) throw new DomainError({ code: "not_found", message: "Idea not found.", details: { ideaId } });
  return fromRow(row);
}

export function readIdeaThread(db: Database, ideaId: string): IdeaThread {
  // The revision sent to the importer must describe exactly the comments the reader saw.
  return db.transaction(() => {
    const idea = getIdea(db, ideaId);
    const comments = db.query<IdeaComment, [string]>(
      `${SELECT_COMMENTS} WHERE idea_id = ? ORDER BY created_at, id`,
    ).all(ideaId);
    return { ...idea, comments };
  })();
}

function invalid(message: string): never {
  throw new DomainError({ code: "invalid_input", message });
}

function openIdea(db: Database, ideaId: string, expectedRevision?: number): IdeaRecord {
  const idea = getIdea(db, ideaId);
  if (idea.status !== "open") {
    throw new DomainError({
      code: "invalid_state",
      message: idea.status === "planned" ? `Idea already planned in epic ${idea.epicId}.` : "Idea is archived.",
      details: { ideaId, status: idea.status, epicId: idea.epicId, taskIds: idea.taskIds },
    });
  }
  if (expectedRevision !== undefined && expectedRevision !== idea.revision) {
    throw new DomainError({
      code: "precondition_failed",
      message: `The idea changed (now revision ${idea.revision}). Read the latest discussion with idea show ${ideaId} and confirm the revised change before retrying.`,
      details: { ideaId, currentVersion: idea.revision, providedVersion: expectedRevision },
    });
  }
  return idea;
}

function write<T>(db: Database, cwd: string, action: () => T): T {
  const git = resolveGitContext(cwd);
  return writeTransaction(db, () => withTransactionEventContext(db, git, action));
}

function record(db: Database, cwd: string, event: IdeaEvent): void {
  const eventId = appendEventWithGitContext(db, cwd, {
    entityKind: "idea", entityId: event.fields.id, operation: event.operation, fields: { ...event.fields },
  });
  db.query("INSERT INTO idea_applied_events(event_id) VALUES (?)").run(eventId);
}

function recordChange(db: Database, cwd: string, ideaId: string, operation: IdeaChange): IdeaRecord {
  const idea = getIdea(db, ideaId);
  record(db, cwd, { operation, fields: idea });
  return idea;
}

function changeTime(db: Database, idea: IdeaRecord): number {
  // Keep the thread chronological even if old events were pruned or the clock moved back.
  return Math.max(nextEventTimestamp(db), idea.updatedAt + 1);
}

export function createIdea(db: Database, cwd: string, input: {
  title: string; description?: string; requestId?: string;
}): IdeaRecord {
  if (typeof input.title !== "string" || "status" in input) invalid("Supply an idea title without a status.");
  const title = assertNonEmpty("title", input.title);
  const { description = "" } = input;
  if (typeof description !== "string") invalid("Description must be a string.");
  const requestId = input.requestId === undefined ? null : assertNonEmpty("requestId", input.requestId);
  // Match a retried capture against its original input even after someone edits the note.
  const fingerprint = requestId && createHash("sha256").update(JSON.stringify([title, description])).digest("hex");
  return write(db, cwd, () => {
    if (requestId) {
      const old = db.query<{ id: string; fingerprint: string }, [string]>(
        "SELECT id, request_fingerprint AS fingerprint FROM ideas WHERE request_id = ?",
      ).get(requestId);
      if (old) {
        if (old.fingerprint !== fingerprint) invalid("This request ID identifies a different idea.");
        return getIdea(db, old.id);
      }
    }
    const id = randomUUID();
    const now = nextEventTimestamp(db);
    db.query(`INSERT INTO ideas(id, title, description, created_at, updated_at, request_id, request_fingerprint)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, title, description, now, now, requestId, fingerprint);
    return recordChange(db, cwd, id, "idea.created");
  });
}

export function updateIdea(db: Database, cwd: string, ideaId: string, patch: {
  title?: string; description?: string;
}, expectedRevision?: number): IdeaRecord {
  if (Object.keys(patch).some(key => key !== "title" && key !== "description")) {
    invalid("Only an idea's title and description can be edited.");
  }
  return write(db, cwd, () => {
    const current = openIdea(db, ideaId, expectedRevision);
    const { title: value = current.title, description = current.description } = patch;
    if (typeof value !== "string" || typeof description !== "string") invalid("Title and description must be strings.");
    const title = assertNonEmpty("title", value);
    if (title === current.title && description === current.description) return current;
    db.query("UPDATE ideas SET title = ?, description = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
      .run(title, description, changeTime(db, current), ideaId);
    return recordChange(db, cwd, ideaId, "idea.updated");
  });
}

function archive(db: Database, cwd: string, idea: IdeaRecord): IdeaRecord {
  db.query("UPDATE ideas SET status = 'archived', updated_at = ?, revision = revision + 1 WHERE id = ?")
    .run(changeTime(db, idea), idea.id);
  return recordChange(db, cwd, idea.id, "idea.archived");
}

export function archiveIdea(db: Database, cwd: string, ideaId: string, expectedRevision?: number): IdeaRecord {
  return write(db, cwd, () => archive(db, cwd, openIdea(db, ideaId, expectedRevision)));
}

export interface ArchiveTask {
  id: string;
  title: string;
  status: string;
  revision: number;
}

export interface EpicArchiveAssessment {
  tasks: ArchiveTask[];
  finishedIdeas: IdeaRecord[];
  unfinishedIdeas: (IdeaRecord & { unfinishedTaskIds: string[] })[];
  unlinkedTasks: ArchiveTask[];
}

export function assessIdeaCoverage(ideas: readonly IdeaRecord[], tasks: ArchiveTask[]): EpicArchiveAssessment {
  const linked = new Set(ideas.flatMap(idea => idea.taskIds));
  const finished = new Set(tasks.filter(task => task.status === "done" || task.status === "accepted").map(task => task.id));
  const finishedIdeas: IdeaRecord[] = [];
  const unfinishedIdeas: EpicArchiveAssessment["unfinishedIdeas"] = [];
  for (const idea of ideas) {
    if (idea.status !== "planned") continue;
    const unfinishedTaskIds = idea.taskIds.filter(id => !finished.has(id));
    if (idea.taskIds.length && !unfinishedTaskIds.length) finishedIdeas.push(idea);
    else unfinishedIdeas.push({ ...idea, unfinishedTaskIds });
  }
  return { tasks, finishedIdeas, unfinishedIdeas, unlinkedTasks: tasks.filter(task => !linked.has(task.id) && !finished.has(task.id)) };
}

/** Assess again inside the epic write transaction, never use a client's preview. */
export function applyIdeaArchive(db: Database, cwd: string, assessment: EpicArchiveAssessment,
  releaseIdeaIds: readonly string[] = []): IdeaRecord[] {
  if (!db.inTransaction) {
    throw new DomainError({ code: "invalid_state", message: "Archive ideas inside the epic transaction." });
  }
  const selected = new Set(releaseIdeaIds);
  const releases = assessment.unfinishedIdeas.filter(idea => selected.has(idea.id));
  if (releases.length !== releaseIdeaIds.length) invalid("Select only distinct unfinished ideas from this epic.");

  const changed = assessment.finishedIdeas.map(idea => archive(db, cwd, idea));
  // Remove current coverage only. Original pilot sources stay in the reviewed plan.
  for (const idea of releases) {
    db.query("DELETE FROM idea_tasks WHERE idea_id = ?").run(idea.id);
    db.query("UPDATE ideas SET status='open', epic_id=NULL, updated_at=?, revision=revision+1 WHERE id=?")
      .run(changeTime(db, idea), idea.id);
    changed.push(recordChange(db, cwd, idea.id, "idea.released"));
  }
  return changed;
}

/** The caller supplies the authenticated author separately from the request body. */
export function postIdeaComment(db: Database, cwd: string, input: {
  ideaId: string; text: string; requestId: string;
}, author: string): IdeaComment {
  const { ideaId, text, requestId } = input;
  if (![text, author, requestId].every(value => typeof value === "string" && value.trim())) {
    invalid("Supply a comment, author and stable request ID.");
  }
  return write(db, cwd, () => {
    const old = db.query<IdeaComment, [string, string, string]>(
      `${SELECT_COMMENTS} WHERE idea_id = ? AND author = ? AND request_id = ?`,
    ).get(ideaId, author, requestId);
    if (old) {
      if (old.text !== text) invalid("This request ID identifies a different comment.");
      return old;
    }
    const createdAt = changeTime(db, openIdea(db, ideaId));
    const comment = { id: randomUUID(), ideaId, text, author, createdAt };
    db.query("INSERT INTO idea_comments(id, idea_id, author, text, created_at, request_id) VALUES (?, ?, ?, ?, ?, ?)")
      .run(comment.id, ideaId, author, text, createdAt, requestId);
    db.query("UPDATE ideas SET updated_at = ?, revision = revision + 1 WHERE id = ?").run(createdAt, ideaId);
    record(db, cwd, { operation: "idea.commented", fields: { ...getIdea(db, ideaId), comment, requestId } });
    return comment;
  });
}

/** Call inside the importer's graph transaction, after resolving task keys to real IDs. */
export function linkIdeasToEpic(db: Database, cwd: string, epicId: string, links: readonly IdeaPlanLink[]): IdeaRecord[] {
  if (!db.inTransaction) {
    throw new DomainError({ code: "invalid_state", message: "Link ideas inside the epic import transaction." });
  }
  if (!links.length || new Set(links.map(link => link.ideaId)).size !== links.length) {
    invalid("Supply each selected idea exactly once.");
  }
  // A nested savepoint also protects callers that catch a late link failure inside the import.
  return writeTransaction(db, () => {
    if (!db.query("SELECT 1 FROM epics WHERE id = ?").get(epicId)) {
      throw new DomainError({ code: "not_found", message: "Epic not found.", details: { epicId } });
    }
    return links.map(({ ideaId, revision, taskIds }) => {
      if (!Number.isSafeInteger(revision) || revision < 1) invalid("Supply the discussion revision for each idea.");
      if (!taskIds.length || new Set(taskIds).size !== taskIds.length) invalid("Supply distinct covering tasks for each idea.");
      const current = openIdea(db, ideaId, revision);
      db.query("UPDATE ideas SET status = 'planned', epic_id = ?, updated_at = ?, revision = revision + 1 WHERE id = ?")
        .run(epicId, changeTime(db, current), ideaId);
      for (const taskId of taskIds) {
        const inserted = db.query(`INSERT INTO idea_tasks(idea_id, epic_id, task_id)
          SELECT ?, epic_id, id FROM tasks WHERE epic_id = ? AND id = ?`).run(ideaId, epicId, taskId);
        if (!inserted.changes) {
          throw new DomainError({ code: "invalid_input", message: "Covering task not found in this epic.", details: { ideaId, epicId, taskId } });
        }
      }
      return recordChange(db, cwd, ideaId, "idea.planned");
    });
  });
}
