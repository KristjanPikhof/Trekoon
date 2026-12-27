import {
  cpSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runSkills } from "../../src/commands/skills";
import { skillDigest } from "../../src/commands/skill-inventory";
import { CLI_VERSION } from "../../src/runtime/version";
import type { ToonEnvelope } from "../../src/runtime/command-types";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-skills-"));
  tempDirs.push(workspace);
  return workspace;
}

function isolatedEnv(home: string) {
  return {
    HOME: home, PATH: join(home, "bin"), XDG_STATE_HOME: "", TREKOON_ROLE_FILE: "",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  };
}

function runWithTestHome(cwd: string, args: string[], testHome = createWorkspace()): ToonEnvelope {
  const launcher = join(import.meta.dir, "../../bin/trekoon");
  const result = Bun.spawnSync([process.execPath, launcher, "--json", ...args], {
    cwd,
    env: isolatedEnv(testHome),
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as ToonEnvelope;
}

/** Resolve the bundled skill dir the same way the production code does. */
function bundledSkillDir(): string {
  return resolve(dirname(new URL(import.meta.url).pathname), "../../.agents/skills/trekoon");
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("skills command", (): void => {
  test("install copies bundled dir to local and reruns idempotently", async (): Promise<void> => {
    const cwd = createWorkspace();

    const first = await runSkills({
      cwd,
      mode: "json",
      args: ["install"],
    });

    expect(first.ok).toBeTrue();
    const firstData = first.data as {
      sourcePath: string;
      installedPath: string;
      installedDir: string;
      linked: boolean;
      linkPath: string | null;
      linkTarget: string | null;
    };

    expect(firstData.linked).toBeFalse();
    expect(firstData.linkPath).toBeNull();
    expect(firstData.linkTarget).toBeNull();

    // Installed dir should be a real directory, not a symlink.
    expect(lstatSync(firstData.installedDir).isDirectory()).toBeTrue();
    expect(lstatSync(firstData.installedDir).isSymbolicLink()).toBeFalse();

    // Copied contents should match the source.
    const sourceContents = readFileSync(firstData.sourcePath, "utf8");
    const installedContents = readFileSync(firstData.installedPath, "utf8");
    expect(installedContents).toBe(sourceContents);

    // Idempotent rerun should succeed without re-copying.
    const second = await runSkills({
      cwd,
      mode: "json",
      args: ["install"],
    });

    expect(second.ok).toBeTrue();
    const secondData = second.data as { installedPath: string; installedDir: string; linked: boolean };
    expect(secondData.installedPath).toBe(firstData.installedPath);
    expect(secondData.installedDir).toBe(firstData.installedDir);
    expect(secondData.linked).toBeFalse();
    expect(lstatSync(secondData.installedDir).isDirectory()).toBeTrue();
    expect(lstatSync(secondData.installedDir).isSymbolicLink()).toBeFalse();
  });

  test("installed skill maps chat requests to the right guides and lookup commands", () => {
    const cwd = createWorkspace();
    const { installedDir } = runWithTestHome(cwd, ["skills", "install"]).data as { installedDir: string };
    const skill = readFileSync(join(installedDir, "SKILL.md"), "utf8");
    const rows = skill.split("\n").filter(line => line.startsWith("| ")).map(line => line.split("|"));
    const route = (prompt: string) => rows.find(([, request]) => request?.includes(prompt))?.[2];
    expect(route("trekoon code-review")).toContain("(reference/code-review.md)");
    expect(route("review this branch")).toContain("(reference/code-review.md)");
    expect(route("Review this submission")).toContain("(reference/execution.md)");
    expect(route("trekoon <id> execute")).toContain("(reference/harness-primitives.md)");
    expect(route("trekoon <id> execute")).toContain("(reference/execution.md)");
    expect(route("recoveryRequired")).toContain("(reference/sync.md)");
    expect(route("analyze this")).toContain("session --item <id>");
    expect(route("What depends on this?")).toContain("dep reverse <id>");
    expect(route("trekoon brainstorm:")).toContain("(reference/brainstorming.md)");
    expect(route("trekoon plan <goal>")).toContain("(reference/planning.md)");
    expect(route("Add this to the current epic")).toContain("(reference/planning.md#extend-an-epic)");
    for (const prompt of ["trekoon create idea", "save what we discussed", "trekoon brainstorm idea", "Refine unplanned tasks"]) {
      expect(route(prompt)).toContain("(reference/ideas.md)");
    }
    expect(route("trekoon plan idea")).toContain("(reference/plan-ideas.md)");
    const reference = (file: string) => readFileSync(join(installedDir, "reference", file), "utf8");
    expect(reference("code-review.md")).toContain("(execution.md)");
    expect(reference("ideas.md")).toContain("(plan-ideas.md)");
    for (const [guide, ideas] of [["brainstorming.md", "ideas.md"], ["planning.md", "plan-ideas.md"]] as const) {
      expect(reference(guide)).toContain(`(${ideas})`);
      expect(reference(ideas)).toContain(`(${guide})`);
    }
  });

  test("install replaces legacy symlink with directory copy", async (): Promise<void> => {
    const cwd = createWorkspace();

    // Create a legacy symlink install (symlink era).
    const legacyDir = join(cwd, ".agents", "skills", "trekoon");
    mkdirSync(dirname(legacyDir), { recursive: true });
    symlinkSync(relative(dirname(legacyDir), bundledSkillDir()), legacyDir, "dir");

    expect(lstatSync(legacyDir).isSymbolicLink()).toBeTrue();

    const result = await runSkills({
      cwd,
      mode: "json",
      args: ["install"],
    });

    expect(result.ok).toBeTrue();

    // Should now be a real directory, not a symlink.
    expect(lstatSync(legacyDir).isDirectory()).toBeTrue();
    expect(lstatSync(legacyDir).isSymbolicLink()).toBeFalse();

    // Contents should match bundled source.
    const sourceContents = readFileSync(join(bundledSkillDir(), "SKILL.md"), "utf8");
    const installedContents = readFileSync(join(legacyDir, "SKILL.md"), "utf8");
    expect(installedContents).toBe(sourceContents);
  });

  test("install --link supports opencode, claude, codex, and pi destinations", async (): Promise<void> => {
    const cwd = createWorkspace();

    const opencodeResult = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "opencode"],
    });

    expect(opencodeResult.ok).toBeTrue();
    const opencodeData = opencodeResult.data as {
      installedDir: string;
      linked: boolean;
      linkPath: string;
      linkTarget: string;
    };
    expect(opencodeData.linked).toBeTrue();
    expect(opencodeData.linkPath).toBe(join(cwd, ".opencode", "skills", "trekoon"));
    expect(opencodeData.linkTarget).toBe(opencodeData.installedDir);
    expect(lstatSync(opencodeData.linkPath).isSymbolicLink()).toBeTrue();
    expect(realpathSync(opencodeData.linkPath)).toBe(realpathSync(opencodeData.installedDir));

    const claudeResult = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "claude"],
    });

    expect(claudeResult.ok).toBeTrue();
    const claudeData = claudeResult.data as {
      installedDir: string;
      linked: boolean;
      linkPath: string;
      linkTarget: string;
    };
    expect(claudeData.linked).toBeTrue();
    expect(claudeData.linkPath).toBe(join(cwd, ".claude", "skills", "trekoon"));
    expect(claudeData.linkTarget).toBe(claudeData.installedDir);
    expect(lstatSync(claudeData.linkPath).isSymbolicLink()).toBeTrue();
    expect(realpathSync(claudeData.linkPath)).toBe(realpathSync(claudeData.installedDir));

    const codexResult = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "codex"],
    });

    expect(codexResult.ok).toBeTrue();
    const codexData = codexResult.data as {
      installedDir: string;
      linked: boolean;
      linkPath: string;
      linkTarget: string;
    };
    expect(codexData.linked).toBeTrue();
    expect(codexData.linkPath).toBe(join(cwd, ".codex", "skills", "trekoon"));
    expect(codexData.linkTarget).toBe(codexData.installedDir);
    expect(lstatSync(codexData.linkPath).isSymbolicLink()).toBeTrue();
    expect(realpathSync(codexData.linkPath)).toBe(realpathSync(codexData.installedDir));

    const piResult = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "pi"],
    });

    expect(piResult.ok).toBeTrue();
    const piData = piResult.data as {
      installedDir: string;
      linked: boolean;
      linkPath: string;
      linkTarget: string;
    };
    expect(piData.linked).toBeTrue();
    expect(piData.linkPath).toBe(join(cwd, ".pi", "skills", "trekoon"));
    expect(piData.linkTarget).toBe(piData.installedDir);
    expect(lstatSync(piData.linkPath).isSymbolicLink()).toBeTrue();
    expect(realpathSync(piData.linkPath)).toBe(realpathSync(piData.installedDir));
  });

  test("install --link supports in-repo --to override and detects non-link conflicts", async (): Promise<void> => {
    const cwd = createWorkspace();
    const customRoot = join(cwd, "custom-editor", "skills");

    const linked = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "opencode", "--to", customRoot],
    });

    expect(linked.ok).toBeTrue();
    const linkedData = linked.data as {
      installedDir: string;
      linkPath: string;
      linkTarget: string;
      linked: boolean;
    };
    expect(linkedData.linked).toBeTrue();
    expect(linkedData.linkPath).toBe(join(customRoot, "trekoon"));
    expect(linkedData.linkTarget).toBe(linkedData.installedDir);
    expect(realpathSync(linkedData.linkPath)).toBe(realpathSync(linkedData.installedDir));

    // Non-link directory at link path should be replaced with symlink
    const replaceCwd = createWorkspace();
    const replacePath = join(replaceCwd, ".claude", "skills", "trekoon");
    mkdirSync(replacePath, { recursive: true });
    writeFileSync(join(replacePath, "SKILL.md"), "stale copy", "utf8");

    const replaced = await runSkills({
      cwd: replaceCwd,
      mode: "json",
      args: ["install", "--link", "--editor", "claude"],
    });

    expect(replaced.ok).toBeTrue();
    const replacedData = replaced.data as { linked: boolean; linkPath: string; installedDir: string };
    expect(replacedData.linked).toBeTrue();
    expect(replacedData.linkPath).toBe(replacePath);
    expect(lstatSync(replacePath).isSymbolicLink()).toBeTrue();
    expect(resolve(dirname(replacePath), readlinkSync(replacePath))).toBe(replacedData.installedDir);
  });

  test("install --link rejects outside-repo link targets by default", async (): Promise<void> => {
    const cwd = createWorkspace();
    const outsideRoot = mkdtempSync(join(tmpdir(), "trekoon-skills-outside-"));
    tempDirs.push(outsideRoot);

    const outsideAbsolute = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "opencode", "--to", outsideRoot],
    });

    expect(outsideAbsolute.ok).toBeFalse();
    expect(outsideAbsolute.error?.code).toBe("outside_repo_target");
    expect(outsideAbsolute.human).toContain("--allow-outside-repo");

    const outsideTraversal = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "opencode", "--to", "../outside-target"],
    });

    expect(outsideTraversal.ok).toBeFalse();
    expect(outsideTraversal.error?.code).toBe("outside_repo_target");
    const traversalData = outsideTraversal.data as {
      code: string;
      linkRoot: string;
      overrideFlag: string;
    };
    expect(traversalData.code).toBe("outside_repo_target");
    expect(traversalData.linkRoot).toBe(resolve(cwd, "../outside-target"));
    expect(traversalData.overrideFlag).toBe("--allow-outside-repo");
  });

  test("install --link enforces symlink boundary unless override is set", async (): Promise<void> => {
    const cwd = createWorkspace();
    const outsideRoot = mkdtempSync(join(tmpdir(), "trekoon-skills-outside-"));
    tempDirs.push(outsideRoot);

    const symlinkBridge = join(cwd, "bridge-outside");
    symlinkSync(outsideRoot, symlinkBridge, "dir");

    const blocked = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "claude", "--to", join(symlinkBridge, "skills")],
    });

    expect(blocked.ok).toBeFalse();
    expect(blocked.error?.code).toBe("outside_repo_target");
    const blockedData = blocked.data as {
      code: string;
      linkRoot: string;
      effectiveTargetRoot: string;
      repoRoot: string;
      overrideFlag: string;
    };
    expect(blockedData.code).toBe("outside_repo_target");
    expect(blockedData.linkRoot).toBe(join(symlinkBridge, "skills"));
    expect(blockedData.effectiveTargetRoot).toBe(realpathSync(outsideRoot));
    expect(blockedData.repoRoot).toBe(realpathSync(cwd));
    expect(blockedData.overrideFlag).toBe("--allow-outside-repo");

    const allowed = await runSkills({
      cwd,
      mode: "json",
      args: [
        "install",
        "--link",
        "--editor",
        "claude",
        "--to",
        join(symlinkBridge, "skills"),
        "--allow-outside-repo",
      ],
    });

    expect(allowed.ok).toBeTrue();
    const allowedData = allowed.data as {
      linked: boolean;
      linkPath: string;
      outsideRepoLink: boolean;
      outsideRepoOverrideUsed: boolean;
      outsideRepoOverrideFlag: string | null;
    };
    expect(allowed.human).toContain("WARNING: Linking outside repository root");
    expect(allowedData.linked).toBeTrue();
    expect(allowedData.linkPath).toBe(join(symlinkBridge, "skills", "trekoon"));
    expect(allowedData.outsideRepoLink).toBeTrue();
    expect(allowedData.outsideRepoOverrideUsed).toBeTrue();
    expect(allowedData.outsideRepoOverrideFlag).toBe("--allow-outside-repo");
  });

  test("install --global creates global anchor and editor symlinks", () => {
    const testHome = createWorkspace();
    const cwd = createWorkspace();
    const globalAnchorPath = join(testHome, ".agents", "skills", "trekoon");

    const result = runWithTestHome(cwd, ["skills", "install", "--global"], testHome);

    expect(result.ok).toBeTrue();
    const data = result.data as {
      global: boolean;
      globalAnchorPath: string;
      globalAnchorAction: string;
      editorLinks: Array<{
        editor: string;
        linkPath: string;
        linkTarget: string;
        action: string;
      }>;
    };

    expect(data.global).toBeTrue();
    expect(data.globalAnchorPath).toBe(globalAnchorPath);
    expect(data.globalAnchorAction).toBe("created");

    // Anchor should be a symlink to bundled dir.
    expect(lstatSync(globalAnchorPath).isSymbolicLink()).toBeTrue();
    expect(resolve(dirname(globalAnchorPath), readlinkSync(globalAnchorPath))).toBe(resolve(bundledSkillDir()));

    // All four editors should be linked.
    expect(data.editorLinks).toHaveLength(4);
    for (const link of data.editorLinks) {
      expect(link.action).toBe("created");
      expect(lstatSync(link.linkPath).isSymbolicLink()).toBeTrue();
      expect(resolve(dirname(link.linkPath), readlinkSync(link.linkPath))).toBe(resolve(globalAnchorPath));
    }

    // Idempotent rerun should report already_ok.
    const second = runWithTestHome(cwd, ["skills", "install", "--global"], testHome);

    expect(second.ok).toBeTrue();
    const secondData = second.data as {
      globalAnchorAction: string;
      editorLinks: Array<{ action: string }>;
    };
    expect(secondData.globalAnchorAction).toBe("already_ok");
    for (const link of secondData.editorLinks) {
      expect(link.action).toBe("already_ok");
    }
  });

  test("install --global with --editor limits to specified editor", () => {
    const testHome = createWorkspace();
    const cwd = createWorkspace();

    const result = runWithTestHome(cwd, ["skills", "install", "--global", "--editor", "claude"], testHome);

    expect(result.ok).toBeTrue();
    const data = result.data as {
      global: boolean;
      editorLinks: Array<{ editor: string; action: string }>;
    };

    expect(data.global).toBeTrue();
    expect(data.editorLinks).toHaveLength(1);
    expect(data.editorLinks[0]!.editor).toBe("claude");
    expect(data.editorLinks[0]!.action).toBe("created");
  });

  test("skills update probes and repairs all anchors and editor links", async (): Promise<void> => {
    const cwd = createWorkspace();

    // First install locally so we have a local anchor.
    const installResult = await runSkills({
      cwd,
      mode: "json",
      args: ["install"],
    });
    expect(installResult.ok).toBeTrue();

    // Create .claude config dir so update creates a local editor link.
    mkdirSync(join(cwd, ".claude"), { recursive: true });

    // Create .pi config dir with a legacy directory (non-symlink).
    const piLinkPath = join(cwd, ".pi", "skills", "trekoon");
    mkdirSync(piLinkPath, { recursive: true });
    writeFileSync(join(piLinkPath, "SKILL.md"), "not a symlink", "utf8");

    const updated = runWithTestHome(cwd, ["skills", "update"]);

    expect(updated.ok).toBeTrue();
    expect(updated.command).toBe("skills.update");

    const updatedData = updated.data as {
      sourceDir: string;
      entries: Array<{
        scope: string;
        label: string;
        path: string;
        linkPath?: string;
        expectedTarget: string;
        status: string;
        action: string;
        currentTarget: string | null;
      }>;
    };

    // Local anchor should be ok (already a correct directory copy from install).
    const localAnchor = updatedData.entries.find((e) => e.scope === "local" && e.label === "anchor");
    expect(localAnchor).toBeDefined();
    expect(localAnchor!.action).toBe("ok");
    expect(lstatSync(localAnchor!.path).isDirectory()).toBeTrue();
    expect(lstatSync(localAnchor!.path).isSymbolicLink()).toBeFalse();

    // Local claude editor link should be created (config dir exists, no prior link).
    const localClaude = updatedData.entries.find((e) => e.scope === "local" && e.label === "claude");
    expect(localClaude).toBeDefined();
    expect(localClaude!.action).toBe("created");
    expect(lstatSync(localClaude!.linkPath ?? localClaude!.path).isSymbolicLink()).toBeTrue();

    // Local pi editor link should be migrated from legacy directory.
    const localPi = updatedData.entries.find((e) => e.scope === "local" && e.label === "pi");
    expect(localPi).toBeDefined();
    expect(localPi!.status).toBe("legacy");
    expect(localPi!.action).toBe("migrated");
    expect(lstatSync(piLinkPath).isSymbolicLink()).toBeTrue();

    // Local opencode should be skipped (no .opencode config dir).
    const localOpencode = updatedData.entries.find((e) => e.scope === "local" && e.label === "opencode");
    expect(localOpencode).toBeDefined();
    expect(localOpencode!.action).toBe("skipped");
  });

  test("skills update skips not-installed entries without error", async (): Promise<void> => {
    const cwd = createWorkspace();

    // No prior install, no editor dirs — everything should be skipped.
    const updated = runWithTestHome(cwd, ["skills", "update"]);

    expect(updated.ok).toBeTrue();
    const updatedData = updated.data as {
      entries: Array<{ scope: string; label: string; action: string }>;
    };

    // Update should only report non-error maintenance actions for a fresh workspace.
    for (const entry of updatedData.entries) {
      expect(["ok", "skipped"]).toContain(entry.action);
    }
  });

  test("skills update migrates legacy local symlink to directory copy", async (): Promise<void> => {
    const cwd = createWorkspace();

    // Create a legacy anchor symlink (from the old symlink era).
    const anchorPath = join(cwd, ".agents", "skills", "trekoon");
    const wrongTarget = join(cwd, "wrong-target");
    mkdirSync(wrongTarget, { recursive: true });
    mkdirSync(dirname(anchorPath), { recursive: true });
    symlinkSync(relative(dirname(anchorPath), wrongTarget), anchorPath, "dir");

    expect(lstatSync(anchorPath).isSymbolicLink()).toBeTrue();

    const updated = runWithTestHome(cwd, ["skills", "update"]);

    expect(updated.ok).toBeTrue();
    const updatedData = updated.data as {
      entries: Array<{ scope: string; label: string; status: string; action: string }>;
    };

    const localAnchor = updatedData.entries.find((e) => e.scope === "local" && e.label === "anchor");
    expect(localAnchor).toBeDefined();
    expect(localAnchor!.status).toBe("legacy");
    expect(localAnchor!.action).toBe("migrated");

    // After migration, should be a real directory with correct contents.
    expect(lstatSync(anchorPath).isDirectory()).toBeTrue();
    expect(lstatSync(anchorPath).isSymbolicLink()).toBeFalse();
    const sourceContents = readFileSync(join(bundledSkillDir(), "SKILL.md"), "utf8");
    const installedContents = readFileSync(join(anchorPath, "SKILL.md"), "utf8");
    expect(installedContents).toBe(sourceContents);
  });

  test("trekoon update command smoke test via skills router", async (): Promise<void> => {
    const cwd = createWorkspace();

    const result = runWithTestHome(cwd, ["update"]);

    expect(result.ok).toBeTrue();
    expect(result.command).toBe("skills.update");

    const data = result.data as {
      sourceDir: string;
      entries: Array<{ scope: string; label: string; action: string }>;
    };

    expect(data.sourceDir).toBeTruthy();
    expect(data.entries.length).toBeGreaterThan(0);

    // Update should only report non-error maintenance actions for a fresh workspace.
    for (const entry of data.entries) {
      expect(["ok", "skipped"]).toContain(entry.action);
    }
  });

  test("returns deterministic machine errors for invalid args", async (): Promise<void> => {
    const cwd = createWorkspace();

    const missingSubcommand = await runSkills({ cwd, mode: "json", args: [] });
    expect(missingSubcommand.ok).toBeFalse();
    expect(missingSubcommand.error?.code).toBe("invalid_args");

    const missingEditorForLink = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link"],
    });
    expect(missingEditorForLink.ok).toBeFalse();
    expect(missingEditorForLink.error?.code).toBe("invalid_args");

    const unknownEditor = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "unknown"],
    });
    expect(unknownEditor.ok).toBeFalse();
    expect(unknownEditor.error?.code).toBe("invalid_input");
    const unknownEditorData = unknownEditor.data as {
      code: string;
      editor: string;
      allowedEditors: string[];
    };
    expect(unknownEditorData.code).toBe("invalid_input");
    expect(unknownEditorData.editor).toBe("unknown");
    expect(unknownEditorData.allowedEditors).toEqual(["opencode", "claude", "codex", "pi"]);

    const editorWithoutLink = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--editor", "claude"],
    });
    expect(editorWithoutLink.ok).toBeFalse();
    expect(editorWithoutLink.error?.code).toBe("invalid_input");

    const missingEditorValue = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor"],
    });
    expect(missingEditorValue.ok).toBeFalse();
    expect(missingEditorValue.error?.code).toBe("invalid_input");
    const missingEditorData = missingEditorValue.data as { code: string; option: string };
    expect(missingEditorData.code).toBe("invalid_input");
    expect(missingEditorData.option).toBe("editor");

    const missingToValue = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--link", "--editor", "claude", "--to"],
    });
    expect(missingToValue.ok).toBeFalse();
    expect(missingToValue.error?.code).toBe("invalid_input");
    const missingToData = missingToValue.data as { code: string; option: string };
    expect(missingToData.code).toBe("invalid_input");
    expect(missingToData.option).toBe("to");

    const outsideOverrideWithoutLink = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--allow-outside-repo"],
    });
    expect(outsideOverrideWithoutLink.ok).toBeFalse();
    expect(outsideOverrideWithoutLink.error?.code).toBe("invalid_input");

    const updateWithUnexpectedOption = await runSkills({
      cwd,
      mode: "json",
      args: ["update", "--editor", "opencode"],
    });
    expect(updateWithUnexpectedOption.ok).toBeFalse();
    expect(updateWithUnexpectedOption.error?.code).toBe("invalid_args");
  });

  test("returns deterministic errors for --global validation", async (): Promise<void> => {
    const cwd = createWorkspace();

    const globalWithTo = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--global", "--to", "/some/path"],
    });
    expect(globalWithTo.ok).toBeFalse();
    expect(globalWithTo.error?.code).toBe("invalid_input");

    const globalWithLink = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--global", "--link"],
    });
    expect(globalWithLink.ok).toBeFalse();
    expect(globalWithLink.error?.code).toBe("invalid_input");

    const globalWithAllowOutside = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "--global", "--allow-outside-repo"],
    });
    expect(globalWithAllowOutside.ok).toBeFalse();
    expect(globalWithAllowOutside.error?.code).toBe("invalid_input");

    // -g short flag should work the same as --global.
    const shortFlag = await runSkills({
      cwd,
      mode: "json",
      args: ["install", "-g", "--to", "/some/path"],
    });
    expect(shortFlag.ok).toBeFalse();
    expect(shortFlag.error?.code).toBe("invalid_input");
  });
});

describe("skills status", () => {
  const shared = ".agents/skills/trekoon";
  const major = Number(CLI_VERSION.split(".")[0]);
  const cli = "./node_modules/.bin/trekoon";
  const source = resolve(import.meta.dir, "../../src/index.ts");
  function workspace() {
    const home = realpathSync(createWorkspace());
    const cwd = realpathSync(createWorkspace());
    const env = isolatedEnv(home);
    mkdirSync(env.PATH);
    symlinkSync(Bun.which("git")!, join(env.PATH, "git"));
    function run(args = [source, "--json", "skills", "status"], directory = cwd, exitCode = 0) {
      const result = Bun.spawnSync([process.execPath, ...args], { cwd: directory, env });
      if (result.exitCode !== exitCode) throw new Error(result.stderr.toString() || result.stdout.toString());
      return (exitCode ? result.stderr : result.stdout).toString();
    }
    function status(directory = cwd): { detectedAgents: string[]; entries: Array<{path: string; scope: string}> } {
      return JSON.parse(run(undefined, directory)).data;
    }
    return { home, cwd, run, status, env, local: join(cwd, shared), global: join(home, shared) };
  }

  function link(path: string, target: string) {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(relative(dirname(path), target), path);
  }

  function receipt(root: string, baseline: string | null, paths: string[] = []) {
    writeFileSync(join(root, ".agents/skills/.trekoon.json"), JSON.stringify({
      version: 1, baseline, links: Object.fromEntries(paths.map(path => [relative(root, path), readlinkSync(path)])),
    }));
  }

  function skill(path: string, version: string, cliMajor = version.split(".")[0]) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "SKILL.md"), `---\nname: trekoon\nmetadata:\n  version: "${version}"\n  cli-major: "${cliMajor}"\n---\n`);
  }

  function snapshot(root: string) {
    return readdirSync(root, { recursive: true, encoding: "utf8" }).sort().map(path => {
      const stat = lstatSync(join(root, path));
      return [path, stat.mode, stat.mtimeMs, stat.size];
    });
  }

  test("scoped human, TOON and JSON reads leave HOME and the worktree untouched in and outside Git", () => {
    const { env, cwd, home, run, local, status } = workspace();
    env.TREKOON_ROLE_FILE = join(home, "scoped-role");
    const shell = resolve(import.meta.dir, "../../src/runtime/cli-shell.ts");
    for (const inRepo of [false, true]) {
      const directory = inRepo ? join(cwd, "nested") : cwd;
      if (inRepo) {
        expect(Bun.spawnSync(["git", "init", "-q"], { cwd, env }).exitCode).toBe(0);
        mkdirSync(directory);
        cpSync(bundledSkillDir(), local, { recursive: true });
      }
      const before = [snapshot(home), snapshot(cwd)];
      const human = run(["-e", `
        import { executeShell, parseInvocation, renderShellResult } from ${JSON.stringify(shell)};
        const input = parseInvocation(["skills","status"], { stdoutIsTTY: true });
        console.log(renderShellResult(await executeShell(input), input.mode));
      `], directory);
      expect(human).toContain(`Trekoon CLI ${CLI_VERSION}`);
      expect(human).toContain("Detected agents: none");
      expect(human).toContain(local);
      expect(run([source, "--toon", "skills", "status"], directory)).toContain("command: skills.status");
      expect(status(directory).entries).toContainEqual(expect.objectContaining({
        path: local, scope: "local", kind: inRepo ? "directory" : "missing",
      }));
      for (const arg of ["--unknown", "-g", "extra"]) {
        const error = JSON.parse(run([source, "--json", "skills", "status", arg], directory, 1));
        expect(error.error.code).toBe("invalid_args");
      }
      expect([snapshot(home), snapshot(cwd)]).toEqual(before);
    }
  });

  test("freshly built dist and src load the same bundled skill and package version", async () => {
    const { home, global, run } = workspace();
    const outdir = join(home, "package/dist");
    expect((await Bun.build({ entrypoints: [source], outdir, target: "bun" })).success).toBeTrue();
    cpSync(resolve(import.meta.dir, "../../package.json"), join(outdir, "package.json"));
    writeFileSync(join(home, "package.json"), '{"version":"0.0.1"}');
    const bundle = join(home, "package", shared);
    cpSync(bundledSkillDir(), bundle, { recursive: true });
    link(global, bundle);
    const data = JSON.parse(run([join(outdir, "index.js"), "--json", "skills", "status"])).data;
    expect(data.cliVersion).toBe(CLI_VERSION);
    expect(data.sourceDir).toBe(bundle);
    expect(data.entries[0]).toMatchObject({
      kind: "link", manager: "trekoon", inSync: true, status: "ok", version: CLI_VERSION,
      cliMajor: String(major), compatibility: "current", older: null, fixes: [],
    });
    rmSync(join(bundle, "SKILL.md"));
    const error = JSON.parse(run([join(outdir, "index.js"), "--json", "skills", "status"], home, 1));
    expect(error.error.code).toBe("missing_asset");
  });

  test("detects all six agents by configuration and by executable without running any", () => {
    const { home, status, env } = workspace();
    for (const path of [".agents", ".gemini/config"]) mkdirSync(join(home, path), { recursive: true });
    expect(status().detectedAgents).toEqual([]);
    const names = ["antigravity", "claude", "codex", "cursor", "opencode", "pi"];
    for (const cmd of ["agy", "claude", "codex", "cursor-agent", "opencode", "pi"]) {
      writeFileSync(join(env.PATH, cmd), '#!/bin/sh\necho invoked > "$HOME/invoked"\n', { mode: 0o755 });
    }
    expect(status().detectedAgents.sort()).toEqual(names);
    expect(readdirSync(home)).not.toContain("invoked");
    rmSync(env.PATH, { recursive: true });
    for (const dir of [".claude", ".codex", ".config/opencode", ".pi", ".cursor", ".gemini/antigravity"]) {
      mkdirSync(join(home, dir), { recursive: true });
    }
    expect(status().detectedAgents.sort()).toEqual(names);
    rmSync(join(home, ".gemini/antigravity"), { recursive: true });
    writeFileSync(join(home, ".gemini/config/config.json"), "{}");
    mkdirSync(join(home, ".pi/agent"));
    expect(status().detectedAgents.sort()).toEqual(names);
  });

  test("shows current and legacy Pi and Antigravity paths, with broken, stale, missing and conflicting links", () => {
    const { home, cwd, global, status } = workspace();
    const old = join(home, "old/bundle");
    skill(old, CLI_VERSION);
    link(global, old);
    const broken = join(home, ".pi/skills/trekoon");
    link(broken, join(home, "missing"));
    receipt(home, null, [global, broken]);
    mkdirSync(join(home, ".claude"));
    const extra = [
      ".pi/agent", ".gemini/antigravity", ".gemini/antigravity-cli", ".gemini", ".gemini/config",
    ].map(folder => join(home, folder, "skills/trekoon"));
    extra.push(join(cwd, ".agent/skills/trekoon"));
    for (const path of extra) link(path, old);
    const inventory = status().entries;
    expect(inventory.find(e => e.path === global)).toMatchObject({ status: "stale", manager: "trekoon" });
    expect(inventory.find(e => e.path === broken)).toMatchObject({ status: "broken", manager: "trekoon" });
    expect(inventory.find(e => e.path === join(home, ".claude/skills/trekoon"))).toMatchObject({
      status: "missing", manager: null, fixes: [],
    });
    for (const path of extra) {
      expect(inventory.find(e => e.path === path)).toMatchObject({ manager: "user", status: "conflict", fixes: [] });
    }
    rmSync(global);
    link(global, join(home, "other/node_modules/trekoon", shared));
    expect(status().entries[0]).toMatchObject({ status: "broken", manager: "user", fixes: [] });
  });

  test("unmarked identical copies stay user-managed and trimmed or edited references conflict with the baseline", () => {
    const { cwd, local, status } = workspace();
    cpSync(bundledSkillDir(), local, { recursive: true });
    writeFileSync(join(local, ".DS_Store"), "metadata");
    expect(status().entries[1]).toMatchObject({ manager: "user", status: "conflict", inSync: true });
    const claude = join(cwd, ".claude/skills/trekoon");
    link(claude, local);
    receipt(cwd, skillDigest(local), [claude]);
    expect(status().entries[1]).toMatchObject({ manager: "trekoon", status: "ok", inSync: true, modified: false });
    const reference = join(local, "reference/execution.md");
    for (const change of [
      () => writeFileSync(reference, "my edits"),
      () => rmSync(reference),
      () => { rmSync(reference); link(reference, join(bundledSkillDir(), "reference/execution.md")); },
      () => mkdirSync(join(local, "extra")),
    ]) {
      change();
      const entries = status().entries;
      expect(entries[1]).toMatchObject({ status: "conflict", inSync: false, modified: true, compatibility: "current", fixes: [] });
      expect(entries[2]).toMatchObject({ manager: "trekoon", fixes: [] });
      rmSync(local, { recursive: true });
      cpSync(bundledSkillDir(), local, { recursive: true });
    }
  });

  test("does not mistake HOME for a second installation or follow links inside a skill", () => {
    const { home, cwd, global, local, status, env } = workspace();
    link(global, bundledSkillDir());
    expect(status(home).entries.map(e => e.scope)).toEqual(["global"]);
    skill(local, CLI_VERSION);
    link(join(local, "reference"), home);
    const before = skillDigest(local);
    writeFileSync(join(home, "unrelated"), "changed");
    expect(skillDigest(local)).toBe(before);
    rmSync(join(local, "SKILL.md"));
    link(join(local, "SKILL.md"), join(global, "SKILL.md"));
    expect(status().entries[1]).toMatchObject({ status: "broken", version: null });
    env.HOME = join(cwd, "absent");
    expect(status().entries[0]).toMatchObject({ kind: "missing" });
    expect(readdirSync(cwd)).not.toContain("absent");
  });

  test("invalid ownership metadata fails safely without disclosing file contents", () => {
    const { cwd, run, home } = workspace();
    mkdirSync(join(home, ".agents/skills"), { recursive: true });
    for (const [file, text] of [
      [join(home, ".agents/skills/.trekoon.json"), '{"version":1,"baseline":"secret-value","links":[]}'],
      [join(home, ".agents/.skill-lock.json"), '{"skills":{"trekoon":"secret-value"}}'],
      [join(cwd, "skills-lock.json"), '{"secret-value":'],
    ] as const) {
      writeFileSync(file, text);
      const error = JSON.parse(run(undefined, cwd, 1)).error;
      expect(error.code).toBe("inspection_failed");
      expect(error.message).toContain(file);
      expect(error.message).not.toContain("secret-value");
      rmSync(file);
    }
  });

  test("skills.sh locks take precedence in their scope and leave independent directories user-managed", () => {
    const { home, global, local, status, env } = workspace();
    link(global, bundledSkillDir());
    receipt(home, null, [global]);
    const claude = join(home, ".claude/skills/trekoon");
    link(claude, global);
    skill(join(home, ".cursor/skills/trekoon"), CLI_VERSION);
    env.XDG_STATE_HOME = join(home, "state");
    mkdirSync(join(env.XDG_STATE_HOME, "skills"), { recursive: true });
    writeFileSync(join(env.XDG_STATE_HOME, "skills/.skill-lock.json"), '{"version":3,"skills":{"trekoon":{}}}');
    writeFileSync(join(home, ".agents/.skill-lock.json"), '{"version":3,"skills":{}}');
    skill(local, CLI_VERSION);
    const entries = status().entries;
    expect(entries.find(e => e.path === global)).toMatchObject({ manager: "skills.sh" });
    expect(entries.find(e => e.path === claude)).toMatchObject({ manager: "skills.sh" });
    expect(entries.find(e => e.path.includes(".cursor"))).toMatchObject({ manager: "user" });
    expect(entries.find(e => e.path === local)).toMatchObject({ manager: "user" });
  });

  for (const [version, compatibility, older] of [
    [`${major}.0.0`, "compatible", "skill"], [`${major - 1}.99.0`, "incompatible", "skill"],
    [`${major}.100.0`, "compatible", "cli"], [`${major + 1}.0.0`, "incompatible", "cli"],
  ] as const) {
    test(`${compatibility} older ${older} (${version}) uses owner- and scope-specific fixes`, () => {
      const { home, cwd, global, local, status } = workspace();
      const target = join(home, "older-bundle");
      skill(target, version);
      link(global, target);
      receipt(home, null, [global]);
      skill(local, version);
      receipt(cwd, skillDigest(local));
      for (const manager of ["trekoon", "skills.sh"]) {
        if (manager === "skills.sh") {
          writeFileSync(join(home, ".agents/.skill-lock.json"), '{"version":3,"skills":{"trekoon":{"skillFolderHash":"x"}}}');
          writeFileSync(join(cwd, "skills-lock.json"), '{"version":2,"skills":{"trekoon":{"computedHash":"x"}}}');
        }
        const entries = status().entries;
        const globalFix = manager === "trekoon" ? "trekoon skills update" : "npx skills update -g trekoon";
        const localFix = manager === "trekoon" ? `${cli} skills update --local` : "npx skills update -p trekoon";
        expect(entries[0]).toMatchObject({
          manager, version, compatibility, older, fixes: [older === "cli" ? "bun add -g trekoon" : globalFix, "trekoon skills status"],
        });
        expect(entries[1]).toMatchObject({
          manager, version, compatibility, older, fixes: [older === "cli" ? "bun add -d trekoon" : localFix, `${cli} skills status`],
        });
      }
    });
  }

  test("invalid or absent frontmatter is unknown even with a version in the body", () => {
    const { local, status } = workspace();
    skill(local, "invalid");
    expect(status().entries[1]).toMatchObject({ compatibility: "unknown", older: null, fixes: [] });
    writeFileSync(join(local, "SKILL.md"), `body\n---\nmetadata:\n  version: "${CLI_VERSION}"\n  cli-major: "${major}"\n---\n`);
    expect(status().entries[1]).toMatchObject({ compatibility: "unknown", version: null, older: null });
    skill(local, CLI_VERSION, String(major - 1));
    expect(status().entries[1]).toMatchObject({ compatibility: "incompatible", older: null });
  });
});
