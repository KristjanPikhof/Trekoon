import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { withLegacyMutations } from "../fixtures/legacy";
import { runEpic } from "../../src/commands/epic";
import { resolveGitContext } from "../../src/sync/git-context";
import { runSession } from "../../src/commands/session";
import { openTrekoonDatabase } from "../../src/storage/database";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-session-"));
  tempDirs.push(workspace);
  return workspace;
}

function runGit(cwd: string, args: readonly string[]): void {
  const command = Bun.spawnSync({
    cmd: ["git", ...args],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (command.exitCode !== 0) {
    const stderr = new TextDecoder().decode(command.stderr).trim();
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

function initializeRepository(workspace: string): void {
  runGit(workspace, ["init", "-b", "main"]);
  runGit(workspace, ["config", "user.email", "tests@trekoon.local"]);
  runGit(workspace, ["config", "user.name", "Trekoon Tests"]);
  writeFileSync(join(workspace, "README.md"), "# test repo\n");
  writeFileSync(join(workspace, ".gitignore"), ".trekoon/\n");
  runGit(workspace, ["add", "README.md", ".gitignore"]);
  runGit(workspace, ["commit", "-m", "init repository"]);
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const workspace = tempDirs.pop();
    if (workspace) {
      rmSync(workspace, { recursive: true, force: true });
    }
  }
});

async function seedReviewedTask(cwd: string, title: string, description: string, options: { owner?: string; subtask?: string } = {}) {
  const path = join(cwd, "plan.json");
  const criteria = [{ id: "verify", outcome: "Show the task in the session.", proof: "Read its preview." }];
  writeFileSync(path, JSON.stringify({
    title: "Roadmap", description: "Choose the next task.",
    tasks: [{ key: "first", title, description, owner: options.owner }],
    subtasks: options.subtask ? [{ key: "check", parent: "@first", title: "Long subtask", description: options.subtask }] : [],
    pilot: { outcome: "The task is visible.", criteria, tasks: { first: { criteria } } },
  }));
  const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", path] });
  expect(result.ok).toBeTrue();
}

describe("session command", (): void => {
  test("only counts pending conflicts for this worktree and branch", async () => {
    const cwd = createWorkspace();
    initializeRepository(cwd);
    const { worktreePath } = resolveGitContext(cwd);
    const storage = openTrekoonDatabase(cwd);
    try {
      const insert = storage.db.query(`INSERT INTO sync_conflicts
        (id, event_id, entity_kind, entity_id, field_name, created_at, updated_at, worktree_path, current_branch)
        VALUES (?, 'event', 'task', 'task', 'title', 1, 1, ?, ?)`);
      insert.run("local", worktreePath, "main");
      insert.run("branch", worktreePath, "peer");
      insert.run("worktree", worktreePath + "-peer", "main");
    } finally {
      storage.close();
    }

    const result = await runSession({ cwd, mode: "json", args: [] });
    expect(result.data).toMatchObject({ sync: { pendingConflicts: 1 } });
  });

  test("returns ok with diagnostics, sync, next and deps when tasks exist in git repo", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    await seedReviewedTask(cwd, "First task", "do it");

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();

    const data = result.data as {
      diagnostics: {
        storageMode: string;
        recoveryRequired: boolean;
        recoveryStatus: string;
      };
      sync: {
        ahead: number;
        behind: number;
        pendingConflicts: number;
        git: { branchName: string | null };
      };
      next: { id: string; title: string; status: string } | null;
      nextDeps: unknown[];
      readiness: { readyCount: number; blockedCount: number };
      suggestions: Array<{ command: string; reason: string }>;
    };

    expect(data.diagnostics).toBeDefined();
    expect(typeof data.diagnostics.storageMode).toBe("string");
    expect(typeof data.diagnostics.recoveryRequired).toBe("boolean");
    expect(typeof data.diagnostics.recoveryStatus).toBe("string");

    expect(data.sync).toBeDefined();
    expect(typeof data.sync.ahead).toBe("number");
    expect(typeof data.sync.behind).toBe("number");
    expect(typeof data.sync.pendingConflicts).toBe("number");
    expect(data.sync.git).toBeDefined();
    expect(data.sync.git).not.toHaveProperty("worktreePath");

    expect(data.next).not.toBeNull();
    expect(data.next?.title).toBe("First task");
    expect(data.next?.status).toBe("todo");

    expect(Array.isArray(data.nextDeps)).toBeTrue();

    expect(data.readiness.readyCount).toBeGreaterThanOrEqual(1);
    expect(data.readiness.blockedCount).toBeGreaterThanOrEqual(0);

    expect(Array.isArray(data.suggestions)).toBeTrue();
    expect(data.suggestions.length).toBeLessThanOrEqual(3);

    expect(result.human).toContain("=== Session ===");
    expect(result.human).toContain("=== Sync ===");
    expect(result.human).toContain("=== Next Task ===");
  });

  test("session preserves next task owner in toon payload and human output", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    await seedReviewedTask(cwd, "Owned next", "do it", { owner: "agent-lane" });

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as { next: { owner: string | null } | null };
    expect(data.next?.owner).toBe("agent-lane");
    expect(result.human).toContain("owner=agent-lane");
  });

  test("truncates next.description to a single capped preview line", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const longDescription = `${"x".repeat(300)}\nSecond line with more detail\nThird line`;
    await seedReviewedTask(cwd, "Long task", longDescription, { subtask: longDescription });

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      next: {
        id: string;
        description: string;
        descriptionTruncated: boolean;
        subtasks: Array<{ description: string; descriptionTruncated: boolean }>;
      } | null;
    };
    expect(data.next).not.toBeNull();
    expect(data.next?.descriptionTruncated).toBeTrue();
    expect(data.next?.description.length).toBeLessThanOrEqual(201);
    expect(data.next?.description.startsWith("xxxx")).toBeTrue();
    expect(data.next?.description).not.toContain("Second line");
    expect(data.next?.subtasks[0]?.descriptionTruncated).toBeTrue();
    expect(data.next?.subtasks[0]?.description.length).toBeLessThanOrEqual(201);
    expect(result.human).toContain("truncated; run: trekoon --toon task show");
  });

  test("short next.description is passed through untruncated", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    await seedReviewedTask(cwd, "Short task", "do it");

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      next: { description: string; descriptionTruncated: boolean } | null;
    };
    expect(data.next?.description).toBe("do it");
    expect(data.next?.descriptionTruncated).toBeFalse();
  });

  test("does not mark an exact preview-limit description as truncated", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const exactLimitDescription = "x".repeat(200);
    await seedReviewedTask(cwd, "Boundary task", exactLimitDescription);

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      next: { description: string; descriptionTruncated: boolean } | null;
    };
    expect(data.next?.description).toBe(exactLimitDescription);
    expect(data.next?.descriptionTruncated).toBeFalse();
  });

  test("marks descriptions over the preview limit as truncated even when preview length matches original", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const overLimitDescription = "x".repeat(201);
    await seedReviewedTask(cwd, "Over boundary task", overLimitDescription);

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      next: { description: string; descriptionTruncated: boolean } | null;
    };
    expect(data.next?.description).toBe(`${"x".repeat(200)}…`);
    expect(data.next?.description.length).toBe(overLimitDescription.length);
    expect(data.next?.descriptionTruncated).toBeTrue();
  });

  test("marks multiline descriptions as truncated even when the first line is short", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    await seedReviewedTask(cwd, "Multiline task", "first line\nsecond line");

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      next: { description: string; descriptionTruncated: boolean } | null;
    };
    expect(data.next?.description).toBe("first line");
    expect(data.next?.descriptionTruncated).toBeTrue();
  });

  test("returns ok with null next when no tasks exist", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();

    const data = result.data as {
      next: unknown;
      readiness: { readyCount: number; blockedCount: number };
    };

    expect(data.next).toBeNull();
    expect(data.readiness.readyCount).toBe(0);
    expect(data.readiness.blockedCount).toBe(0);

    expect(result.human).toContain("No ready tasks.");
  });

  test("works in non-git directory and still returns diagnostics", async (): Promise<void> => {
    const cwd = createWorkspace();
    // No git init — plain temp directory

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();

    const data = result.data as {
      diagnostics: {
        storageMode: string;
        recoveryRequired: boolean;
        recoveryStatus: string;
      };
      sync: {
        git: { branchName: string | null };
      };
      next: unknown;
    };

    expect(data.diagnostics).toBeDefined();
    expect(typeof data.diagnostics.storageMode).toBe("string");

    // In a non-git directory the branch name should be null
    expect(data.sync.git.branchName).toBeNull();

    expect(data.next).toBeNull();
  });

  test("does not prune events or conflicts while reporting diagnostics", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);
    const storage = openTrekoonDatabase(cwd);
    const oldTimestamp = Date.now() - 120 * 24 * 60 * 60 * 1000;
    const eventId = randomUUID();

    try {
      storage.db
        .query(
          "INSERT INTO events (id, entity_kind, entity_id, operation, payload, git_branch, git_head, created_at, updated_at, version) VALUES (?, 'task', ?, 'task.updated', '{}', 'main', NULL, ?, ?, 1);",
        )
        .run(eventId, randomUUID(), oldTimestamp, oldTimestamp);

      storage.db
        .query(
          "INSERT INTO sync_conflicts (id, event_id, entity_kind, entity_id, field_name, ours_value, theirs_value, resolution, created_at, updated_at, version) VALUES (?, ?, 'task', ?, 'title', 'ours', 'theirs', 'ours', ?, ?, 1);",
        )
        .run(randomUUID(), eventId, randomUUID(), oldTimestamp, oldTimestamp);
    } finally {
      storage.close();
    }

    const result = await runSession({ cwd, mode: "toon", args: [] });
    expect(result.ok).toBeTrue();

    const verifyStorage = openTrekoonDatabase(cwd);
    try {
      const eventCount = verifyStorage.db.query("SELECT COUNT(*) AS count FROM events;").get() as { count: number };
      const conflictCount = verifyStorage.db.query("SELECT COUNT(*) AS count FROM sync_conflicts;").get() as { count: number };

      expect(eventCount.count).toBe(1);
      expect(conflictCount.count).toBe(1);
    } finally {
      verifyStorage.close();
    }

    expect(result.human).not.toContain("Pruned events:");
    expect(result.human).not.toContain("Pruned conflicts:");
  });

  test("--item resolves an epic id and returns scoped readiness + suggested next", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Epic", description: "e" })).id;

    withLegacyMutations(cwd, m => m.createTask({ epicId, title: "T", description: "d" }));

    const result = await runSession({ cwd, mode: "toon", args: ["--item", epicId] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      item: {
        id: string;
        kind: string;
        parentEpicId: string;
        entity: { id: string; title: string };
        readiness: { readyCount: number; blockedCount: number };
        suggestedNext: string;
      };
    };

    expect(data.item.id).toBe(epicId);
    expect(data.item.kind).toBe("epic");
    expect(data.item.parentEpicId).toBe(epicId);
    expect(data.item.entity.id).toBe(epicId);
    expect(data.item.entity.title).toBe("Epic");
    expect(data.item.readiness.readyCount).toBeGreaterThanOrEqual(1);
    expect(data.item.suggestedNext).toContain("epic waves");
    expect(result.human).toContain("=== Item ===");
    expect(result.human).toContain("=== Suggested Next ===");
  });

  test("--item epic caps embedded task and subtask descriptions at the preview limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const longDescription = "x".repeat(250);
    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Epic", description: "e" })).id;

    const taskId = withLegacyMutations(cwd, m => m.createTask({ epicId, title: "Long task", description: longDescription })).id;

    withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: "Long subtask", description: "first line\nsecond line" }));

    const result = await runSession({ cwd, mode: "toon", args: ["--item", epicId] });

    expect(result.ok).toBeTrue();
    const entity = (result.data as {
      item: {
        entity: {
          tasks: Array<{
            description: string;
            descriptionTruncated: boolean;
            subtasks: Array<{ description: string; descriptionTruncated: boolean }>;
          }>;
        };
      };
    }).item.entity;

    const task = entity.tasks[0];
    expect(task?.descriptionTruncated).toBeTrue();
    expect(task?.description).toBe(`${"x".repeat(200)}…`);

    const subtask = task?.subtasks[0];
    expect(subtask?.descriptionTruncated).toBeTrue();
    expect(subtask?.description).toBe("first line");
  });

  test("--item resolves a task id and returns parent epic and inspection command", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Epic", description: "e" })).id;

    const taskId = withLegacyMutations(cwd, m => m.createTask({ epicId, title: "T", description: "d", owner: "workflow-lane" })).id;

    const result = await runSession({ cwd, mode: "toon", args: ["--item", taskId] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      item: {
        kind: string;
        parentEpicId: string;
        entity: { id: string; epicId: string };
        suggestedNext: string;
      };
    };

    expect(data.item.kind).toBe("task");
    expect(data.item.parentEpicId).toBe(epicId);
    expect(data.item.entity.id).toBe(taskId);
    expect(data.item.entity.epicId).toBe(epicId);
    expect(data.item.suggestedNext).toBe(`trekoon --toon epic show ${epicId}`);
  });

  test("--item offers the same inspection command for unowned work", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Epic", description: "e" })).id;

    const taskId = withLegacyMutations(cwd, m => m.createTask({ epicId, title: "T", description: "d" })).id;

    const result = await runSession({ cwd, mode: "toon", args: ["--item", taskId] });

    expect(result.ok).toBeTrue();
    const data = result.data as { item: { suggestedNext: string } };
    expect(data.item.suggestedNext).toBe(`trekoon --toon epic show ${epicId}`);
  });

  test("--item resolves a subtask id and returns parent epic via task", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = withLegacyMutations(cwd, m => m.createEpic({ title: "Epic", description: "e" })).id;

    const taskId = withLegacyMutations(cwd, m => m.createTask({ epicId, title: "T", description: "d" })).id;

    const subtaskId = withLegacyMutations(cwd, m => m.createSubtask({ taskId, title: "S", description: "ds" })).id;

    const result = await runSession({ cwd, mode: "toon", args: ["--item", subtaskId] });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      item: { kind: string; parentEpicId: string; entity: { id: string; taskId: string } };
    };

    expect(data.item.kind).toBe("subtask");
    expect(data.item.parentEpicId).toBe(epicId);
    expect(data.item.entity.id).toBe(subtaskId);
    expect(data.item.entity.taskId).toBe(taskId);
  });

  test("--item returns not_found when no entity matches", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const result = await runSession({ cwd, mode: "toon", args: ["--item", randomUUID()] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("not_found");
  });

  test("passing both --epic and --item yields invalid_input with a clear message", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const result = await runSession({
      cwd,
      mode: "toon",
      args: ["--epic", randomUUID(), "--item", randomUUID()],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.error?.message).toContain("--epic and --item are mutually exclusive");
    expect(result.human).toContain("--epic and --item are mutually exclusive");
  });
});
