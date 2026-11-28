import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { readConversationActivity } from "../../src/board/conversation-activity";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase } from "../../src/storage/database";

test("conversation activity reports recorded status changes once and excludes description edits", () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-activity-"));
  const storage = openTrekoonDatabase(cwd);
  try {
    const tracker = new MutationService(storage.db, cwd);
    const epic = tracker.createEpic({ title: "Reading", description: "Save position" });
    const task = tracker.createTask({ epicId: epic.id, title: "Restore", description: "Use paragraph ID" });
    tracker.updateTask(task.id, { status: "in_progress" });
    tracker.updateTask(task.id, { description: "Use nearest paragraph" });
    tracker.updateTask(task.id, { status: "done" });
    expect(readConversationActivity(storage.db, epic.id)).toEqual([
      expect.objectContaining({ taskId: task.id, status: "in_progress" }),
      expect.objectContaining({ taskId: task.id, status: "done" }),
    ]);
    expect(readConversationActivity(storage.db, "another-epic")).toEqual([]);
  } finally {
    storage.close();
    rmSync(cwd, { force: true, recursive: true });
  }
});
