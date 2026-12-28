import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";

import { SKILLS_USAGE } from "../../src/commands/skills";
import { executeShell, parseInvocation, renderShellResult } from "../../src/runtime/cli-shell";
import { CLI_VERSION } from "../../src/runtime/version";
import { migrateDatabase } from "../../src/storage/migrations";
import { resolveLegacyWorktreeDatabaseFile, resolveStoragePaths } from "../../src/storage/path";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-shell-"));
  tempDirs.push(workspace);
  return workspace;
}

function initGitRepository(workspace: string): void {
  execFileSync("git", ["init"], { cwd: workspace, stdio: "ignore" });
}

function createCommittedGitRepository(workspace: string): void {
  initGitRepository(workspace);
  writeFileSync(join(workspace, "README.md"), "# Trekoon\n", "utf8");
  writeFileSync(join(workspace, ".gitignore"), ".trekoon/\n", "utf8");
  execFileSync("git", ["add", "README.md", ".gitignore"], { cwd: workspace, stdio: "ignore" });
  execFileSync(
    "git",
    ["-c", "user.name=Trekoon Tests", "-c", "user.email=tests@trekoon.local", "commit", "-m", "Initial commit"],
    { cwd: workspace, stdio: "ignore" },
  );
}

function createLegacyDatabaseFile(workspace: string, title: string): string {
  const databaseFile = resolveLegacyWorktreeDatabaseFile(workspace);
  mkdirSync(join(workspace, ".trekoon"), { recursive: true });
  const db = new Database(databaseFile, { create: true });

  try {
    migrateDatabase(db);
    db.exec("PRAGMA foreign_keys = ON;");
    db.query("INSERT INTO epics (id, title, description, status, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?);").run(
      `epic-${title}`,
      title,
      `Legacy ${title}`,
      "todo",
      1,
      1,
      1,
    );
  } finally {
    db.close(false);
  }

  return realpathSync(databaseFile);
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("cli shell dispatch", (): void => {
  test("skills help shares usage with the handler and explains setup and update scope", async () => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["help", "skills"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("help");
    const data = result.data as { topic: string; text: string };
    expect(data.topic).toBe("skills");
    expect(data.text.startsWith(SKILLS_USAGE)).toBeTrue();
    expect(data.text).toContain("trekoon skills status");
    for (const agent of ["claude", "antigravity", "codex", "opencode", "pi", "cursor"]) {
      expect(data.text).toContain(agent);
    }
    expect(data.text).toMatch(/detects agents\s+automatically/i);
    expect(data.text).toContain("Repeat --editor");
    expect(data.text).toContain("--all");
    expect(data.text).toContain("Copies the full skill directory into .agents/skills/trekoon");
    expect(data.text).toContain("trekoon skills update --local");
    expect(data.text).toContain("./node_modules/.bin/trekoon skills install --link --editor claude");
    expect(data.text).toContain("skills.sh");
    const alias = await executeShell(parseInvocation(["update", "--help"]), workspace);
    expect(alias.human).toContain("trekoon skills update [--local]");
    expect(alias.human).toContain("preserves local edits");
  });

  test("includes package version in root help", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["--help"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("help");
    const data = result.data as { text: string; version: string };
    expect(data.version).toBe(CLI_VERSION);
    expect(data.text).toContain(`Version: ${CLI_VERSION}`);
    expect(data.text).toContain("trekoon skills status");
  });

  test("both help forms cover every registered command and reject unknown topics", async () => {
    const cwd = createWorkspace();
    const run = (...args: string[]) => executeShell(parseInvocation(args), cwd);
    const unknown = await run("missing");
    const { supportedCommands } = unknown.data as { supportedCommands: string[] };
    const root = await run("--help");
    for (const command of supportedCommands) {
      expect(root.human).toContain(`  ${command} `);
      const help = await run("help", command);
      expect(help.ok).toBeTrue();
      expect(help.data).toMatchObject({ topic: command, text: help.human, version: CLI_VERSION });
      expect(await run(command, "--help")).toEqual(help);
    }
    for (const topic of ["missing", "constructor", "--typo=sample"]) {
      for (const args of [["help", topic], [topic, "--help"], [topic]]) {
        const result = await run(...args);
        expect(result.error?.code).toBe("unknown_command");
        expect(result.human).toContain("trekoon --help");
        expect(JSON.stringify(result)).not.toContain("sample");
      }
    }
    expect(existsSync(resolveStoragePaths(cwd).databaseFile)).toBeFalse();
  });

  test("advertises idea actions and routes both forms of idea help without creating storage", async () => {
    const cwd = createWorkspace();
    const root = await executeShell(parseInvocation(["--help"]), cwd);
    expect(root.human).toContain("  idea ");
    const help = await executeShell(parseInvocation(["idea", "--help"]), cwd);
    expect(help).toEqual(await executeShell(parseInvocation(["help", "idea"]), cwd));
    expect(help.data).toMatchObject({ topic: "idea", text: help.human });
    for (const action of ["create", "list", "show", "edit", "comment", "archive"]) {
      expect(help.human).toContain(`trekoon idea ${action}`);
    }
    expect(help.human).toContain("--request-id");
    expect(help.human).toContain("--clear-description");
    expect(help.human).toContain("--status open|planned|archived");
    const invalid = await executeShell(parseInvocation(["idea", "plan"]), cwd);
    expect(invalid.error?.code).toBe("invalid_subcommand");
    expect(invalid.human).toBe(help.human.split("\n")[0]!);
    expect(existsSync(join(cwd, ".trekoon"))).toBeFalse();
  });

  test("quickstart separates one-time global setup from repo init and gives agents other skill options", async () => {
    const result = await executeShell(parseInvocation(["quickstart"]), createWorkspace());
    expect(result.human).toContain("Global        trekoon skills install -g");
    expect(result.human).toContain("In each Git repository\ntrekoon init\ntrekoon skills status");
    expect(result.human).toContain("~/.agents/skills/trekoon/reference/planning.md");
    expect(result.human).toContain("mkdir -p .trekoon/plans");
    expect(result.human).toContain("./node_modules/.bin/trekoon skills install");
    expect(result.human).toContain("/trekoon code-review");
    const { planningFlow, executionLoop } = result.data as { planningFlow: string[]; executionLoop: string[] };
    for (const command of [...planningFlow, ...executionLoop]) expect(result.human).toContain(command);
    expect(result.human).toContain(" .agents/skills/trekoon/reference/planning.md");
    expect(result.data).toMatchObject({ requiresToonForAgents: false, acceptedAliases: ["update"] });
    const { bootstrapChecklist, machineExamples, powerUserCommands } = result.data as {
      bootstrapChecklist: string[]; machineExamples: string[]; powerUserCommands: string[];
    };
    expect(bootstrapChecklist).toEqual(["trekoon --toon skills install -g", "trekoon --toon init", "trekoon --toon skills status"]);
    for (const examples of [machineExamples, powerUserCommands]) {
      expect(examples).toContain("trekoon --toon skills status");
      expect(examples).toContain("trekoon --toon skills install -g --all");
      expect(examples).toContain("trekoon --toon skills install -g --editor claude --editor antigravity");
      expect(examples).toContain("trekoon --toon skills install --link --editor claude");
      expect(examples).toContain("trekoon --toon skills update --local");
    }
  });

  test("quickstart separates idea chat requests from terminal examples and links to import help", async () => {
    const cwd = createWorkspace();
    const result = await executeShell(parseInvocation(["quickstart"]), cwd);
    expect(result.human).toContain("/trekoon create idea");
    expect(result.human).toContain("/trekoon plan idea");
    expect(result.human).toContain("Copy epic prompt");
    const { machineExamples, powerUserCommands } = result.data as { machineExamples: string[]; powerUserCommands: string[] };
    for (const action of ["create", "list", "comment", "show"]) {
      const example = machineExamples.find(line => line.startsWith(`trekoon --toon idea ${action}`));
      expect(example).toBeDefined();
      expect(result.human).toContain(example!);
      expect(powerUserCommands).toContain(example!);
    }
    const help = await executeShell(parseInvocation(["epic", "--help"]), cwd);
    for (const field of ["selectedIds", "sources", "ideaId", "revision", "taskKeys"]) expect(help.human).toContain(field);
  });

  test("reports package version for --version", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["--version"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("version");
    expect(result.human).toBe(CLI_VERSION);
    const data = result.data as { version: string };
    expect(data.version).toBe(CLI_VERSION);
  });

  test("shows detailed help for dep/events/migrate/sync/skills", async (): Promise<void> => {
    const workspace = createWorkspace();
    const depHelp = await executeShell(parseInvocation(["dep", "--help"], { stdoutIsTTY: false }), workspace);
    const eventsHelp = await executeShell(parseInvocation(["events", "--help"], { stdoutIsTTY: false }), workspace);
    const migrateHelp = await executeShell(parseInvocation(["migrate", "--help"], { stdoutIsTTY: false }), workspace);
    const syncHelp = await executeShell(parseInvocation(["sync", "--help"], { stdoutIsTTY: false }), workspace);
    const skillsHelp = await executeShell(parseInvocation(["help", "skills"], { stdoutIsTTY: false }), workspace);

    expect(depHelp.ok).toBeTrue();
    expect(eventsHelp.ok).toBeTrue();
    expect(migrateHelp.ok).toBeTrue();
    expect(syncHelp.ok).toBeTrue();
    expect(skillsHelp.ok).toBeTrue();

    const depData = depHelp.data as { topic: string; text: string };
    const eventsData = eventsHelp.data as { topic: string; text: string };
    const migrateData = migrateHelp.data as { topic: string; text: string };
    const syncData = syncHelp.data as { topic: string; text: string };
    const skillsData = skillsHelp.data as { topic: string; text: string };

    expect(depData.topic).toBe("dep");
    expect(depData.text).toContain("Subcommands:");
    expect(depData.text).toContain("trekoon dep reverse <task-b>");

    expect(eventsData.topic).toBe("events");
    expect(eventsData.text).toContain("--dry-run");
    expect(eventsData.text).toContain("default 90");

    expect(migrateData.topic).toBe("migrate");
    expect(migrateData.text).toContain("rollback");
    expect(migrateData.text).toContain("trekoon migrate backup [--retain <n>]");
    expect(migrateData.text).toContain("trekoon migrate rollback [--to-version <n>]");
    expect(migrateData.text).toContain("backup.lock");
    const missing = await executeShell(parseInvocation(["migrate"]), workspace);
    expect(missing.human).toContain(migrateData.text.split("\n\n")[0]!);

    expect(syncData.topic).toBe("sync");
    expect(syncData.text).toContain("conflicts list");
    expect(syncData.text).toContain("resolve <conflict-id> --use ours|theirs");
    expect(syncData.text).toContain("--mode all");
    expect(syncData.text).toContain("--all and --dry-run take no value");
    expect(syncData.text).toContain("trekoon sync resolve <conflict-id> --use theirs --dry-run");

    expect(skillsData.topic).toBe("skills");
    expect(skillsData.text).toContain("Local install (default):");
    expect(skillsData.text).toContain("Global install (-g|--global):");
    expect(skillsData.text).toContain("--allow-outside-repo");
  });

  test("shows practical command help for init/quickstart/wipe", async (): Promise<void> => {
    const workspace = createWorkspace();
    const initHelp = await executeShell(parseInvocation(["init", "--help"], { stdoutIsTTY: false }), workspace);
    const quickstartHelp = await executeShell(parseInvocation(["quickstart", "--help"], { stdoutIsTTY: false }), workspace);
    const wipeHelp = await executeShell(parseInvocation(["wipe", "--help"], { stdoutIsTTY: false }), workspace);

    expect(initHelp.ok).toBeTrue();
    expect(quickstartHelp.ok).toBeTrue();
    expect(wipeHelp.ok).toBeTrue();

    const initData = initHelp.data as { topic: string; text: string };
    const quickstartData = quickstartHelp.data as { topic: string; text: string };
    const wipeData = wipeHelp.data as { topic: string; text: string };

    expect(initData.topic).toBe("init");
    expect(initData.text).toContain("re-bootstraps the repo-scoped .trekoon");
    expect(initData.text).toContain("Keep .trekoon gitignored");

    expect(quickstartData.topic).toBe("quickstart");
    expect(quickstartData.text).toContain("trekoon skills install -g once");
    expect(quickstartData.text).toContain("trekoon skills status");
    expect(quickstartData.text).toContain("/trekoon plan <goal>");
    expect(quickstartData.text).toContain("/trekoon <epic-id> execute");
    expect(quickstartData.text).toContain("trekoon --toon pilot resume <epic-id>");
    expect(quickstartData.text).not.toContain("task done");

    expect(wipeData.topic).toBe("wipe");
    expect(wipeData.text).toContain("shared .trekoon directory");
    expect(wipeData.text).toContain("erases state for every linked worktree");
    expect(wipeData.text).toContain("--yes  Required");
    expect(wipeData.text).toContain("last-resort recovery tool");
  });

  test("returns invalid_subcommand for retired board update and exposes open-only help", async (): Promise<void> => {
    const workspace = createWorkspace();

    const boardHelp = await executeShell(parseInvocation(["help", "board"], { stdoutIsTTY: false }), workspace);
    const boardUpdate = await executeShell(parseInvocation(["board", "update"], { stdoutIsTTY: false }), workspace);

    expect(boardHelp.ok).toBeTrue();
    expect((boardHelp.data as { topic: string; text: string }).topic).toBe("board");
    expect((boardHelp.data as { text: string }).text).toContain("trekoon board open [--reveal-token]");
    expect((boardHelp.data as { text: string }).text).not.toContain("update");

    expect(boardUpdate.ok).toBeFalse();
    expect(boardUpdate.command).toBe("board");
    expect(boardUpdate.error?.code).toBe("invalid_subcommand");
  });

  test("dispatches skills install and creates project-local artifact", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["skills", "install"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("skills.install");

    const data = result.data as { installedPath: string; linked: boolean };
    expect(data.linked).toBeFalse();
    expect(existsSync(data.installedPath)).toBeTrue();
  });

  test("dispatches skills update --local without inspecting global installs", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["skills", "update", "--local"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("skills.update");

    const data = result.data as { sourceDir: string; entries: Array<{ scope: string; label: string }> };
    expect(existsSync(data.sourceDir)).toBeTrue();
    expect(data.entries.length).toBeGreaterThan(0);
    expect(data.entries.every(entry => entry.scope === "local")).toBeTrue();
  });

  test("returns deterministic error for invalid skills invocation", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["skills"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_args");
    expect(result.command).toBe("skills");
  });

  test("dispatches migrate status command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["migrate", "status"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("migrate.status");
    const data = result.data as { currentVersion: number; latestVersion: number };
    expect(typeof data.currentVersion).toBe("number");
    expect(typeof data.latestVersion).toBe("number");
  });

  test("unknown options keep suggestions without printing inline values", async () => {
    const cwd = createWorkspace();
    for (const args of [["wipe", "--token=sample"], ["events", "prune", "--dryrun=sample with spaces=extra"]]) {
      const result = await executeShell(parseInvocation(args), cwd);
      expect(result.error?.code).toBe("unknown_option");
      for (const mode of ["human", "json", "toon"] as const) {
        const output = renderShellResult(result, mode);
        expect(output).toContain("REDACTED");
        expect(output).not.toContain("sample");
        expect(output).not.toContain("extra");
      }
      if (args[0] === "events") expect(result.data).toMatchObject({ suggestions: ["--dry-run"] });
    }
    expect(existsSync(resolveStoragePaths(cwd).databaseFile)).toBeFalse();
  });

  test("custom option errors hide inline values and keep their existing codes", async () => {
    const cwd = createWorkspace();
    for (const [command, code] of [
      ["skills status", "invalid_args"], ["update", "invalid_args"], ["migrate backup", "unknown_option"],
      ["board open", "invalid_input"], ["pilot resume missing", "invalid_input"],
    ] as const) {
      const result = await executeShell(parseInvocation([...command.split(" "), "--typo=private value=extra"]), cwd);
      expect(result.error?.code).toBe(code);
      for (const mode of ["human", "json", "toon"] as const) {
        expect(renderShellResult(result, mode)).not.toMatch(/private value|=extra/);
      }
      expect(renderShellResult(result, "json")).toContain("--typo=REDACTED");
    }
    expect(existsSync(resolveStoragePaths(cwd).databaseFile)).toBeFalse();
  });

  test("an empty shell argument cannot turn into a destructive command", async () => {
    const cwd = createWorkspace();
    const database = resolveStoragePaths(cwd).databaseFile;
    expect((await executeShell(parseInvocation(["init"]), cwd)).ok).toBeTrue();
    for (const args of [
      ["events", "prune", ""],
      ["migrate", "rollback", ""],
      ["sync", "resolve", "--all", "", "--use", "ours"],
      ["wipe", "--yes", ""],
    ]) {
      const result = await executeShell(parseInvocation(args), cwd);
      expect(result.ok).toBeFalse();
      expect(result.error?.code).toBe(args[0] === "wipe" ? "invalid_input" : "invalid_args");
      expect(existsSync(database)).toBeTrue();
    }
  });

  test("dispatches events prune command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["events", "prune", "--dry-run"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("events.prune");
    const data = result.data as { dryRun: boolean };
    expect(data.dryRun).toBeTrue();
  });

  test("rejects removed serve command as unknown_command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["serve", "--json"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("unknown_command");
  });

  test("rejects removed suggest command as unknown_command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["suggest", "--json"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("unknown_command");
    const data = result.data as { supportedCommands: string[] };
    expect(data.supportedCommands).not.toContain("suggest");
  });

  test("rejects removed --daemon flag as unknown_command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["--daemon", "session", "--json"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("unknown_command");
    expect((result.data as { command: string }).command).toBe("--daemon");
  });

  test("rejects removed --compat flag as unknown_command", async (): Promise<void> => {
    const workspace = createWorkspace();
    const parsed = parseInvocation(["--compat", "legacy-sync-command-ids", "sync", "status", "--json"], { stdoutIsTTY: false });

    const result = await executeShell(parsed, workspace);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("unknown_command");
    expect((result.data as { command: string }).command).toBe("--compat");
  });

  test("adds machine-readable diagnostics for nested cwd", async (): Promise<void> => {
    const workspace = createWorkspace();
    initGitRepository(workspace);
    const nestedCwd = join(workspace, "pkg", "tools", "cli");
    mkdirSync(nestedCwd, { recursive: true });
    const storagePaths = resolveStoragePaths(nestedCwd);

    const result = await executeShell(parseInvocation(["init", "--toon"], { stdoutIsTTY: false }), nestedCwd);

    expect(result.ok).toBeTrue();
    const data = result.data as {
      invocationCwd: string;
      storageMode: string;
      repoCommonDir: string | null;
      worktreeRoot: string;
      sharedStorageRoot: string;
      databaseFile: string;
      legacyStateDetected: boolean;
      recoveryRequired: boolean;
    };
    const meta = result.meta as {
      storageRootDiagnostics?: {
        invocationCwd: string;
        storageMode: string;
        repoCommonDir: string | null;
        worktreeRoot: string;
        sharedStorageRoot: string;
        databaseFile: string;
        legacyStateDetected: boolean;
        recoveryRequired: boolean;
        recoveryStatus: string;
        legacyDatabaseFiles: string[];
        trackedStorageFiles: string[];
        operatorAction: string;
        warnings: Array<{ code: string }>;
        errors: unknown[];
      };
    };

    expect(data.invocationCwd).toBe(nestedCwd);
    expect(data.storageMode).toBe("git_common_dir");
    expect(data.repoCommonDir).toBe(storagePaths.repoCommonDir);
    expect(data.worktreeRoot).toBe(storagePaths.worktreeRoot);
    expect(data.sharedStorageRoot).toBe(storagePaths.sharedStorageRoot);
    expect(data.databaseFile).toBe(storagePaths.databaseFile);
    expect(data.legacyStateDetected).toBeFalse();
    expect(data.recoveryRequired).toBeFalse();

    expect(meta.storageRootDiagnostics?.invocationCwd).toBe(nestedCwd);
    expect(meta.storageRootDiagnostics?.storageMode).toBe("git_common_dir");
    expect(meta.storageRootDiagnostics?.repoCommonDir).toBe(storagePaths.repoCommonDir);
    expect(meta.storageRootDiagnostics?.worktreeRoot).toBe(storagePaths.worktreeRoot);
    expect(meta.storageRootDiagnostics?.sharedStorageRoot).toBe(storagePaths.sharedStorageRoot);
    expect(meta.storageRootDiagnostics?.databaseFile).toBe(storagePaths.databaseFile);
    expect(meta.storageRootDiagnostics?.legacyStateDetected).toBeFalse();
    expect(meta.storageRootDiagnostics?.recoveryRequired).toBeFalse();
    expect(meta.storageRootDiagnostics?.recoveryStatus).toBe("no_legacy_state");
    expect(meta.storageRootDiagnostics?.legacyDatabaseFiles).toEqual([]);
    expect(meta.storageRootDiagnostics?.trackedStorageFiles).toEqual([]);
    expect(meta.storageRootDiagnostics?.operatorAction).toBe("No legacy worktree-local database detected.");
    expect(meta.storageRootDiagnostics?.warnings.map((warning) => warning.code)).toEqual(["storage_root_diverged_from_cwd"]);
    expect(meta.storageRootDiagnostics?.errors).toEqual([]);
  });

  test("surfaces machine-readable tracked storage mismatch data", async (): Promise<void> => {
    const workspace = realpathSync(createWorkspace());
    createCommittedGitRepository(workspace);
    mkdirSync(join(workspace, ".trekoon"), { recursive: true });
    const trackedFile = join(workspace, ".trekoon", "tracked.txt");
    writeFileSync(trackedFile, "tracked state\n", "utf8");
    execFileSync("git", ["add", "-f", trackedFile], { cwd: workspace, stdio: "ignore" });

    const result = await executeShell(parseInvocation(["init", "--toon"], { stdoutIsTTY: false }), workspace);
    const storagePaths = resolveStoragePaths(workspace);

    expect(result.ok).toBeFalse();
    expect(result.command).toBe("init");
    expect(result.error?.code).toBe("tracked_ignored_mismatch");
    const data = result.data as {
      status: string;
      legacyDatabaseFiles: string[];
      trackedStorageFiles: string[];
      operatorAction: string;
    };

    expect(data.status).toBe("tracked_ignored_mismatch");
    expect(data.legacyDatabaseFiles).toEqual([]);
    expect(data.trackedStorageFiles).toEqual([realpathSync(trackedFile)]);
    expect(data.operatorAction).toContain(`Tracked path(s): '${realpathSync(trackedFile)}'`);
    expect(data.operatorAction).toContain(
      `git -C '${realpathSync(workspace)}' rm --cached -- '.trekoon/tracked.txt'`,
    );

    const meta = result.meta as {
      storageRootDiagnostics?: {
        worktreeRoot: string;
        sharedStorageRoot: string;
        databaseFile: string;
        recoveryRequired: boolean;
        recoveryStatus: string;
        trackedStorageFiles: string[];
        operatorAction: string;
        warnings: Array<{ code: string }>;
      };
    };

    expect(meta.storageRootDiagnostics?.worktreeRoot).toBe(storagePaths.worktreeRoot);
    expect(meta.storageRootDiagnostics?.sharedStorageRoot).toBe(storagePaths.sharedStorageRoot);
    expect(meta.storageRootDiagnostics?.databaseFile).toBe(storagePaths.databaseFile);
    expect(meta.storageRootDiagnostics?.recoveryRequired).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryStatus).toBe("tracked_ignored_mismatch");
    expect(meta.storageRootDiagnostics?.trackedStorageFiles).toEqual([realpathSync(trackedFile)]);
    expect(meta.storageRootDiagnostics?.operatorAction).toContain(`Tracked path(s): '${realpathSync(trackedFile)}'`);
    expect(meta.storageRootDiagnostics?.operatorAction).toContain(
      `git -C '${realpathSync(workspace)}' rm --cached -- '.trekoon/tracked.txt'`,
    );
    expect(meta.storageRootDiagnostics?.warnings.map((warning) => warning.code)).toEqual([]);
  });

  test("help diagnostics do not create shared storage or import legacy state", async (): Promise<void> => {
    const workspace = createWorkspace();
    createCommittedGitRepository(workspace);
    const linkedWorktree = createWorkspace();

    execFileSync("git", ["worktree", "add", "-b", "shell-help-readonly", linkedWorktree, "HEAD"], {
      cwd: workspace,
      stdio: "ignore",
    });

    const legacyDatabaseFile = join(linkedWorktree, ".trekoon", "trekoon.db");
    mkdirSync(join(linkedWorktree, ".trekoon"), { recursive: true });
    writeFileSync(legacyDatabaseFile, "legacy shell state", "utf8");
    const sharedDatabaseFile = resolveStoragePaths(linkedWorktree).databaseFile;

    const result = await executeShell(parseInvocation(["--help", "--toon"], { stdoutIsTTY: false }), linkedWorktree);

    expect(result.ok).toBeTrue();
    const meta = result.meta as {
      storageRootDiagnostics?: {
        legacyStateDetected: boolean;
        recoveryRequired: boolean;
        recoveryStatus: string;
        legacyDatabaseFiles: string[];
      };
    };

    expect(meta.storageRootDiagnostics?.legacyStateDetected).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryRequired).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryStatus).toBe("legacy_state_detected");
    expect(meta.storageRootDiagnostics?.legacyDatabaseFiles).toEqual([realpathSync(legacyDatabaseFile)]);
    expect(existsSync(sharedDatabaseFile)).toBeFalse();
    expect(existsSync(`${legacyDatabaseFile}.pre-shared-import.bak`)).toBeFalse();
  });

  test("unknown command diagnostics stay read-only", async (): Promise<void> => {
    const workspace = createWorkspace();
    createCommittedGitRepository(workspace);
    const linkedWorktree = createWorkspace();

    execFileSync("git", ["worktree", "add", "-b", "shell-unknown-readonly", linkedWorktree, "HEAD"], {
      cwd: workspace,
      stdio: "ignore",
    });

    const legacyDatabaseFile = join(linkedWorktree, ".trekoon", "trekoon.db");
    mkdirSync(join(linkedWorktree, ".trekoon"), { recursive: true });
    writeFileSync(legacyDatabaseFile, "legacy shell state", "utf8");
    const sharedDatabaseFile = resolveStoragePaths(linkedWorktree).databaseFile;

    const result = await executeShell(parseInvocation(["unknown", "--toon"], { stdoutIsTTY: false }), linkedWorktree);

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("unknown_command");
    const meta = result.meta as {
      storageRootDiagnostics?: {
        legacyStateDetected: boolean;
        recoveryRequired: boolean;
        recoveryStatus: string;
      };
    };

    expect(meta.storageRootDiagnostics?.legacyStateDetected).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryRequired).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryStatus).toBe("legacy_state_detected");
    expect(existsSync(sharedDatabaseFile)).toBeFalse();
    expect(existsSync(`${legacyDatabaseFile}.pre-shared-import.bak`)).toBeFalse();
  });

  test("init fails fast with guidance when a legacy worktree database exists", async (): Promise<void> => {
    const workspace = createWorkspace();
    createCommittedGitRepository(workspace);
    const linkedWorktree = createWorkspace();

    execFileSync("git", ["worktree", "add", "-b", "shell-init-legacy-fail-fast", linkedWorktree, "HEAD"], {
      cwd: workspace,
      stdio: "ignore",
    });

    const legacyDatabaseFile = createLegacyDatabaseFile(linkedWorktree, "cli-legacy-fail-fast");
    const sharedDatabaseFile = resolveStoragePaths(linkedWorktree).databaseFile;

    const result = await executeShell(parseInvocation(["init", "--toon"], { stdoutIsTTY: false }), linkedWorktree);

    expect(result.ok).toBeFalse();
    expect(result.command).toBe("init");
    expect(result.error?.code).toBe("ambiguous_legacy_state");

    const data = result.data as {
      status: string;
      legacyDatabaseFiles: string[];
      trackedStorageFiles: string[];
      operatorAction: string;
    };
    const meta = result.meta as {
      storageRootDiagnostics?: {
        recoveryStatus: string;
        legacyStateDetected: boolean;
        recoveryRequired: boolean;
        legacyDatabaseFiles: string[];
        operatorAction: string;
      };
    };

    expect(data.status).toBe("legacy_state_detected");
    expect(data.legacyDatabaseFiles).toEqual([legacyDatabaseFile]);
    expect(data.trackedStorageFiles).toEqual([]);
    expect(data.operatorAction).toContain("no longer imports legacy worktree-local databases automatically");
    expect(data.operatorAction).toContain(legacyDatabaseFile);
    expect(data.operatorAction).toContain(sharedDatabaseFile);

    expect(meta.storageRootDiagnostics?.recoveryStatus).toBe("legacy_state_detected");
    expect(meta.storageRootDiagnostics?.legacyStateDetected).toBeTrue();
    expect(meta.storageRootDiagnostics?.recoveryRequired).toBeTrue();
    expect(meta.storageRootDiagnostics?.legacyDatabaseFiles).toEqual([legacyDatabaseFile]);
    expect(meta.storageRootDiagnostics?.operatorAction).toContain("no longer imports legacy worktree-local databases automatically");

    // Fail-fast must be read-only: no shared DB was created, no import ran.
    expect(existsSync(sharedDatabaseFile)).toBeFalse();
  });

  test("returns shared wipe scope data without parsing text", async (): Promise<void> => {
    const workspace = createWorkspace();
    createCommittedGitRepository(workspace);
    const linkedWorktree = createWorkspace();

    execFileSync("git", ["worktree", "add", "-b", "shell-wipe-scope", linkedWorktree, "HEAD"], {
      cwd: workspace,
      stdio: "ignore",
    });

    const result = await executeShell(parseInvocation(["wipe"], { stdoutIsTTY: false }), linkedWorktree);
    const sharedPaths = resolveStoragePaths(linkedWorktree);

    expect(result.ok).toBeFalse();
    expect(result.command).toBe("wipe");
    expect(result.error?.code).toBe("confirmation_required");
    expect(result.data).toEqual({
      confirmed: false,
      storageDir: sharedPaths.storageDir,
      worktreeRoot: sharedPaths.worktreeRoot,
      sharedStorageRoot: sharedPaths.sharedStorageRoot,
      repoScoped: true,
    });
  });
});
