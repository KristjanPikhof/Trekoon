import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { runSession } from "../../src/commands/session";
import { runTask } from "../../src/commands/task";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { writeTransaction } from "../../src/storage/database";
import { migrateDatabase } from "../../src/storage/migrations";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-suggest-"));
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

interface SessionSuggestion {
  readonly command: string;
  readonly reason: string;
}

// ---------------------------------------------------------------------------
// Session suggestions (formerly the standalone suggest command)
// ---------------------------------------------------------------------------

describe("session suggestions shape", (): void => {
  test("caps at 3 entries and each entry has only command and reason", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicCreated = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;

    await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Some task", "--description", "do it"],
    });

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as { suggestions: readonly SessionSuggestion[] };
    expect(Array.isArray(data.suggestions)).toBeTrue();
    expect(data.suggestions.length).toBeGreaterThanOrEqual(1);
    expect(data.suggestions.length).toBeLessThanOrEqual(3);
    for (const suggestion of data.suggestions) {
      expect(Object.keys(suggestion).sort()).toEqual(["command", "reason"]);
      expect(typeof suggestion.command).toBe("string");
      expect(typeof suggestion.reason).toBe("string");
    }
    expect(result.human).toContain("=== Suggestions ===");
  });
});

describe("suggested claim owner guidance", (): void => {
  test("uses the ready task owner when suggesting a claim command", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicCreated = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;

    const taskCreated = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Owned task", "--description", "do it", "--owner", "workflow-lane"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const result = await runSession({ cwd, mode: "toon", args: ["--epic", epicId] });

    expect(result.ok).toBeTrue();
    const data = result.data as { suggestions: readonly SessionSuggestion[] };
    const claimSuggestion = data.suggestions.find((suggestion) => suggestion.command.includes("task claim"));
    expect(claimSuggestion?.command).toBe(`trekoon --toon task claim ${taskId} --owner workflow-lane`);
  });

  test("uses an owner placeholder when suggesting a claim command for unowned work", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const epicCreated = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc"],
    });
    const epicId = (epicCreated.data as { epic: { id: string } }).epic.id;

    const taskCreated = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Unowned task", "--description", "do it"],
    });
    const taskId = (taskCreated.data as { task: { id: string } }).task.id;

    const result = await runSession({ cwd, mode: "toon", args: ["--epic", epicId] });

    expect(result.ok).toBeTrue();
    const data = result.data as { suggestions: readonly SessionSuggestion[] };
    const claimSuggestion = data.suggestions.find((suggestion) => suggestion.command.includes("task claim"));
    expect(claimSuggestion?.command).toBe(`trekoon --toon task claim ${taskId} --owner <owner>`);
  });
});

// ---------------------------------------------------------------------------
// Active-epic-driven suggestions (via session data.suggestions)
// ---------------------------------------------------------------------------

describe("active-epic-driven suggestions", (): void => {
  test("suggests marking the active in_progress epic done when no open tasks remain", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const created = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Active Epic", "--description", "desc"],
    });
    const epicId = (created.data as { epic: { id: string } }).epic.id;

    await runEpic({
      cwd,
      mode: "toon",
      args: ["update", epicId, "--status", "in_progress"],
    });

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as { suggestions: readonly SessionSuggestion[] };
    const markDone = data.suggestions.find((suggestion) => suggestion.command.includes("--status done"));
    expect(markDone?.command).toBe(`trekoon --toon epic update ${epicId} --status done`);
  });

  test("suggests quickstart when no epics exist", async (): Promise<void> => {
    const cwd = createWorkspace();
    initializeRepository(cwd);

    const result = await runSession({ cwd, mode: "toon", args: [] });

    expect(result.ok).toBeTrue();
    const data = result.data as { suggestions: readonly SessionSuggestion[] };
    const quickstartSuggestion = data.suggestions.find((suggestion) => suggestion.command === "trekoon --toon quickstart");
    expect(quickstartSuggestion).toBeDefined();
    expect(quickstartSuggestion?.reason).toContain("No epics found");
  });
});

// ---------------------------------------------------------------------------
// findActiveEpic unit-level tests via TrackerDomain + in-memory DB
// ---------------------------------------------------------------------------

function createMemoryDomain(): { db: Database; domain: TrackerDomain } {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  migrateDatabase(db);
  const domain = new TrackerDomain(db);
  return { db, domain };
}

describe("TrackerDomain.findActiveEpic", (): void => {
  test("returns in_progress epic when one exists", (): void => {
    const { db, domain } = createMemoryDomain();

    let epicId!: string;
    writeTransaction(db, (): void => {
      const epic = domain.createEpic({ title: "IP Epic", description: "desc", status: "in_progress" });
      epicId = epic.id;
    });

    const active = domain.findActiveEpic();
    expect(active?.id).toBe(epicId);

    db.close(false);
  });

  test("returns most-recently-updated todo when no in_progress exists", (): void => {
    const { db, domain } = createMemoryDomain();

    writeTransaction(db, (): void => {
      domain.createEpic({ title: "Old Todo", description: "desc" });
    });

    // Small delay to ensure distinct updated_at timestamps
    Bun.sleepSync(2);

    let newerId!: string;
    writeTransaction(db, (): void => {
      const newer = domain.createEpic({ title: "New Todo", description: "desc" });
      newerId = newer.id;
    });

    const active = domain.findActiveEpic();
    expect(active?.id).toBe(newerId);

    db.close(false);
  });

  test("returns null when no epics exist", (): void => {
    const { db, domain } = createMemoryDomain();

    const active = domain.findActiveEpic();
    expect(active).toBeNull();

    db.close(false);
  });
});
