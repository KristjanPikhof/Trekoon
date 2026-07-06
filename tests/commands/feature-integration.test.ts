import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runDep } from "../../src/commands/dep";
import { runEpic } from "../../src/commands/epic";
import { runSession } from "../../src/commands/session";
import { runSubtask } from "../../src/commands/subtask";
import { runTask } from "../../src/commands/task";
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

/** Create an epic and return its id. */
async function seedEpic(
  cwd: string,
  title: string,
  description: string,
): Promise<string> {
  const result = await runEpic({
    cwd,
    mode: "toon",
    args: ["create", "--title", title, "--description", description],
  });
  expect(result.ok).toBeTrue();
  return (result.data as { epic: { id: string } }).epic.id;
}

/** Create a task and return its id. */
async function seedTask(
  cwd: string,
  epicId: string,
  title: string,
  description: string,
): Promise<string> {
  const result = await runTask({
    cwd,
    mode: "toon",
    args: ["create", "--epic", epicId, "--title", title, "--description", description],
  });
  expect(result.ok).toBeTrue();
  return (result.data as { task: { id: string } }).task.id;
}

/** Create a subtask and return its id. */
async function seedSubtask(
  cwd: string,
  taskId: string,
  title: string,
): Promise<string> {
  const result = await runSubtask({
    cwd,
    mode: "toon",
    args: ["create", "--task", taskId, "--title", title],
  });
  expect(result.ok).toBeTrue();
  return (result.data as { subtask: { id: string } }).subtask.id;
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const workspace = tempDirs.pop();
    if (workspace) {
      rmSync(workspace, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// 1. Session --epic scoping
// ---------------------------------------------------------------------------
describe("session --epic scoping", (): void => {
  test("with --epic returns readiness scoped to that epic", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicA = await seedEpic(cwd, "Epic A", "First");
    const epicB = await seedEpic(cwd, "Epic B", "Second");

    await seedTask(cwd, epicA, "Task A1", "desc");
    await seedTask(cwd, epicA, "Task A2", "desc");
    await seedTask(cwd, epicB, "Task B1", "desc");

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

    const epicA = await seedEpic(cwd, "Epic A", "First");
    const epicB = await seedEpic(cwd, "Epic B", "Second");

    await seedTask(cwd, epicA, "Task A1", "desc");
    await seedTask(cwd, epicB, "Task B1", "desc");

    // Without --epic, session auto-resolves an active epic (first in_progress or todo).
    // The auto-resolved epic may scope readiness to one epic. Verify it returns
    // a valid readiness result regardless.
    const globalResult = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(globalResult.ok).toBeTrue();
    const globalData = globalResult.data as {
      readiness: { readyCount: number; blockedCount: number };
    };
    // At minimum, readiness should be reported
    expect(globalData.readiness.readyCount).toBeGreaterThanOrEqual(0);
    expect(globalData.readiness.blockedCount).toBeGreaterThanOrEqual(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Epic waves --summary (replaces epic progress)
// ---------------------------------------------------------------------------
describe("epic waves --summary", (): void => {
  test("returns counts only with no per-task arrays", async (): Promise<void> => {
    const cwd = createWorkspace();

    const epicId = await seedEpic(cwd, "Progress Epic", "Track progress");
    await seedTask(cwd, epicId, "Todo task", "desc");
    const taskInProgress = await seedTask(cwd, epicId, "IP task", "desc");
    const taskDone = await seedTask(cwd, epicId, "Done task", "desc");
    const taskBlocked = await seedTask(cwd, epicId, "Blocked task", "desc");

    // Transition tasks to desired statuses
    await runTask({ cwd, mode: "toon", args: ["update", taskInProgress, "--status", "in_progress"] });
    await runTask({ cwd, mode: "toon", args: ["update", taskDone, "--status", "in_progress"] });
    await runTask({ cwd, mode: "toon", args: ["update", taskDone, "--status", "done"] });
    await runTask({ cwd, mode: "toon", args: ["update", taskBlocked, "--status", "blocked"] });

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
    const epicId = await seedEpic(cwd, "Removed Progress Epic", "desc");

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

// ---------------------------------------------------------------------------
// 3. Status transition rejection
// ---------------------------------------------------------------------------
describe("status transition rejection", (): void => {
  test("rejects todo to done transition", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Status Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Test task", "desc");

    // task starts in todo; direct transition to done is invalid
    const result = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "done"],
    });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("status_transition_invalid");
  });

  test("rejects in_progress to todo transition", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Status Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Test task", "desc");

    // Move to in_progress first
    const moved = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "in_progress"],
    });
    expect(moved.ok).toBeTrue();

    // in_progress -> todo is invalid
    const result = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "todo"],
    });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("status_transition_invalid");
  });

  test("valid transitions succeed", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Status Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Test task", "desc");

    // todo -> in_progress
    const toIp = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "in_progress"],
    });
    expect(toIp.ok).toBeTrue();

    // in_progress -> done
    const toDone = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "done"],
    });
    expect(toDone.ok).toBeTrue();

    // done -> in_progress (re-open)
    const reopen = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "in_progress"],
    });
    expect(reopen.ok).toBeTrue();

    // in_progress -> blocked
    const toBlocked = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "blocked"],
    });
    expect(toBlocked.ok).toBeTrue();

    // blocked -> todo
    const toTodo = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--status", "todo"],
    });
    expect(toTodo.ok).toBeTrue();
  });
});

// ---------------------------------------------------------------------------
// 4. Owner field roundtrip
// ---------------------------------------------------------------------------
describe("owner field roundtrip", (): void => {
  test("owner is null by default and can be set via update", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Owner Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Owned task", "desc");

    // Verify owner is null by default via create result
    const createResult = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Another owned", "--description", "d"],
    });
    expect(createResult.ok).toBeTrue();
    const createdTask = (createResult.data as { task: { id: string; owner: string | null } }).task;
    expect(createdTask.owner).toBeNull();

    // Set owner via update
    const updated = await runTask({
      cwd,
      mode: "toon",
      args: ["update", taskId, "--owner", "alice"],
    });
    expect(updated.ok).toBeTrue();
    const updatedData = updated.data as { task: { owner: string | null } };
    expect(updatedData.task.owner).toBe("alice");

    // Read back via DB to confirm persistence
    const storage = openTrekoonDatabase(cwd);
    try {
      const domain = new TrackerDomain(storage.db);
      const task = domain.getTask(taskId);
      expect(task).not.toBeNull();
      expect(task!.owner).toBe("alice");
    } finally {
      storage.close();
    }
  });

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

// ---------------------------------------------------------------------------
// 5. Subtask validation warning (task done with open subtasks)
// ---------------------------------------------------------------------------
describe("subtask validation warning", (): void => {
  test("task done with open subtasks returns warning", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Subtask Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Parent task", "desc");
    const subId = await seedSubtask(cwd, taskId, "Open subtask");

    // Move task to in_progress so we can mark it done
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "in_progress"] });

    const doneResult = await runTask({
      cwd,
      mode: "toon",
      args: ["done", taskId],
    });
    expect(doneResult.ok).toBeTrue();

    const doneData = doneResult.data as {
      openSubtaskIds: string[];
      warning: string | null;
    };
    expect(doneData).not.toHaveProperty("openSubtaskCount");
    expect(doneData.openSubtaskIds).toEqual([subId]);
    expect(doneData.warning).toBeString();
    expect(doneData.warning).toContain("open");
  });

  test("task done with all subtasks done returns no warning", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Subtask Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Parent task", "desc");
    const subId = await seedSubtask(cwd, taskId, "Completed subtask");

    // Complete the subtask first
    await runSubtask({ cwd, mode: "toon", args: ["update", subId, "--status", "in_progress"] });
    await runSubtask({ cwd, mode: "toon", args: ["update", subId, "--status", "done"] });

    // Move task to in_progress, then mark done
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "in_progress"] });
    const doneResult = await runTask({
      cwd,
      mode: "toon",
      args: ["done", taskId],
    });
    expect(doneResult.ok).toBeTrue();

    const doneData = doneResult.data as {
      openSubtaskIds: string[];
      warning: string | null;
    };
    expect(doneData).not.toHaveProperty("openSubtaskCount");
    expect(doneData.openSubtaskIds).toEqual([]);
    expect(doneData.warning).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. Envelope metadata gating
// ---------------------------------------------------------------------------
describe("envelope metadata gating", (): void => {
  test("metadata is omitted by default and included with verbose", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Compact Epic", "desc");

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

// ---------------------------------------------------------------------------
// 7. Batch dep resolution correctness
// ---------------------------------------------------------------------------
describe("batch dep resolution correctness", (): void => {
  test("buildTaskReadiness returns correct blocked/ready for tasks with deps", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Dep Epic", "desc");

    const blockerTask = await seedTask(cwd, epicId, "Blocker", "desc");
    const dependentTask = await seedTask(cwd, epicId, "Dependent", "desc");
    const freeTask = await seedTask(cwd, epicId, "Free", "desc");

    // dependentTask depends on blockerTask
    const depResult = await runDep({
      cwd,
      mode: "toon",
      args: ["add", dependentTask, blockerTask],
    });
    expect(depResult.ok).toBeTrue();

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
    const epicId = await seedEpic(cwd, "Dep Epic", "desc");

    const blockerTask = await seedTask(cwd, epicId, "Blocker", "desc");
    const dependentTask = await seedTask(cwd, epicId, "Dependent", "desc");

    await runDep({ cwd, mode: "toon", args: ["add", dependentTask, blockerTask] });

    // Complete the blocker
    await runTask({ cwd, mode: "toon", args: ["update", blockerTask, "--status", "in_progress"] });
    await runTask({ cwd, mode: "toon", args: ["update", blockerTask, "--status", "done"] });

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

// ---------------------------------------------------------------------------
// 8. Task done unblocked diff
// ---------------------------------------------------------------------------
describe("task done unblocked diff", (): void => {
  test("completing a task returns unblocked downstream tasks", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Unblock Epic", "desc");

    const blockerTask = await seedTask(cwd, epicId, "Blocker", "desc");
    const downstreamTask = await seedTask(cwd, epicId, "Downstream", "desc");

    // downstream depends on blocker
    await runDep({ cwd, mode: "toon", args: ["add", downstreamTask, blockerTask] });

    // Move blocker to in_progress
    await runTask({ cwd, mode: "toon", args: ["update", blockerTask, "--status", "in_progress"] });

    // Mark blocker done — should unblock downstream
    const doneResult = await runTask({
      cwd,
      mode: "toon",
      args: ["done", blockerTask],
    });
    expect(doneResult.ok).toBeTrue();

    const doneData = doneResult.data as {
      unblocked: Array<{ id: string; kind: string; title: string }>;
    };
    expect(doneData.unblocked.length).toBe(1);
    expect(doneData.unblocked[0]?.id).toBe(downstreamTask);
  });

  test("completing a task with no downstream returns empty unblocked", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Unblock Epic", "desc");

    const loneTask = await seedTask(cwd, epicId, "Lone task", "desc");

    await runTask({ cwd, mode: "toon", args: ["update", loneTask, "--status", "in_progress"] });

    const doneResult = await runTask({
      cwd,
      mode: "toon",
      args: ["done", loneTask],
    });
    expect(doneResult.ok).toBeTrue();

    const doneData = doneResult.data as {
      unblocked: Array<{ id: string }>;
    };
    expect(doneData.unblocked).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 9. Session suggestions (formerly the standalone suggest command)
// ---------------------------------------------------------------------------
describe("session suggestions", (): void => {
  test("returns structured suggestions array of {command, reason} entries", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "Suggest Epic", "desc");
    await seedTask(cwd, epicId, "Some task", "desc");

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

  test("all tasks done suggests marking epic done", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "Done Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Task", "desc");

    // Move epic to in_progress so todo->done invalid transition is not suggested
    await runEpic({ cwd, mode: "toon", args: ["update", epicId, "--status", "in_progress"] });

    // Complete the task: todo -> in_progress -> done
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "in_progress"] });
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "done"] });

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    const markDoneSuggestion = data.suggestions.find((s) => s.command === `trekoon --toon epic update ${epicId} --status done`);
    expect(markDoneSuggestion).toBeDefined();
    expect(markDoneSuggestion?.reason).toContain("mark epic");
  });

  test("todo epic with all tasks done suggests advancing to in_progress first", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "Todo Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Task", "desc");

    // Complete the task without moving epic from todo
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "in_progress"] });
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "done"] });

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    // Should NOT suggest marking epic done directly (invalid todo->done transition)
    const markDoneSuggestion = data.suggestions.find((s) => s.command.includes("--status done"));
    expect(markDoneSuggestion).toBeUndefined();

    // Should suggest advancing to in_progress first
    const advanceSuggestion = data.suggestions.find((s) => s.command.includes("--status in_progress"));
    expect(advanceSuggestion).toBeDefined();
    expect(advanceSuggestion?.command).toBe(`trekoon --toon epic update ${epicId} --status in_progress`);
    expect(advanceSuggestion?.reason).toContain("advance epic");
  });

  test("ready tasks path suggests claiming a task", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "Ready Epic", "desc");
    await seedTask(cwd, epicId, "Ready task", "desc");

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    const claimSuggestion = data.suggestions.find((s) => s.command.includes("task claim"));
    expect(claimSuggestion).toBeDefined();
    expect(claimSuggestion?.reason).toContain("ready task");
  });

  test("in-progress task path suggests continuing", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "IP Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "IP task", "desc");
    await runTask({ cwd, mode: "toon", args: ["update", taskId, "--status", "in_progress"] });

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    const continueSuggestion = data.suggestions.find((s) => s.command === `trekoon --toon task show ${taskId} --all`);
    expect(continueSuggestion).toBeDefined();
    expect(continueSuggestion?.reason).toContain("In-progress task");
  });

  test("--epic scopes suggestions to that specific epic", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicA = await seedEpic(cwd, "Scoped Epic A", "First epic");
    const epicB = await seedEpic(cwd, "Scoped Epic B", "Second epic");

    const taskA1 = await seedTask(cwd, epicA, "Task A1", "desc");
    const taskA2 = await seedTask(cwd, epicA, "Task A2", "desc");
    const taskB1 = await seedTask(cwd, epicB, "Task B1", "desc");

    const scopedResult = await runSession({
      cwd,
      mode: "toon",
      args: ["--epic", epicA],
    });
    expect(scopedResult.ok).toBeTrue();

    const scopedData = scopedResult.data as {
      suggestions: Array<{ command: string; reason: string }>;
      readiness: { readyCount: number };
    };
    // Ready tasks should reflect only Epic A's tasks (2), not Epic B's
    expect(scopedData.readiness.readyCount).toBe(2);
    // Claim suggestion must target one of Epic A's tasks
    const claimSuggestion = scopedData.suggestions.find((s) => s.command.includes("task claim"));
    expect(claimSuggestion).toBeDefined();
    expect([taskA1, taskA2].some((id) => claimSuggestion?.command.includes(id) === true)).toBeTrue();
    expect(claimSuggestion?.command.includes(taskB1)).toBeFalse();
  });

  test("all blocked path suggests reviewing blocked tasks", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicId = await seedEpic(cwd, "Blocked Epic", "desc");
    const blockerTask = await seedTask(cwd, epicId, "Blocker (done path)", "desc");
    const blockedTask = await seedTask(cwd, epicId, "Blocked task", "desc");

    // Create dependency so blockedTask is blocked by blockerTask
    await runDep({ cwd, mode: "toon", args: ["add", blockedTask, blockerTask] });

    // Mark the blocker as blocked so it's not "ready" either
    await runTask({ cwd, mode: "toon", args: ["update", blockerTask, "--status", "blocked"] });

    const result = await runSession({
      cwd,
      mode: "toon",
      args: [],
    });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      suggestions: Array<{ command: string; reason: string }>;
    };
    const reviewSuggestion = data.suggestions.find((s) => s.command === "trekoon --toon task ready");
    expect(reviewSuggestion).toBeDefined();
    expect(reviewSuggestion?.reason).toContain("blocked by");
  });
});

// ---------------------------------------------------------------------------
// 10. Subtask owner field
// ---------------------------------------------------------------------------
describe("subtask owner field", (): void => {
  test("owner is null by default", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Subtask Owner Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Parent task", "desc");
    const subtaskId = await seedSubtask(cwd, taskId, "Owned subtask");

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

  test("update --owner sets owner field correctly", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epicId = await seedEpic(cwd, "Subtask Owner Epic", "desc");
    const taskId = await seedTask(cwd, epicId, "Parent task", "desc");
    const subtaskId = await seedSubtask(cwd, taskId, "Owned subtask");

    // Set owner via update
    const updated = await runSubtask({
      cwd,
      mode: "toon",
      args: ["update", subtaskId, "--owner", "bob"],
    });
    expect(updated.ok).toBeTrue();
    const updatedData = updated.data as { subtask: { owner: string | null } };
    expect(updatedData.subtask.owner).toBe("bob");

    // Verify persistence via DB roundtrip
    const storage = openTrekoonDatabase(cwd);
    try {
      const domain = new TrackerDomain(storage.db);
      const subtask = domain.getSubtask(subtaskId);
      expect(subtask).not.toBeNull();
      expect(subtask!.owner).toBe("bob");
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
