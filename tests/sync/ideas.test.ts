import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { createIdea, listIdeas, postIdeaComment, readIdeaThread, updateIdea } from "../../src/domain/ideas";
import { openTrekoonDatabase } from "../../src/storage/database";
import { syncPull } from "../../src/sync/service";
import { ideaEvents, openIdea } from "../fixtures/ideas";

test("sync skips shared idea events by ID and quarantines unrecognized authors and claims on every replay", () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-sync-ideas-"));
  const storage = openTrekoonDatabase(cwd);
  const { db } = storage;
  try {
    const idea = createIdea(db, cwd, { title: openIdea.title });
    const comment = postIdeaComment(db, cwd, { ideaId: idea.id, text: "Confirmed", requestId: "key" }, "Sam");
    db.exec("UPDATE events SET git_branch = 'source'");
    const edited = updateIdea(db, cwd, idea.id, { title: "Updated here" });
    const thread = { ...edited, comments: [comment] };
    expect(syncPull(cwd, "source")).toMatchObject({
      scannedEvents: 2, appliedEvents: 0, createdConflicts: 0, diagnostics: { quarantinedEvents: 0 },
    });
    expect(syncPull(cwd, "source").scannedEvents).toBe(0);
    expect(readIdeaThread(db, idea.id)).toEqual(thread);

    for (const event of ideaEvents) {
      const fields = event.operation === "idea.commented"
        ? { ...event.fields, id: idea.id, comment: { ...event.fields.comment, ideaId: idea.id } }
        : event.fields;
      db.query(`INSERT INTO events(id, entity_kind, entity_id, operation, payload, git_branch, created_at, updated_at)
        VALUES (?, 'idea', ?, ?, ?, 'untrusted', 1, 1)`)
        .run(event.operation, fields.id, event.operation, JSON.stringify({ fields }));
    }
    // Reset cursors to exercise replay, including the original IDs after a later edit.
    for (const createdConflicts of [3, 0]) {
      db.exec("DELETE FROM sync_cursors");
      expect(syncPull(cwd, "source")).toMatchObject({ scannedEvents: 2, createdConflicts: 0 });
      expect(syncPull(cwd, "untrusted")).toMatchObject({
        scannedEvents: 3, appliedEvents: 0, createdConflicts, diagnostics: { applyRejectedEvents: 3, quarantinedEvents: 3 },
      });
      expect(syncPull(cwd, "untrusted").scannedEvents).toBe(0);
      expect(db.query("SELECT count(*) AS n FROM sync_conflicts WHERE resolution = 'invalid' AND field_name = '__apply__'").get())
        .toEqual({ n: 3 });
      expect(listIdeas(db)).toEqual([edited]);
      expect(readIdeaThread(db, idea.id)).toEqual(thread);
    }
  } finally {
    storage.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
