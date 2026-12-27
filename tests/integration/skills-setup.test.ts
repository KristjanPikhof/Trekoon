import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "bun:test";

const root = join(import.meta.dir, "../..");
const skill = ".agents/skills/trekoon";
const claude = ".claude/skills/trekoon";
const read = (path: string) => readFileSync(path, "utf8");
const workspaces: string[] = [];

afterEach(() => {
  for (const dir of workspaces.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function workspace() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "trekoon-setup-")));
  workspaces.push(dir);
  const home = join(dir, "home");
  const cwd = join(dir, "repo");
  const pkg = join(dir, "package");
  const env = { HOME: home, PATH: join(dir, "bin"), BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
  for (const path of [cwd, home, env.PATH]) mkdirSync(path);
  symlinkSync(Bun.which("git")!, join(env.PATH, "git"));
  expect(Bun.spawnSync(["git", "init", "-q"], { cwd, env }).exitCode).toBe(0);

  const outdir = join(pkg, "dist");
  const build = await Bun.build({ entrypoints: [join(root, "src/index.ts")], outdir, target: "bun" });
  expect(build.success).toBeTrue();
  cpSync(join(root, "package.json"), join(outdir, "package.json"));
  cpSync(join(root, skill), join(pkg, skill), { recursive: true });

  const cli = (entry: string) => (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, entry, "--json", ...args], { cwd, env });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return JSON.parse(result.stdout.toString()).data;
  };
  const global = cli(join(outdir, "index.js"));
  const localPkg = join(cwd, "node_modules/trekoon");
  const localBin = join(cwd, "node_modules/.bin/trekoon");
  function installLocalCli() {
    cpSync(pkg, localPkg, { recursive: true });
    mkdirSync(join(cwd, "node_modules/.bin"));
    symlinkSync(join(localPkg, "dist/index.js"), localBin);
    return cli(localBin);
  }
  return { home, cwd, pkg, cli, global, localPkg, localBin, installLocalCli };
}

test("global setup leaves the repo untouched until init, then the installed plan works", async () => {
  const { home, cwd, global } = await workspace();
  mkdirSync(join(home, ".claude"));
  const settings = join(home, ".claude/settings.json");
  const original = '{"language":"english"}';
  writeFileSync(settings, original);
  expect(global("skills", "install", "-g").selectedAgents).toEqual(["claude"]);
  global("skills", "update");
  expect(readdirSync(cwd)).toEqual([".git"]);
  expect(global("init").databaseFile).toBe(join(cwd, ".trekoon/trekoon.db"));

  const guide = read(join(home, claude, "reference/planning.md"));
  const example = guide.match(/```json\n([\s\S]*?)```/)![1]!;
  writeFileSync(join(cwd, "plan.json"), example);
  const create = ["epic", "create", "--from-file", "plan.json", "--quality", "strict"];
  const preview = global(...create, "--dry-run");
  expect(preview.readiness.status).toBe("ready");
  expect(global(...create, "--summary")).toMatchObject({
    fingerprint: preview.fingerprint, epic: { id: expect.any(String) },
  });
  expect(read(settings)).toBe(original);
});

test("project update refreshes a guide but leaves a broken global install for the global CLI", async () => {
  const { home, cwd, pkg, cli, global, localPkg, installLocalCli } = await workspace();
  const local = installLocalCli();
  local("skills", "install", "--link", "--editor", "claude");
  expect(readdirSync(home)).toEqual([]);
  expect(realpathSync(join(cwd, claude))).toBe(join(cwd, skill));

  global("skills", "install", "-g", "--editor", "claude");
  const next = pkg + "-next";
  renameSync(pkg, next);
  const guide = "reference/setup.md";
  writeFileSync(join(localPkg, skill, guide), "Revised guide");
  local("skills", "update");
  expect(read(join(cwd, claude, guide))).toBe("Revised guide");
  expect(local("skills", "status").entries).toContainEqual(expect.objectContaining({
    path: join(home, skill), manager: "trekoon", status: "broken",
  }));
  expect(existsSync(join(cwd, ".trekoon"))).toBeFalse();

  writeFileSync(join(next, skill, guide), "Revised guide");
  const upgraded = cli(join(next, "dist/index.js"));
  upgraded("skills", "update");
  expect(realpathSync(join(home, claude))).toBe(join(next, skill));
  expect(read(join(cwd, claude, guide))).toBe("Revised guide");
});

test("a missing or outdated project CLI can be replaced without taking over a skills.sh install", async () => {
  const { home, cwd, pkg, localBin, localPkg, installLocalCli } = await workspace();
  const project = join(cwd, skill);
  cpSync(join(pkg, skill), project, { recursive: true });
  writeFileSync(join(cwd, "skills-lock.json"), '{"version":2,"skills":{"trekoon":{}}}');
  expect(existsSync(localBin)).toBeFalse();
  expect(read(join(project, "SKILL.md"))).toContain("(reference/setup.md)");
  expect(read(join(project, "reference/setup.md"))).toContain("bun add -d trekoon");

  const local = installLocalCli();
  const manifest = join(localPkg, "dist/package.json");
  writeFileSync(manifest, '{"version":"1.0.0"}');
  expect(local("skills", "status").entries).toContainEqual(expect.objectContaining({
    path: project, manager: "skills.sh", compatibility: "incompatible", older: "cli",
    fixes: ["bun add -d trekoon", "./node_modules/.bin/trekoon skills status"],
  }));
  cpSync(join(pkg, "dist/package.json"), manifest);
  expect(local("skills", "status").entries).toContainEqual(expect.objectContaining({
    path: project, manager: "skills.sh", compatibility: "current", inSync: true, fixes: [],
  }));
  expect(readdirSync(home)).toEqual([]);
});
