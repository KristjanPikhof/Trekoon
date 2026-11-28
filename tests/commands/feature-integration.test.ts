import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { withLegacyMutations } from "../fixtures/legacy";
import { runEpic } from "../../src/commands/epic";
import { runSession } from "../../src/commands/session";
import { buildTaskReadiness } from "../../src/commands/task-readiness";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { toToonEnvelope } from "../../src/io/output";
import { writeTransaction } from "../../src/storage/database";
import { openTrekoonDatabase } from "../../src/storage/database";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-feature-integration-"));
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

function seedEpic(cwd: string, title: string, description: string): string {
  return withLegacyMutations(cwd, m => m.createEpic({ title, description }).id);
}

function seedTask(cwd: string, epicId: string, title: string, description: string): string {
  return withLegacyMutations(cwd, m => m.createTask({ epicId, title, description }).id);
}

function seedSubtask(cwd: string, taskId: string, title: string): string {
  return withLegacyMutations(cwd, m => m.createSubtask({ taskId, title, description: "" }).id);
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const workspace = tempDirs.pop();
    if (workspace) {
      rmSync(workspace, { recursive: true, force: true });
    }
  }
});

describe("session --epic scoping", (): void => {
  test("with --epic returns readiness scoped to that epic", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicA = seedEpic(cwd, "Epic A", "First");
    const epicB = seedEpic(cwd, "Epic B", "Second");

    seedTask(cwd, epicA, "Task A1", "desc");
    seedTask(cwd, epicA, "Task A2", "desc");
    seedTask(cwd, epicB, "Task B1", "desc");

    const scopedResult = await runSession({
      cwd,
      mode: "toon",
      args: ["--epic", epicA],
    });
    expect(scopedResult.ok).toBeTrue();
    const scopedData = scopedResult.data as {
      readiness: { readyCount: number; blockedCount: number };
    };
    // Epic A has 2 tasks, both should be ready (no deps)
    expect(scopedData.readiness.readyCount).toBe(2);
  });

  test("without --epic returns global readiness", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicA = seedEpic(cwd, "Epic A", "First");
    const epicB = seedEpic(cwd, "Epic B", "Second");

    seedTask(cwd, epicA, "Task A1", "desc");
    seedTask(cwd, epicB, "Task B1", "desc");

    const globalResult = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(globalResult.ok).toBeTrue();
    const globalData = globalResult.data as {
      readiness: { readyCount: number; blockedCount: number };
    };
    expect(globalData.readiness.readyCount).toBe(0);
    expect(globalData.readiness.blockedCount).toBeGreaterThanOrEqual(0);
  });
});

describe("epic waves --summary", (): void => {
  test("returns counts only with no per-task arrays", async (): Promise<void> => {
    const cwd = createWorkspace();

    const epicId = seedEpic(cwd, "Progress Epic", "Track progress");
    seedTask(cwd, epicId, "Todo task", "desc");
    const taskInProgress = seedTask(cwd, epicId, "IP task", "desc");
    const taskDone = seedTask(cwd, epicId, "Done task", "desc");
    const taskBlocked = seedTask(cwd, epicId, "Blocked task", "desc");

    // Transition tasks to desired statuses
    withLegacyMutations(cwd, m => {
      m.updateTask(taskInProgress, { status: "in_progress" });
      m.updateTask(taskDone, { status: "in_progress" });
      m.updateTask(taskDone, { status: "done" });
      m.updateTask(taskBlocked, { status: "blocked" });
    });

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["waves", epicId, "--summary"],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      epicId: string;
      title: string;
      waveCount: number;
      summary: {
        taskCount: number;
        readyCount: number;
        blockedCount: number;
        doneCount: number;
        blockedStatusCount: number;
      };
    };

    expect(data.epicId).toBe(epicId);
    expect(data.title).toBe("Progress Epic");
    // No deps: every task lands in wave 1
    expect(data.waveCount).toBe(1);
    expect(data.summary.taskCount).toBe(4);
    // ready = in_progress(1) + todo(1) = 2 open tasks with no deps
    expect(data.summary.readyCount).toBe(2);
    expect(data.summary.blockedCount).toBe(0);
    expect(data.summary.doneCount).toBe(1);
    expect(data.summary.blockedStatusCount).toBe(1);

    // Counts only — no per-task arrays
    expect(Object.keys(data).sort()).toEqual(["epicId", "summary", "title", "waveCount"]);
    expect(data).not.toHaveProperty("waves");
    expect(data).not.toHaveProperty("warnings");
  });

  test("progress subcommand was removed and falls through to invalid_subcommand", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = seedEpic(cwd, "Removed Progress Epic", "desc");

    const result = await runEpic({ cwd, mode: "toon", args: ["progress", epicId] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_subcommand");
  });
});

describe("batch creation boundaries", (): void => {
  test("createTaskBatch handles more than sqlite variable limit worth of ids", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const domain = new TrackerDomain(storage.db);
      const epic = writeTransaction(storage.db, () =>
        domain.createEpic({ title: "Large batch", description: "desc" }),
      );
      const specs = Array.from({ length: 1005 }, (_value, index) => ({
        tempKey: `task-${index}`,
        title: `Task ${index}`,
        description: `Description ${index}`,
        status: "todo",
      }));

      const result = writeTransaction(storage.db, () => domain.createTaskBatch({ epicId: epic.id, specs }));

      expect(result.tasks).toHaveLength(specs.length);
      expect(result.result.mappings).toHaveLength(specs.length);
      expect(new Set(result.tasks.map((task) => task.id)).size).toBe(specs.length);
    } finally {
      storage.close();
    }
  });

  test("createSubtaskBatch handles more than sqlite variable limit worth of ids", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const domain = new TrackerDomain(storage.db);
      const { epic, task } = writeTransaction(storage.db, () => {
        const createdEpic = domain.createEpic({ title: "Large batch", description: "desc" });
        const createdTask = domain.createTask({ epicId: createdEpic.id, title: "Parent task", description: "desc" });
        return { epic: createdEpic, task: createdTask };
      });
      void epic;
      const specs = Array.from({ length: 1005 }, (_value, index) => ({
        tempKey: `subtask-${index}`,
        parent: { kind: "id" as const, id: task.id },
        title: `Subtask ${index}`,
        description: `Description ${index}`,
        status: "todo",
      }));

      const result = writeTransaction(storage.db, () => domain.createSubtaskBatch({ taskId: task.id, specs }));

      expect(result.subtasks).toHaveLength(specs.length);
      expect(result.result.mappings).toHaveLength(specs.length);
      expect(new Set(result.subtasks.map((subtask) => subtask.id)).size).toBe(specs.length);
    } finally {
      storage.close();
    }
  });
});

describe("owner field roundtrip", (): void => {
  test("owner can be cleared back to null via domain update", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const domain = new TrackerDomain(storage.db);
      const { task } = writeTransaction(storage.db, () => {
        const epic = domain.createEpic({ title: "Owner Epic", description: "desc" });
        const createdTask = domain.createTask({ epicId: epic.id, title: "Owned task", description: "desc" });
        return { task: createdTask };
      });

      expect(writeTransaction(storage.db, () => domain.updateTask(task.id, { owner: "alice" })).owner).toBe("alice");
      expect(writeTransaction(storage.db, () => domain.updateTask(task.id, { owner: null })).owner).toBeNull();
      expect(domain.getTask(task.id)?.owner).toBeNull();
    } finally {
      storage.close();
    }
  });
});

describe("envelope metadata gating", (): void => {
  test("metadata is omitted by default and included with verbose", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = seedEpic(cwd, "Compact Epic", "desc");

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["show", epicId],
    });
    expect(result.ok).toBeTrue();

    // Default: metadata is omitted
    const defaultEnvelope = toToonEnvelope(result);
    expect(defaultEnvelope).not.toHaveProperty("metadata");

    // With verbose: metadata is present
    const verboseEnvelope = toToonEnvelope(result, { verbose: true });
    expect(verboseEnvelope).toHaveProperty("metadata");
    expect(verboseEnvelope.metadata).toBeDefined();
  });
});

describe("batch dep resolution correctness", (): void => {
  test("buildTaskReadiness returns correct blocked/ready for tasks with deps", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = seedEpic(cwd, "Dep Epic", "desc");

    const blockerTask = seedTask(cwd, epicId, "Blocker", "desc");
    const dependentTask = seedTask(cwd, epicId, "Dependent", "desc");
    const freeTask = seedTask(cwd, epicId, "Free", "desc");

    // dependentTask depends on blockerTask
    withLegacyMutations(cwd, m => m.addDependency(dependentTask, blockerTask));

    const storage = openTrekoonDatabase(cwd);
    try {
      const domain = new TrackerDomain(storage.db);
      const readiness = buildTaskReadiness(domain, epicId);

      // blockerTask and freeTask should be ready (no unresolved deps)
      const readyIds = readiness.candidates.map((c) => c.task.id);
      expect(readyIds).toContain(blockerTask);
      expect(readyIds).toContain(freeTask);
      expect(readyIds).not.toContain(dependentTask);

      // dependentTask should be blocked
      const blockedIds = readiness.blocked.map((c) => c.task.id);
      expect(blockedIds).toContain(dependentTask);

      expect(readiness.summary.readyCount).toBe(2);
      expect(readiness.summary.blockedCount).toBe(1);
    } finally {
      storage.close();
    }
  });

  test("completing blocker moves dependent to ready", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = seedEpic(cwd, "Dep Epic", "desc");

    const blockerTask = seedTask(cwd, epicId, "Blocker", "desc");
    const dependentTask = seedTask(cwd, epicId, "Dependent", "desc");

    withLegacyMutations(cwd, m => m.addDependency(dependentTask, blockerTask));

    // Complete the blocker
    withLegacyMutations(cwd, m => {
      m.updateTask(blockerTask, { status: "in_progress" });
      m.updateTask(blockerTask, { status: "done" });
    });

    const storage = openTrekoonDatabase(cwd);
    try {
      const domain = new TrackerDomain(storage.db);
      const readiness = buildTaskReadiness(domain, epicId);

      // After blocker is done, only dependentTask remains open and should be ready
      const readyIds = readiness.candidates.map((c) => c.task.id);
      expect(readyIds).toContain(dependentTask);
      expect(readiness.summary.blockedCount).toBe(0);
    } finally {
      storage.close();
    }
  });
});

describe("session suggestions", (): void => {
  test("returns structured suggestions array of {command, reason} entries", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = seedEpic(cwd, "Suggest Epic", "desc");
    seedTask(cwd, epicId, "Some task", "desc");

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    expect(Array.isArray(data.suggestions)).toBeTrue();
    expect(data.suggestions.length).toBeLessThanOrEqual(3);
    for (const suggestion of data.suggestions) {
      expect(Object.keys(suggestion).sort()).toEqual(["command", "reason"]);
    }
  });

  test("no epics path suggests quickstart", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    const quickstartSuggestion = data.suggestions.find((s) => s.command === "trekoon --toon quickstart");
    expect(quickstartSuggestion).toBeDefined();
    expect(quickstartSuggestion?.reason).toContain("No epics found");
  });

  test("an archived epic shows blocked tasks and points back to the requested epic", async () => {
    const cwd = createWorkspace();
    const epic = seedEpic(cwd, "Archived epic", "Earlier work.");
    const blocker = seedTask(cwd, epic, "Blocker", "Earlier work.");
    const blocked = seedTask(cwd, epic, "Blocked", "Earlier work.");
    withLegacyMutations(cwd, m => m.addDependency(blocked, blocker));
    seedEpic(cwd, "Another epic", "Other work.");
    const result = await runSession({ cwd, mode: "toon", args: ["--epic", epic] });
    expect(result.data).toMatchObject({
      next: null, readiness: { readyCount: 1, blockedCount: 1 },
      archivedEpic: { id: epic, blocked: [{ id: blocked, blockers: [{ id: blocker, status: "todo" }] }] },
      suggestions: [{ command: `trekoon --toon epic show ${epic}` }],
    });
  });
});

describe("subtask owner field", (): void => {
  test("owner is null by default", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = seedEpic(cwd, "Subtask Owner Epic", "desc");
    const taskId = seedTask(cwd, epicId, "Parent task", "desc");
    const subtaskId = seedSubtask(cwd, taskId, "Owned subtask");

    // Verify owner is null by default via DB
    const storage = openTrekoonDatabase(cwd);
    try {
      const domain = new TrackerDomain(storage.db);
      const subtask = domain.getSubtask(subtaskId);
      expect(subtask).not.toBeNull();
      expect(subtask!.owner).toBeNull();
    } finally {
      storage.close();
    }
  });

  test("owner can be cleared back to null via domain update", (): void => {
    const cwd = createWorkspace();
    const storage = openTrekoonDatabase(cwd);

    try {
      const domain = new TrackerDomain(storage.db);
      const { subtask } = writeTransaction(storage.db, () => {
        const epic = domain.createEpic({ title: "Subtask Owner Epic", description: "desc" });
        const task = domain.createTask({ epicId: epic.id, title: "Parent task", description: "desc" });
        const createdSubtask = domain.createSubtask({ taskId: task.id, title: "Owned subtask" });
        return { subtask: createdSubtask };
      });

      expect(writeTransaction(storage.db, () => domain.updateSubtask(subtask.id, { owner: "bob" })).owner).toBe("bob");
      expect(writeTransaction(storage.db, () => domain.updateSubtask(subtask.id, { owner: null })).owner).toBeNull();
      expect(domain.getSubtask(subtask.id)?.owner).toBeNull();
    } finally {
      storage.close();
    }
  });
});
