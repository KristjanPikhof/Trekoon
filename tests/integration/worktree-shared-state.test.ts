import { copyFileSync, mkdirSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { buildBoardSnapshot } from "../../src/board/snapshot";
import { runEpic } from "../../src/commands/epic";
import { runInit } from "../../src/commands/init";
import { runSync } from "../../src/commands/sync";
import { runWipe } from "../../src/commands/wipe";
import { createIdea, listIdeas, postIdeaComment, readIdeaThread } from "../../src/domain/ideas";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { createMigrationBackup } from "../../src/storage/backup";
import { pruneEvents } from "../../src/storage/events-retention";
import { openTrekoonDatabase } from "../../src/storage/database";
import { resolveStoragePaths } from "../../src/storage/path";
import { withLegacyMutations } from "../fixtures/legacy";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace: string = mkdtempSync(join(tmpdir(), "trekoon-worktree-shared-"));
  tempDirs.push(workspace);
  return workspace;
}

function runGit(cwd: string, args: readonly string[]): string {
  const command = Bun.spawnSync({
    cmd: ["git", ...args],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  const stdout: string = new TextDecoder().decode(command.stdout).trim();
  const stderr: string = new TextDecoder().decode(command.stderr).trim();

  if (command.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }

  return stdout;
}

function seedRepository(workspace: string): void {
  runGit(workspace, ["init", "-b", "main"]);
  runGit(workspace, ["config", "user.email", "tests@trekoon.local"]);
  runGit(workspace, ["config", "user.name", "Trekoon Tests"]);
  writeFileSync(join(workspace, "README.md"), "# worktree shared state\n");
  writeFileSync(join(workspace, ".gitignore"), ".trekoon/\n");
  runGit(workspace, ["add", "README.md", ".gitignore"]);
  runGit(workspace, ["commit", "-m", "seed repo"]);
}

function createBranchWorktree(workspace: string, branch: string): string {
  const worktreePath: string = createWorkspace();
  runGit(workspace, ["worktree", "add", "-b", branch, worktreePath, "main"]);
  return worktreePath;
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const workspace: string | undefined = tempDirs.pop();
    if (workspace) {
      rmSync(workspace, { recursive: true, force: true });
    }
  }
});

describe("integration worktree shared state", (): void => {
  test("a title and its comments follow the repository across worktrees without adding work", () => {
    const cwd = createWorkspace();
    const other = createWorkspace();
    seedRepository(cwd);
    seedRepository(other);
    const peer = createBranchWorktree(cwd, "discuss");
    const main = openTrekoonDatabase(cwd);
    const before = buildBoardSnapshot(new TrackerDomain(main.db)).counts;
    expect(before).toMatchObject({ epics: { total: 0 }, tasks: { total: 0 }, subtasks: { total: 0 }, dependencies: 0 });
    const idea = createIdea(main.db, cwd, { title: "Remember board filters" });
    main.close();

    const sibling = openTrekoonDatabase(peer);
    expect(listIdeas(sibling.db)).toEqual([idea]);
    const comment = postIdeaComment(sibling.db, peer, {
      ideaId: idea.id, text: "Per repository", requestId: "reply",
    }, "board user");
    sibling.close();

    const reopened = openTrekoonDatabase(cwd);
    const separate = openTrekoonDatabase(other);
    try {
      expect(readIdeaThread(reopened.db, idea.id)).toEqual({
        ...idea, revision: 2, updatedAt: comment.createdAt, commentCount: 1, comments: [comment],
      });
      expect(buildBoardSnapshot(new TrackerDomain(reopened.db)).counts).toEqual(before);
      expect(reopened.db.query("SELECT git_branch FROM events ORDER BY created_at").all())
        .toEqual([{ git_branch: "main" }, { git_branch: "discuss" }]);
      expect(listIdeas(separate.db)).toEqual([]);
      expect(() => readIdeaThread(separate.db, idea.id)).toThrow("Idea not found");
    } finally {
      reopened.close();
      separate.close();
    }
  });

  test("reuses one shared database across popup-fresh and sidepanel worktrees", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    seedRepository(workspace);

    const initMain = await runInit({
      args: [],
      cwd: workspace,
      mode: "toon",
    });
    expect(initMain.ok).toBe(true);

    const epicId = withLegacyMutations(workspace, m => m.createEpic({ title: "Shared epic", description: "main seed" })).id;

    const sidepanelWorktree: string = createBranchWorktree(workspace, "feature/sidepanel");
    const mainPaths = resolveStoragePaths(workspace);
    const sidepanelPaths = resolveStoragePaths(sidepanelWorktree);
    const canonicalWorkspace = mainPaths.worktreeRoot;
    const canonicalSidepanelWorktree = sidepanelPaths.worktreeRoot;

    expect(existsSync(join(sidepanelWorktree, ".trekoon"))).toBe(false);
    expect(sidepanelPaths.databaseFile).toBe(mainPaths.databaseFile);
    expect(sidepanelPaths.sharedStorageRoot).toBe(mainPaths.sharedStorageRoot);

    const initSidepanel = await runInit({
      args: [],
      cwd: sidepanelWorktree,
      mode: "toon",
    });
    expect(initSidepanel.ok).toBe(true);
    expect((initSidepanel.data as { databaseFile: string }).databaseFile).toBe(mainPaths.databaseFile);

    const resolvedSidepanelTaskId = withLegacyMutations(sidepanelWorktree, m =>
      m.createTask({ epicId, title: "Sidepanel task", description: "branch state" }).id);

    const popupWorktree: string = createBranchWorktree(workspace, "feature/popup-fresh");
    const popupPaths = resolveStoragePaths(popupWorktree);
    const canonicalPopupWorktree = popupPaths.worktreeRoot;

    expect(existsSync(join(popupWorktree, ".trekoon"))).toBe(false);
    expect(popupPaths.databaseFile).toBe(mainPaths.databaseFile);
    expect(popupPaths.sharedStorageRoot).toBe(mainPaths.sharedStorageRoot);

    const initPopup = await runInit({
      args: [],
      cwd: popupWorktree,
      mode: "toon",
    });
    expect(initPopup.ok).toBe(true);
    expect((initPopup.data as { databaseFile: string; sharedStorageRoot: string }).databaseFile).toBe(mainPaths.databaseFile);
    expect((initPopup.data as { databaseFile: string; sharedStorageRoot: string }).sharedStorageRoot).toBe(mainPaths.sharedStorageRoot);

    const wipeWithoutYes = await runWipe({
      args: [],
      cwd: popupWorktree,
      mode: "toon",
    });
    expect(wipeWithoutYes.ok).toBe(false);
    expect(wipeWithoutYes.error?.code).toBe("confirmation_required");
    expect(wipeWithoutYes.data).toEqual({
      confirmed: false,
      storageDir: mainPaths.storageDir,
      worktreeRoot: canonicalPopupWorktree,
      sharedStorageRoot: mainPaths.sharedStorageRoot,
      repoScoped: true,
    });
    expect(existsSync(mainPaths.storageDir)).toBe(true);

    const statusMain = await runSync({
      args: ["status", "--from", "main"],
      cwd: workspace,
      mode: "toon",
    });
    const statusSidepanel = await runSync({
      args: ["status", "--from", "main"],
      cwd: sidepanelWorktree,
      mode: "toon",
    });
    const statusPopupBefore = await runSync({
      args: ["status", "--from", "main"],
      cwd: popupWorktree,
      mode: "toon",
    });

    expect(statusMain.ok).toBe(true);
    expect(statusSidepanel.ok).toBe(true);
    expect(statusPopupBefore.ok).toBe(true);
    expect((statusPopupBefore.data as { behind: number }).behind).toBeGreaterThanOrEqual(1);
    expect((statusPopupBefore.data as { git: { worktreePath: string; branchName: string } }).git).toMatchObject({
      worktreePath: canonicalPopupWorktree,
      branchName: "feature/popup-fresh",
    });

    const pullPopup = await runSync({
      args: ["pull", "--from", "main"],
      cwd: popupWorktree,
      mode: "toon",
    });
    expect(pullPopup.ok).toBe(true);
    expect((pullPopup.data as { createdConflicts: number }).createdConflicts).toBe(0);

    const statusPopupAfter = await runSync({
      args: ["status", "--from", "main"],
      cwd: popupWorktree,
      mode: "toon",
    });
    expect(statusPopupAfter.ok).toBe(true);
    expect((statusPopupAfter.data as { behind: number }).behind).toBe(0);

    const storage = openTrekoonDatabase(popupWorktree);
    try {
      const epic = storage.db.query("SELECT id, title FROM epics WHERE id = ? LIMIT 1;").get(epicId) as {
        id: string;
        title: string;
      } | null;
      const task = storage.db.query("SELECT id, title FROM tasks WHERE id = ? LIMIT 1;").get(resolvedSidepanelTaskId) as {
        id: string;
        title: string;
      } | null;
      const gitContexts = storage.db
        .query("SELECT worktree_path, branch_name FROM git_context ORDER BY worktree_path ASC;")
        .all() as Array<{ worktree_path: string; branch_name: string }>;
      const cursors = storage.db
        .query("SELECT owner_worktree_path, source_branch FROM sync_cursors ORDER BY owner_worktree_path ASC;")
        .all() as Array<{ owner_worktree_path: string; source_branch: string }>;

      expect(epic).toEqual({ id: epicId, title: "Shared epic" });
      expect(task).toEqual({ id: resolvedSidepanelTaskId, title: "Sidepanel task" });
      expect(gitContexts).toHaveLength(3);
      expect(gitContexts).toEqual(
        expect.arrayContaining([
          { worktree_path: canonicalPopupWorktree, branch_name: "feature/popup-fresh" },
          { worktree_path: canonicalSidepanelWorktree, branch_name: "feature/sidepanel" },
          { worktree_path: canonicalWorkspace, branch_name: "main" },
        ]),
      );
      expect(cursors).toHaveLength(1);
      expect(cursors).toEqual([{ owner_worktree_path: canonicalPopupWorktree, source_branch: "main" }]);
    } finally {
      storage.close();
    }
  });
});

test("a linked worktree and a restored backup recover the same pilot plan after event pruning", async () => {
  const cwd = createWorkspace();
  seedRepository(cwd);
  const fixture = join(import.meta.dir, "../fixtures/pilot/session-renewal.json");
  const created = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", fixture] });
  expect(created.ok).toBe(true);
  const { epic, pilot, readiness } = created.data as {
    epic: { id: string };
    pilot: unknown;
    readiness: unknown;
  };
  const db = openTrekoonDatabase(cwd);
  try {
    const day = 24 * 60 * 60 * 1000;
    const result = pruneEvents(db.db, { retentionDays: 1, now: Date.now() + 2 * day });
    expect(result.deletedCount).toBeGreaterThan(0);
  } finally {
    db.close();
  }

  const freshWorktree = createBranchWorktree(cwd, "recover-plan");
  const restored = createWorkspace();
  mkdirSync(join(restored, ".trekoon"));
  copyFileSync(createMigrationBackup({ cwd }).backupPath, join(restored, ".trekoon/trekoon.db"));
  for (const location of [freshWorktree, restored]) {
    const reopened = await runEpic({ cwd: location, mode: "toon", args: ["show", epic.id] });
    expect(reopened.ok).toBe(true);
    expect(reopened.data).toMatchObject({ pilot, readiness });
  }
});
