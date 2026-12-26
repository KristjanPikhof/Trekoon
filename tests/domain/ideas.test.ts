import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import {
  archiveIdea, createIdea, getIdea, linkIdeasToEpic, listIdeas, postIdeaComment, readIdeaThread, updateIdea,
  type IdeaEvent, type IdeaPlanLink,
} from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { pruneEvents } from "../../src/storage/events-retention";
import { withTransactionEventContext } from "../../src/sync/event-writes";
import { resolveGitContext } from "../../src/sync/git-context";
import { ideaComment, openIdea } from "../fixtures/ideas";

const cleanup: Array<() => void> = [];
afterEach(() => { for (const close of cleanup.splice(0).reverse()) close(); });

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-ideas-"));
  const storage = openTrekoonDatabase(cwd);
  cleanup.push(() => { storage.close(); rmSync(cwd, { recursive: true, force: true }); });
  const { db } = storage;
  const mutations = new MutationService(db, cwd);
  const git = resolveGitContext(cwd);
  function transaction<T>(action: () => T): T {
    return writeTransaction(db, () => withTransactionEventContext(db, git, action));
  }
  function graph() {
    const epic = mutations.createEpic({ title: "Filters", description: "Remember and reset filters." });
    const task = mutations.createTask({ epicId: epic.id, title: "Save", description: "Per repository." });
    const other = mutations.createTask({ epicId: epic.id, title: "Reset", description: "Clear filters." });
    return { epicId: epic.id, first: task.id, second: other.id };
  }
  return { cwd, db, mutations, graph, transaction };
}

function events(db: Database, ideaId: string): IdeaEvent[] {
  const rows = db.query<{ operation: IdeaEvent["operation"]; payload: string }, [string]>(
    `SELECT operation, payload FROM events WHERE entity_kind = 'idea' AND entity_id = ? ORDER BY created_at, id`,
  ).all(ideaId);
  return rows.map(({ operation, payload }) => ({ operation, ...JSON.parse(payload) }));
}

test("capture, edits and archive change the revision only on real changes; capture retries survive edits", () => {
  const { cwd, db } = fixture();
  const capture = { title: `  ${openIdea.title}  `, requestId: "capture" };
  const manual = { title: "Test", status: "planned" };
  expect(() => createIdea(db, cwd, { title: "\n  \t" })).toThrow("title");
  expect(() => createIdea(db, cwd, manual)).toThrow("status");
  expect(listIdeas(db)).toEqual([]);
  const idea = createIdea(db, cwd, capture);
  expect(idea).toEqual({ ...openIdea, id: idea.id, createdAt: idea.createdAt, updatedAt: idea.createdAt });
  const newer = createIdea(db, cwd, { title: "An unrelated idea" });
  expect(() => updateIdea(db, cwd, idea.id, { title: "   " })).toThrow("title");
  expect(() => updateIdea(db, cwd, idea.id, manual)).toThrow("edited");
  expect(updateIdea(db, cwd, idea.id, { title: capture.title }, 1)).toEqual(idea);
  const patch = { title: "Saved filters", description: "Per repository.\n\nInclude Reset." };
  const edited = updateIdea(db, cwd, idea.id, patch, 1);
  expect(edited).toMatchObject({ ...patch, revision: 2, createdAt: idea.createdAt });
  expect(edited.updatedAt).toBeGreaterThan(idea.updatedAt);
  expect(createIdea(db, cwd, capture)).toEqual(edited);
  expect(() => createIdea(db, cwd, { ...capture, title: "Other" })).toThrow("different idea");
  expect(listIdeas(db, { status: "open" })).toEqual([newer, edited]);
  expect(() => archiveIdea(db, cwd, idea.id, 1)).toThrow("changed");
  const archived = archiveIdea(db, cwd, idea.id, 2);
  expect(archived).toMatchObject({ ...patch, revision: 3, status: "archived" });
  expect(() => updateIdea(db, cwd, idea.id, { description: "" })).toThrow("archived");
  expect(listIdeas(db, { status: "open" })).toEqual([newer]);
  expect(listIdeas(db, { status: "archived" })).toEqual([archived]);
  expect(events(db, idea.id)).toEqual([
    { operation: "idea.created", fields: idea }, { operation: "idea.updated", fields: edited },
    { operation: "idea.archived", fields: archived },
  ]);
});

test("rapid saves use their reserved event times and comments stay ordered after pruning", () => {
  const { cwd, db, transaction } = fixture();
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const first = transaction(() => {
      now++; // The clock ticks between reserving the event timestamp and inserting the idea.
      return createIdea(db, cwd, { title: "First" });
    });
    const second = createIdea(db, cwd, { title: "Second" });
    expect(second.createdAt).toBeGreaterThan(first.createdAt);
    expect(listIdeas(db)).toEqual([second, first]);
    const post = (text: string) => postIdeaComment(db, cwd, { ideaId: first.id, text, requestId: text }, "Sam");
    const before = post("Before");
    expect(db.query("SELECT created_at FROM events ORDER BY created_at").values().flat())
      .toEqual([first.createdAt, second.createdAt, before.createdAt]);

    db.exec("DELETE FROM events");
    now = 1;
    const after = post("After");
    expect(after.createdAt).toBeGreaterThan(before.createdAt);
    expect(readIdeaThread(db, first.id).comments).toEqual([before, after]);
  } finally { Date.now = originalNow; }
});

test("comment retries use the idea, author and request ID; stale writes and failed events leave no changes", () => {
  const { cwd, db } = fixture();
  const idea = createIdea(db, cwd, { title: openIdea.title });
  const input = { ideaId: idea.id, text: ideaComment.text, requestId: "comment-1" };
  const author = ideaComment.author;
  expect(() => postIdeaComment(db, cwd, { ...input, text: "\t" }, author)).toThrow("comment");
  expect(() => postIdeaComment(db, cwd, input, "  ")).toThrow("author");
  expect(() => postIdeaComment(db, cwd, { ...input, requestId: "" }, author)).toThrow("request ID");
  const first = postIdeaComment(db, cwd, input, author);
  const discussed = getIdea(db, idea.id);
  expect(discussed).toEqual({ ...idea, revision: 2, updatedAt: first.createdAt, commentCount: 1 });
  expect(first).toMatchObject({ ideaId: idea.id, author, text: input.text });
  expect(first.createdAt).toBeGreaterThan(idea.createdAt);
  expect(events(db, idea.id)).toEqual([
    { operation: "idea.created", fields: idea },
    { operation: "idea.commented", fields: { ...discussed, comment: first, requestId: input.requestId } },
  ]);
  expect(() => updateIdea(db, cwd, idea.id, { title: "Stale" }, 1)).toThrow("changed");
  expect(() => postIdeaComment(db, cwd, { ...input, text: "Other" }, author)).toThrow("different comment");
  const second = postIdeaComment(db, cwd, { ...input, text: "Confirmed" }, "Sam");
  expect(second.createdAt).toBeGreaterThan(first.createdAt);
  expect(second.author).toBe("Sam");
  const edited = updateIdea(db, cwd, idea.id, { description: "Approved." }, 3);
  expect(edited).toMatchObject({ revision: 4, commentCount: 2 });
  db.exec(`CREATE TRIGGER reject_event BEFORE INSERT ON idea_applied_events
    BEGIN SELECT RAISE(ABORT, 'event failure'); END`);
  expect(() => postIdeaComment(db, cwd, { ...input, requestId: "failed" }, author)).toThrow("event failure");
  expect(events(db, idea.id)).toHaveLength(4);
  expect(pruneEvents(db, { now: Date.now() + 3 * 86400000, retentionDays: 1 }).deletedCount).toBe(4);
  expect(db.query("SELECT * FROM idea_applied_events").all()).toEqual([]);
  expect(postIdeaComment(db, cwd, input, author)).toEqual(first);
  expect(readIdeaThread(db, idea.id)).toEqual({ ...edited, comments: [first, second] });
  // Equal timestamps from restored data still give a stable ID tie-break.
  db.exec("UPDATE idea_comments SET created_at = 100");
  expect(readIdeaThread(db, idea.id).comments.map(c => c.id)).toEqual([first.id, second.id].sort());
});

test("a peer committing a comment between the summary and comments cannot tear a thread read", () => {
  const { cwd, db } = fixture();
  const idea = createIdea(db, cwd, { title: "Concurrent reading" });
  const peer = openTrekoonDatabase(cwd);
  cleanup.push(peer.close);
  const query = db.query.bind(db);
  db.query = ((sql: string) => {
    if (sql.includes("FROM idea_comments") && !sql.includes("FROM ideas")) {
      db.query = query;
      postIdeaComment(peer.db, cwd, { ideaId: idea.id, text: "New", requestId: "peer" }, "Sam");
    }
    return query(sql);
  }) as typeof db.query;
  expect(readIdeaThread(db, idea.id)).toEqual({ ...idea, comments: [] });
  expect(readIdeaThread(db, idea.id)).toMatchObject({ revision: 2, commentCount: 1, comments: [{ text: "New" }] });
});

test("a single transaction can group and split coverage, protecting both ends against deletion and reparenting", () => {
  const { cwd, db, mutations, graph, transaction } = fixture();
  const a = createIdea(db, cwd, { title: openIdea.title });
  const b = createIdea(db, cwd, { title: "Save each repository separately" });
  const input = { ideaId: a.id, text: ideaComment.text, requestId: "c" };
  const comment = postIdeaComment(db, cwd, input, "Sam");
  const { epicId, first, second, planned } = transaction(() => {
    const targets = graph();
    const planned = linkIdeasToEpic(db, cwd, targets.epicId, [
      { ideaId: a.id, revision: 2, taskIds: [targets.first, targets.second] },
      { ideaId: b.id, revision: 1, taskIds: [targets.first] },
    ]);
    return { ...targets, planned };
  });
  expect(planned[0]).toMatchObject({ id: a.id, status: "planned", revision: 3, epicId, taskIds: [first, second].sort() });
  expect(planned[1]).toMatchObject({ id: b.id, status: "planned", revision: 2, epicId, taskIds: [first] });
  expect(listIdeas(db, { epicId })).toEqual([...planned].reverse());
  expect(listIdeas(db, { status: "planned" })).toEqual([...planned].reverse());
  expect(events(db, a.id).at(-1)).toEqual({ operation: "idea.planned", fields: planned[0]! });
  expect(postIdeaComment(db, cwd, input, "Sam")).toEqual(comment);
  expect(() => archiveIdea(db, cwd, a.id)).toThrow(epicId);
  expect(() => updateIdea(db, cwd, a.id, { title: "Replacement" })).toThrow(epicId);
  expect(() => postIdeaComment(db, cwd, { ...input, requestId: "new" }, "Sam")).toThrow(epicId);
  const other = graph();
  expect(() => mutations.deleteTask(first)).toThrow("linked to a planned idea");
  expect(() => db.query("DELETE FROM tasks WHERE id = ?").run(first)).toThrow("FOREIGN KEY");
  expect(() => db.query("DELETE FROM epics WHERE id = ?").run(epicId)).toThrow("FOREIGN KEY");
  expect(() => db.query("UPDATE tasks SET epic_id = ? WHERE id = ?").run(other.epicId, second)).toThrow("FOREIGN KEY");
  expect(() => db.query("UPDATE ideas SET epic_id = ? WHERE id = ?").run(other.epicId, a.id)).toThrow("FOREIGN KEY");
  expect(readIdeaThread(db, a.id)).toEqual({ ...planned[0]!, comments: [comment] });
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
});

test("duplicate, missing, stale, archived and cross-epic targets roll back even when caught inside an import", () => {
  const { cwd, db, graph, transaction } = fixture();
  const a = createIdea(db, cwd, { title: "First" });
  const b = createIdea(db, cwd, { title: "Second" });
  const changed = updateIdea(db, cwd, b.id, { title: "New title" });
  const archived = archiveIdea(db, cwd, createIdea(db, cwd, { title: "Old" }).id);
  const { epicId, first } = graph();
  const other = graph();
  const link = { ideaId: a.id, revision: a.revision, taskIds: [first] };
  const valid = { ideaId: b.id, revision: changed.revision, taskIds: [first] };
  expect(() => linkIdeasToEpic(db, cwd, epicId, [link])).toThrow("transaction");
  transaction(() => {
    expect(() => linkIdeasToEpic(db, cwd, "missing", [link])).toThrow("Epic not found");
    expect(() => linkIdeasToEpic(db, cwd, epicId, [])).toThrow("exactly once");
    const invalid: IdeaPlanLink[] = [
      link, { ...valid, ideaId: "missing" }, { ...valid, revision: b.revision },
      { ...valid, ideaId: archived.id, revision: archived.revision }, { ...valid, taskIds: [] },
      { ...valid, taskIds: [first, first] }, { ...valid, taskIds: [first, "missing"] }, { ...valid, taskIds: [other.first] },
    ];
    for (const bad of invalid) {
      expect(() => linkIdeasToEpic(db, cwd, epicId, [link, bad])).toThrow();
      expect(getIdea(db, a.id)).toEqual(a);
      expect(getIdea(db, b.id)).toEqual(changed);
      expect(db.query("SELECT * FROM idea_tasks").all()).toEqual([]);
      expect(events(db, a.id)).toHaveLength(1);
    }
  });
});

test("a late failure and an overlapping second claim leave no partial graph, links or events", () => {
  const { cwd, db, graph, transaction } = fixture();
  const a = createIdea(db, cwd, { title: "A" });
  const b = createIdea(db, cwd, { title: "B" });
  function attempt(ids: string[], fail = false): string {
    return transaction(() => {
      const { epicId, first } = graph();
      linkIdeasToEpic(db, cwd, epicId, ids.map(ideaId => ({ ideaId, taskIds: [first], revision: 1 })));
      if (fail) throw new Error("late failure");
      return epicId;
    });
  }
  const counts = () => db.query(`SELECT (SELECT count(*) FROM epics) AS epics,
    (SELECT count(*) FROM tasks) AS tasks, (SELECT count(*) FROM idea_tasks) AS links,
    (SELECT count(*) FROM events) AS events, (SELECT count(*) FROM idea_applied_events) AS applied`).get();
  expect(() => attempt([a.id, b.id], true)).toThrow("late failure");
  expect(counts()).toEqual({ epics: 0, tasks: 0, links: 0, events: 2, applied: 2 });
  expect(listIdeas(db)).toEqual([b, a]);
  const winner = attempt([a.id]);
  expect(() => attempt([b.id, a.id])).toThrow(winner);
  expect(counts()).toEqual({ epics: 1, tasks: 2, links: 1, events: 6, applied: 3 });
  expect(getIdea(db, a.id).epicId).toBe(winner);
  expect(getIdea(db, b.id)).toEqual(b);
});
