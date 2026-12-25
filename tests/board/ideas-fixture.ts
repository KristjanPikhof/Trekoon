import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Database } from "bun:sqlite";

import { createIdea, getIdea, linkIdeasToEpic, postIdeaComment, type IdeaRecord } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { withTransactionEventContext } from "../../src/sync/event-writes";
import { resolveGitContext } from "../../src/sync/git-context";
import { ideaComment, openIdea } from "../fixtures/ideas";

// Start with no epics. Call plan() for a linked discussion and two open ideas.
export function openIdeasFixture() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-board-ideas-"));
  const storage = openTrekoonDatabase(cwd);
  const { db } = storage;
  const filters = createIdea(db, cwd, { title: openIdea.title, description: "I lose my filters every time I reopen the board." });
  const comment = postIdeaComment(db, cwd, { ideaId: filters.id, text: ideaComment.text, requestId: "reset" }, ideaComment.author);
  const keyboard = createIdea(db, cwd, { title: "Jump to search from the keyboard" });
  const preview = createIdea(db, cwd, { title: "Preview the next task", description: "Keep the current task visible." });

  function plan(writer: Database = db): IdeaRecord {
    const tracker = new MutationService(writer, cwd);
    const git = resolveGitContext(cwd);
    return writeTransaction(writer, () => withTransactionEventContext(writer, git, () => {
      const epic = tracker.createEpic({ title: "Saved filters", description: "Remember and reset board filters." });
      const save = tracker.createTask({ epicId: epic.id, title: "Remember filters", description: "Store filters per repository." });
      const reset = tracker.createTask({ epicId: epic.id, title: "Clear filters", description: "Add a Reset action." });
      return linkIdeasToEpic(writer, cwd, epic.id, [{
        ideaId: filters.id, revision: getIdea(writer, filters.id).revision, taskIds: [save.id, reset.id],
      }])[0]!;
    }));
  }

  return {
    cwd, db, databaseFile: storage.paths.databaseFile, filters: getIdea(db, filters.id), comment, keyboard, preview, plan,
    close() {
      storage.close();
      rmSync(cwd, { force: true, recursive: true });
    },
  };
}
