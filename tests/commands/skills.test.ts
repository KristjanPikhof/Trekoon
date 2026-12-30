import {
  chmodSync,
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

import { parseArgs } from "../../src/commands/arg-parser";
import { runSkills, SKILLS_USAGE } from "../../src/commands/skills";
import { planScope, applyPlan } from "../../src/commands/skill-install";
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

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

const shared = ".agents/skills/trekoon";
const source = resolve(import.meta.dir, "../../src/index.ts");
function bundledSkillDir(): string {
  return resolve(import.meta.dir, "../..", shared);
}

async function buildTestCli(pkg: string) {
  const outdir = join(pkg, "dist");
  const bundle = join(pkg, shared);
  const build = await Bun.build({ entrypoints: [source], outdir, target: "bun" });
  expect(build.success).toBeTrue();
  cpSync(resolve(import.meta.dir, "../../package.json"), join(outdir, "package.json"));
  cpSync(bundledSkillDir(), bundle, { recursive: true });
  return { bundle, cli: [join(outdir, "index.js"), "--json", "skills"] };
}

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
    for (const prompt of ["`trekoon code-review`", "trekoon code-review: <scope>", "review this branch"]) {
      expect(route(prompt)).toContain("(reference/code-review.md)");
      expect(route(prompt)).not.toContain("review-loop.md");
    }
    const fix = route("trekoon code-review and fix findings");
    expect(fix).toContain("(reference/code-review.md)");
    expect(fix).toContain("(reference/review-loop.md)");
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
    const review = reference("code-review.md");
    expect(review).toContain("(execution.md)");
    expect(review).toContain("(review-loop.md)");
    expect(reference("review-loop.md")).toContain("(code-review.md)");
    expect(reference("execution.md")).toContain("(code-review.md)");
    for (const area of ["intent", "correctness", "engineering", "reliability", "quality", "integration"]) {
      const file = `reviews/${area}.md`;
      expect(review).toContain(`(${file})`);
      expect(reference(file).trim()).not.toBeEmpty();
    }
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
    symlinkSync(relative(realpathSync(dirname(legacyDir)), bundledSkillDir()), legacyDir, "dir");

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

  test("explicit local links support all six destinations alongside a global install", () => {
    const { cwd, home, global, local } = workspace();
    const editors = ["opencode", "claude", "codex", "pi", "antigravity", "cursor"];
    runWithTestHome(cwd, ["skills", "install", "--all", "-g"], home);
    const before = skillDigest(home);
    for (const editor of editors) {
      const result = runWithTestHome(cwd, ["skills", "install", "--link", "--editor", editor], home);
      const path = join(cwd, editor === "antigravity" ? ".agent" : `.${editor}`, "skills/trekoon");
      expect(result.data).toMatchObject({ installedDir: local, linked: true, linkPath: path, linkTarget: local });
      expect(lstatSync(path).isSymbolicLink()).toBeTrue();
      expect(realpathSync(path)).toBe(local);
    }
    const updated = runWithTestHome(cwd, ["skills", "update", "--local"], home);
    expect((updated.data as { entries: unknown[] }).entries).toHaveLength(7);
    expect(skillDigest(home)).toBe(before);
    expect(realpathSync(global)).toBe(bundledSkillDir());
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

    // A user directory must stop the install before it creates an anchor.
    const replaceCwd = createWorkspace();
    const replacePath = join(replaceCwd, ".claude", "skills", "trekoon");
    mkdirSync(replacePath, { recursive: true });
    writeFileSync(join(replacePath, "SKILL.md"), "stale copy", "utf8");

    const replaced = await runSkills({
      cwd: replaceCwd,
      mode: "json",
      args: ["install", "--link", "--editor", "claude"],
    });

    expect(replaced.ok).toBeFalse();
    expect(replaced.error?.code).toBe("skill_conflict");
    expect(replaced.human).toContain("user-managed");
    expect(replaced.data).toMatchObject({ manager: "user", path: replacePath, kind: "directory" });
    expect(readFileSync(join(replacePath, "SKILL.md"), "utf8")).toBe("stale copy");
    expect(readdirSync(replaceCwd)).toEqual([".claude"]);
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

  test("install --global detects Claude and Codex and only creates the required Claude link", () => {
    const testHome = realpathSync(createWorkspace());
    mkdirSync(join(testHome, ".claude"));
    mkdirSync(join(testHome, ".codex"));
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

    expect(data.editorLinks.map(link => link.editor)).toEqual(["claude"]);
    expect(readdirSync(testHome).sort()).toEqual([".agents", ".claude", ".codex"]);
    expect(readdirSync(join(testHome, ".codex"))).toEqual([]);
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

  test("update repairs recorded links, skips unselected agents and preserves unrelated skills", () => {
    const { cwd, home, local } = workspace();
    const claude = join(cwd, ".claude/skills/trekoon");
    const cursor = join(cwd, ".cursor/skills/trekoon");
    runWithTestHome(cwd, ["skills", "install", "--link", "--editor", "claude", "--editor", "cursor"], home);
    rmSync(claude);
    mkdirSync(join(cwd, ".opencode"));
    const pi = join(cwd, ".pi/skills/trekoon");
    mkdirSync(pi, { recursive: true });
    writeFileSync(join(pi, "SKILL.md"), "personal");
    const updated = runWithTestHome(cwd, ["skills", "update"], home);
    expect(updated.command).toBe("skills.update");
    const { entries } = updated.data as { entries: Array<{ path: string; action: string }> };
    expect(entries.find(e => e.path === local)?.action).toBe("ok");
    expect(entries.find(e => e.path === claude)?.action).toBe("created");
    expect(entries.find(e => e.path === cursor)?.action).toBe("ok");
    expect(entries.find(e => e.path === pi)?.action).toBe("skipped");
    expect(realpathSync(claude)).toBe(local);
    expect(readFileSync(join(pi, "SKILL.md"), "utf8")).toBe("personal");
    expect(readdirSync(join(cwd, ".opencode"))).toEqual([]);
    expect(readdirSync(home)).toEqual(["bin"]);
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
    const oldTarget = join(cwd, "node_modules/trekoon", shared);
    mkdirSync(dirname(anchorPath), { recursive: true });
    symlinkSync(relative(dirname(anchorPath), oldTarget), anchorPath, "dir");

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
    expect(unknownEditorData.allowedEditors).toEqual(["opencode", "claude", "codex", "pi", "antigravity", "cursor"]);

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

describe("safe skill installation and updates", () => {
  const editors = ["opencode", "claude", "codex", "pi", "antigravity", "cursor"];
  const claude = ".claude/skills/trekoon";
  const antigravity = ".gemini/config/skills/trekoon";
  const receiptPath = ".agents/skills/.trekoon.json";

  test("repeated --editor retains every value and keeps the original last-value accessor", () => {
    const parsed = parseArgs(["install", "--editor", "claude", "--editor", "cursor"]);
    expect(parsed.optionValues.get("editor")).toEqual(["claude", "cursor"]);
    expect(parsed.options.get("editor")).toBe("cursor");
  });

  test("rejects unknown, empty, conflicting and malformed flags before writing, with current usage", async () => {
    const { cwd, home, run } = workspace();
    const before = [skillDigest(cwd), skillDigest(home)];
    for (const bad of [
      ["install", "-g", "--typo"], ["install", "--g"], ["install", "--global", "oops"], ["install", "--all"],
      ["install", "--global", "--all", "--editor", "claude"], ["install", "--global", "--local"],
      ["install", "--editor", "-g"], ["install", "-g", "--editor", "BAD", "--editor", "pi"],
      ["install", "--link", "--editor", "--editor", "pi"], ["install", "--link", "--editor", "pi", "--to", "-g"],
      ["install", "--link", "--editor", "pi", "--to", "a", "--to", "b"],
      ["install", "--link", "--editor", "pi", "--editor", "cursor", "--to", "both"],
      ["install", "--link", "false"], ["install", "--allow-outside-repo"], ["update", "--global"],
      ["update", "--local", "maybe"], ["update", "--local", "--local"], ["update", "--unknown"],
    ]) {
      const result = await runSkills({ mode: "human", cwd, args: bad });
      expect(result.ok).toBeFalse();
      expect(result.human).toContain(SKILLS_USAGE);
    }
    expect(SKILLS_USAGE).toContain("update [--local]");
    expect(SKILLS_USAGE).toContain("--all");
    for (const editor of editors) expect(SKILLS_USAGE).toContain(editor);
    const error = JSON.parse(run([source, "--json", "update", "--oops"], cwd, 1));
    expect(error.error.message).toContain("Unknown option");
    expect([skillDigest(cwd), skillDigest(home)]).toEqual(before);
  });

  test("no detected agents means just the global anchor, no new project links on update", () => {
    const { cwd, home, global } = workspace();
    const result = runWithTestHome(cwd, ["skills", "install", "-g"], home);
    expect(result.data).toMatchObject({ selectedAgents: [], editorLinks: [] });
    expect(realpathSync(global)).toBe(bundledSkillDir());
    expect(readdirSync(home).sort()).toEqual([".agents", "bin"]);
    for (const dir of [".claude", ".opencode"]) mkdirSync(join(cwd, dir));
    mkdirSync(join(home, ".claude"));
    const before = [skillDigest(home), skillDigest(cwd)];
    runWithTestHome(cwd, ["skills", "update"], home);
    expect([skillDigest(home), skillDigest(cwd)]).toEqual(before);
  });

  test("detected Antigravity, explicit selection and --all only add necessary global links", () => {
    for (const [args, selectedAgents, linked] of [
      [[], ["antigravity"], ["antigravity"]],
      [["--editor", "claude", "--editor", "cursor", "--editor", "claude"], ["claude", "cursor"], ["claude"]],
      [editors.flatMap(name => ["--editor", name]), editors, ["claude", "antigravity"]],
      [["--all"], editors, ["claude", "antigravity"]],
    ] as const) {
      const { home, cwd, env, run, global } = workspace();
      writeFileSync(join(env.PATH, "agy"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      const result = JSON.parse(run([source, "--json", "skills", "install", "-g", ...args]));
      expect(result.data.selectedAgents).toEqual(selectedAgents);
      expect(result.data.editorLinks.map((e: {editor: string}) => e.editor)).toEqual(linked);
      const record = JSON.parse(readFileSync(join(home, receiptPath), "utf8"));
      expect(Object.keys(record.links)).toEqual([shared, ...linked.map(name => name === "claude" ? claude : antigravity)]);
      for (const path of Object.keys(record.links)) {
        const file = join(home, path);
        expect(record.links[path]).toBe(readlinkSync(file));
        expect(resolve(dirname(file), readlinkSync(file))).toBe(path === shared ? bundledSkillDir() : global);
      }
      for (const dir of [".pi", ".config", ".cursor", ".codex"]) expect(readdirSync(home)).not.toContain(dir);
      expect(readdirSync(cwd)).toEqual([]);
    }
  });

  test("user-managed copies, files and unrelated links survive install and update", async () => {
    for (const kind of ["directory", "file", "link", "broken"]) {
      const { cwd, local } = workspace();
      mkdirSync(dirname(local), { recursive: true });
      if (kind === "directory") cpSync(bundledSkillDir(), local, { recursive: true });
      if (kind === "file") writeFileSync(local, "personal");
      if (kind === "link" || kind === "broken") {
        const other = join(cwd, "other");
        if (kind === "link") mkdirSync(other);
        link(local, other);
      }
      const before = skillDigest(cwd);
      for (const args of [["install"], ["update", "--local"]]) {
        const result = await runSkills({ cwd, mode: "human", args });
        expect(result.ok).toBeFalse();
        expect(result.error?.code).toBe("skill_conflict");
        expect(result.human).toContain("user-managed");
        expect(result.data).toMatchObject({ manager: "user", path: local });
        expect(skillDigest(cwd)).toBe(before);
      }
    }
  });

  test("skills.sh locks win over managed receipts in both scopes and prevent partial updates", () => {
    for (const scope of ["local", "global"]) {
      const { cwd, home, run } = workspace();
      const flags = scope === "global" ? ["-g", "--all"] : ["--link", "--editor", "claude"];
      run([source, "--json", "skills", "install", ...flags]);
      const lock = scope === "global" ? join(home, ".agents/.skill-lock.json") : join(cwd, "skills-lock.json");
      writeFileSync(lock, JSON.stringify({ skills: { trekoon: { source: "other/trekoon" } } }));
      const before = [skillDigest(home), skillDigest(cwd)];
      for (const args of [["install", ...flags], ["update"]]) {
        const err = JSON.parse(run([source, "--json", "skills", ...args], cwd, 1));
        expect(err.data).toMatchObject({ code: "skill_conflict", manager: "skills.sh" });
        expect(err.error.message).toContain("skills.sh");
        expect([skillDigest(home), skillDigest(cwd)]).toEqual(before);
      }
    }
  });

  test("preflight leaves both scopes untouched on selected destination conflicts and repointed links", () => {
    const { cwd, home, run } = workspace();
    const collision = join(home, antigravity);
    mkdirSync(collision, { recursive: true });
    writeFileSync(join(collision, "SKILL.md"), "personal");
    const before = skillDigest(home);
    const err = JSON.parse(run([source, "--json", "skills", "install", "-g", "--all"], cwd, 1));
    expect(err.data).toMatchObject({ manager: "user", path: collision, kind: "directory" });
    expect(skillDigest(home)).toBe(before);
    run([source, "--json", "skills", "install", "-g", "--editor", "claude"]);
    run([source, "--json", "skills", "install", "--link", "--editor", "claude"]);
    rmSync(join(home, claude));
    rmSync(join(cwd, claude));
    link(join(cwd, claude), join(cwd, "user/node_modules/trekoon", shared));
    const prior = [skillDigest(home), skillDigest(cwd)];
    const failure = JSON.parse(run([source, "--json", "update"], cwd, 1));
    expect(failure.data).toMatchObject({ path: join(cwd, claude), kind: "link", manager: "user" });
    expect([skillDigest(home), skillDigest(cwd)]).toEqual(prior);
  });

  test("local SKILL.md and reference edits, deletions and additions block install and update", async () => {
    for (const path of ["SKILL.md", "reference/execution.md", "extra.md", "reference/deleted.md"]) {
      const { cwd, local } = workspace();
      expect((await runSkills({ cwd, mode: "json", args: ["install"] })).ok).toBeTrue();
      if (path === "reference/deleted.md") rmSync(join(local, "reference/planning.md"));
      else writeFileSync(join(local, path), "my edits");
      const before = skillDigest(cwd);
      for (const args of [["install"], ["update", "--local"]]) {
        const result = await runSkills({ cwd, mode: "human", args });
        expect(result.ok).toBeFalse();
        expect(result.human).toContain("local edits");
        expect(result.data).toMatchObject({ code: "skill_conflict", manager: "trekoon", modified: true });
        expect(skillDigest(cwd)).toBe(before);
      }
    }
  });

  test("edits and paths that appear after inspection survive installation", () => {
    const { cwd, local } = workspace();
    const digest = skillDigest(bundledSkillDir());
    const options = { global: false, editors: [], to: undefined, allowOutside: false };
    const plan = planScope(cwd, "local", digest, options, cwd);
    mkdirSync(local, { recursive: true });
    expect(() => applyPlan(plan, digest)).toThrow("changed during setup");
    expect(readdirSync(local)).toEqual([]);

    cpSync(bundledSkillDir(), local, { recursive: true });
    const guide = join(local, "reference/planning.md");
    writeFileSync(guide, "older bundled guide");
    receipt(cwd, skillDigest(local));
    const refresh = planScope(cwd, "local", digest, null, cwd);
    expect(refresh.anchor.action).toBe("repointed");
    writeFileSync(guide, "my late edit");
    const before = skillDigest(cwd);
    expect(() => applyPlan(refresh, digest)).toThrow("changed during setup");
    expect(skillDigest(cwd)).toBe(before);
    expect(readFileSync(guide, "utf8")).toBe("my late edit");
  });

  test("a guide-only release refreshes the managed tree on install and update, ignoring .DS_Store", async () => {
    const { run, local, cwd, home } = workspace();
    const { cli, bundle } = await buildTestCli(realpathSync(createWorkspace()));
    run([...cli, "install"]);
    const header = readFileSync(join(local, "SKILL.md"), "utf8");
    const before = skillDigest(home);
    for (const args of [["install"], ["update", "--local"]]) {
      writeFileSync(join(local, ".DS_Store"), "metadata");
      const guide = "reference/planning.md";
      writeFileSync(join(bundle, guide), `changed for ${args[0]}`);
      run([...cli, ...args]);
      expect(readFileSync(join(local, guide), "utf8")).toBe(`changed for ${args[0]}`);
      expect(readFileSync(join(local, "SKILL.md"), "utf8")).toBe(header);
      expect(skillDigest(local)).toBe(skillDigest(bundle));
      expect(JSON.parse(readFileSync(join(cwd, receiptPath), "utf8")).baseline).toBe(skillDigest(bundle));
      expect(skillDigest(home)).toBe(before);
    }
  });

  for (const scenario of ["selective reinstall", "broken legacy anchor update"]) {
    test(`first receipt preserves existing Trekoon links during ${scenario}`, () => {
      const { home, global, run, status } = workspace();
      const selected = join(home, claude);
      const oldPi = ".pi/skills/trekoon";
      const foreign = join(home, antigravity);
      const broken = scenario === "broken legacy anchor update";
      link(global, broken ? join(home, "old/node_modules/trekoon", shared) : bundledSkillDir());
      link(selected, global);
      link(join(home, oldPi), global);
      link(foreign, join(home, "personal"));
      const userTarget = readlinkSync(foreign);
      const cli = [source, "--json", "skills"];
      const args = broken ? ["update"] : ["install", "-g", "--editor", "cursor"];
      const first = JSON.parse(run([...cli, ...args]));
      if (!broken) expect(first.data.editorLinks).toEqual([]);
      const receipt = JSON.parse(readFileSync(join(home, receiptPath), "utf8"));
      expect(Object.keys(receipt.links).sort()).toEqual([shared, claude, oldPi].sort());
      expect(status().entries.find(entry => entry.path === selected)).toMatchObject({ manager: "trekoon", status: "ok" });
      expect(realpathSync(selected)).toBe(bundledSkillDir());
      run([...cli, "install", "-g", "--editor", "claude"]);
      rmSync(selected);
      run([...cli, "update"]);
      expect(realpathSync(selected)).toBe(bundledSkillDir());
      expect(readlinkSync(foreign)).toBe(userTarget);
      expect(readdirSync(home)).not.toContain(".cursor");
      expect(readdirSync(join(home, ".pi"))).toEqual(["skills"]);
    });
  }

  test("update repairs stale and broken global links, including missing selected agents only", () => {
    const { cwd, home, global, run } = workspace();
    const old = join(home, "previous");
    cpSync(bundledSkillDir(), old, { recursive: true });
    const selected = join(home, claude);
    link(global, old);
    link(selected, join(home, "missing"));
    const legacy = join(home, ".pi/skills/trekoon");
    link(legacy, join(home, "previous"));
    receipt(home, null, [global, selected, legacy]);
    mkdirSync(join(home, ".gemini/antigravity"), { recursive: true });
    const before = skillDigest(cwd);
    const first = JSON.parse(run([source, "--json", "update"]));
    expect(first.data.entries).toContainEqual(expect.objectContaining({ path: global, status: "stale", action: "repointed" }));
    expect(first.data.entries).toContainEqual(expect.objectContaining({ path: selected, status: "broken", action: "repointed" }));
    expect(realpathSync(global)).toBe(bundledSkillDir());
    expect(realpathSync(selected)).toBe(bundledSkillDir());
    expect(realpathSync(legacy)).toBe(bundledSkillDir());
    expect(readdirSync(join(home, ".pi"))).toEqual(["skills"]);
    expect(skillDigest(old)).toBe(skillDigest(bundledSkillDir()));
    rmSync(global);
    rmSync(selected);
    run([source, "--json", "skills", "update"]);
    expect(realpathSync(selected)).toBe(bundledSkillDir());
    expect(readdirSync(join(home, ".gemini"))).toEqual(["antigravity"]);
    expect(skillDigest(cwd)).toBe(before);
  });

  test("nested projects resolve the worktree root and keep custom --to links scoped to explicit installs", () => {
    const { cwd, home, env, run, local } = workspace();
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd, env }).exitCode).toBe(0);
    const nested = join(cwd, "nested");
    mkdirSync(nested);
    const args = [source, "--json", "skills", "install", "--link", "--editor", "pi", "--to", "custom"];
    run(args, nested);
    const custom = join(nested, "custom/trekoon");
    expect(realpathSync(custom)).toBe(local);
    expect(readdirSync(nested)).toEqual(["custom"]);
    const path = join(cwd, receiptPath);
    const record = JSON.parse(readFileSync(path, "utf8"));
    expect(record.links["nested/custom/trekoon"]).toBe(readlinkSync(custom));
    record.links[relative(cwd, join(home, "injected/trekoon"))] = "malicious";
    writeFileSync(path, JSON.stringify(record));
    const before = [skillDigest(home), skillDigest(cwd)];
    run([source, "--json", "update", "--local"], nested);
    expect([skillDigest(home), skillDigest(cwd)]).toEqual(before);
    rmSync(custom);
    run([source, "--json", "update", "--local"], nested);
    expect(readdirSync(dirname(custom))).toEqual([]);
    run(args, nested);
    expect(realpathSync(custom)).toBe(local);
  });

  test("HOME collisions, anchor symlink escapes and overlapping --to paths fail before writes", () => {
    const { cwd, home, run, global } = workspace();
    run([source, "--json", "skills", "install", "-g"], home);
    const before = skillDigest(home);
    const result = JSON.parse(run([source, "--json", "update"], home));
    expect(result.data.entries.every((e: {scope: string}) => e.scope === "global")).toBeTrue();
    for (const args of [["install"], ["update", "--local"]]) {
      run([source, "--json", "skills", ...args], home, 1);
    }
    for (const path of [".agents/skills", shared, join(shared, "reference"), ".agents/skills/.trekoon.json/child"]) {
      run([source, "--json", "skills", "install", "--link", "--editor", "pi", "--to", path], cwd, 1);
      expect(readdirSync(cwd)).toEqual([]);
    }
    symlinkSync(join(home, ".agents"), join(cwd, ".agents"));
    for (const args of [["install"], ["install", "--link", "--editor", "pi", "--allow-outside-repo"], ["update", "--local"]]) {
      run([source, "--json", "skills", ...args], cwd, 1);
    }
    expect(realpathSync(global)).toBe(bundledSkillDir());
    expect(skillDigest(home)).toBe(before);
    expect(readdirSync(cwd)).toEqual([".agents"]);
  });
});

describe("skills status", () => {
  const major = Number(CLI_VERSION.split(".")[0]);
  const cli = "./node_modules/.bin/trekoon";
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
      expect(human).toContain("Global\n  shared skill");
      expect(human).toContain("Project\n  shared skill");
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

  test("a global CLI can repair project links without a local executable", () => {
    const { cwd, run, status } = workspace();
    run([source, "--json", "skills", "install", "--link", "--editor", "claude"]);
    rmSync(join(cwd, ".claude/skills/trekoon"));
    expect(status().entries).toContainEqual(expect.objectContaining({
      scope: "local", status: "missing", fixes: ["trekoon skills update --local", "trekoon skills status"],
    }));
  });

  test("a project CLI recognizes a matching global package and never redirects its links", async () => {
    const { home, cwd, run, global } = workspace();
    const { cli: project } = await buildTestCli(join(cwd, "node_modules/trekoon"));
    const target = join(home, "node_modules/trekoon", shared);
    cpSync(bundledSkillDir(), target, { recursive: true });
    link(global, target);
    receipt(home, null, [global]);
    run([...project, "install"]);
    const before = skillDigest(home);
    expect(JSON.parse(run([...project, "status"])).data.entries[0]).toMatchObject({
      scope: "global", status: "ok", inSync: true, fixes: [],
    });
    run([...project, "update"]);
    expect(skillDigest(home)).toBe(before);
  });

  test("a dependency in a nested workspace never takes over the global skill", async () => {
    const { cwd, env, run, home } = workspace();
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd, env }).exitCode).toBe(0);
    const nested = join(cwd, "packages/reader");
    const { cli } = await buildTestCli(join(nested, "node_modules/trekoon"));
    run([source, "--json", "skills", "install", "-g"]);
    const before = skillDigest(home);
    run([...cli, "install"], nested);
    run([...cli, "update"], nested);
    expect(skillDigest(home)).toBe(before);
    expect(JSON.parse(run([...cli, "status"], cwd)).data.entries[0].status).toBe("ok");
  });

  test("a nested CLI suggests a runnable link repair from either directory", async () => {
    const { cwd, env, run } = workspace();
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd, env }).exitCode).toBe(0);
    const nested = join(cwd, "packages/my reader");
    const { cli: project } = await buildTestCli(join(nested, "node_modules/trekoon"));
    chmodSync(project[0]!, 0o755);
    symlinkSync(process.execPath, join(env.PATH, "bun"));
    link(join(nested, cli), project[0]!);
    run([...project, "install", "--link", "--editor", "claude"], nested);
    const linkPath = join(cwd, ".claude/skills/trekoon");
    for (const dir of [nested, cwd]) {
      rmSync(linkPath);
      const { entries } = JSON.parse(run([...project, "status"], dir)).data;
      const { fixes } = entries.find((entry: { path: string }) => entry.path === linkPath);
      const executable = dir === nested ? cli : '"./packages/my reader/node_modules/.bin/trekoon"';
      expect(fixes).toEqual([`${executable} skills update --local`, `${executable} skills status`]);
      expect(Bun.spawnSync(["/bin/sh", "-c", fixes.join(" && ")], { cwd: dir, env }).exitCode).toBe(0);
      expect(realpathSync(linkPath)).toBe(join(cwd, shared));
    }
  });

  test("freshly built dist and src load the same bundled skill and package version", async () => {
    const { home, global, run } = workspace();
    const { bundle, cli } = await buildTestCli(join(home, "package"));
    writeFileSync(join(home, "package.json"), '{"version":"0.0.1"}');
    link(global, bundle);
    const data = JSON.parse(run([...cli, "status"])).data;
    expect(data.cliVersion).toBe(CLI_VERSION);
    expect(data.sourceDir).toBe(bundle);
    expect(data.entries[0]).toMatchObject({
      kind: "link", manager: "trekoon", inSync: true, status: "ok", version: CLI_VERSION,
      cliMajor: String(major), compatibility: "current", older: null, fixes: [],
    });
    rmSync(join(bundle, "SKILL.md"));
    const error = JSON.parse(run([...cli, "status"], home, 1));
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
      link(join(cwd, cli), process.execPath);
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
