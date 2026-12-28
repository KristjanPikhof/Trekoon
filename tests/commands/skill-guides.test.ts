import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { CLI_VERSION } from "../../src/runtime/version";

const read = (file: string) => readFileSync(join(import.meta.dir, "../..", file), "utf8");
const skillDir = ".agents/skills/trekoon";
const skill = read(`${skillDir}/SKILL.md`);
const setup = read(`${skillDir}/reference/setup.md`);
const install = read("INSTALL.md");
const local = "./node_modules/.bin/trekoon";

test("the published skill routes setup problems on demand and works without a global CLI", () => {
  const { files } = JSON.parse(read("package.json"));
  expect(files).toContain(skillDir);
  expect(files).toContain("INSTALL.md");
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skill)?.[1];
  expect(Bun.YAML.parse(header!)).toMatchObject({
    name: "trekoon",
    description: expect.stringMatching(/\S/),
    metadata: { version: CLI_VERSION, "cli-major": CLI_VERSION.split(".")[0] },
  });
  expect(skill).toMatch(/^\| .*missing CLI.*conflicts.*drift.*\| .*\(reference\/setup\.md\)/m);
  expect(skill).toContain(local);
  expect(skill).not.toContain("bun add");
});

test("onboarding shows the choices and conflicts before one confirmation, then verifies setup", () => {
  const [before, after] = install.split("## Apply");
  for (const check of [
    "git rev-parse --show-toplevel --git-common-dir", ".trekoon/trekoon.db", "bun --version",
    "command -v trekoon", local, "trekoon --toon skills status", "older CLI", "skill-discovery.md",
    "detected agents", "conflicts", "proposed changes", "user-managed", "local edits", "skills.sh",
    "Recommended", "globally", "Customize", "change agents", "skip initialization", "Repository only",
    "inside this repo", "wait for confirmation",
  ]) expect(before).toContain(check);
  expect(before).toMatch(/ask once in chat before changing anything/i);
  expect(before).not.toMatch(/bun add|skills install|--toon init/);
  expect(after).toMatch(/install or upgrade Trekoon.*bun add -g trekoon.*bun add -d trekoon/);
  expect(after).toMatch(/bun add -d trekoon[\s\S]*skills status[\s\S]*trekoon --toon skills install -g/);
  expect(after).toContain("--editor claude --editor codex");
  expect(after).toContain(`${local} --toon skills install`);
  expect(after).toContain("--link --editor claude");
  expect(after).not.toContain("--allow-outside-repo");
  expect(after).toMatch(/--toon init[\s\S]*trekoon --toon skills status[\s\S]*trekoon plan/);
  expect(after).toContain(`${local} --toon skills status`);
});

test("recovery respects the installer, direction of drift and selected scope", () => {
  for (const check of [
    "skills.sh", "CLI is missing", "older CLI", "wait for confirmation", "Only if requested",
    "trekoon --toon init", "trekoon --toon skills status", `${local} --toon skills status`,
    "user-managed", "local edits", "incompatible", "unknown", "CLI is older", "both installed scopes",
    "trekoon --toon skills update --local",
    "trekoon --toon skills install -g", `${local} --toon skills install`, "--link --editor claude",
    "data.entries", "inSync", "modified", "data.databaseFile", "sync.md#worktrees-and-destructive-recovery",
  ]) expect(setup).toContain(check);
  for (const [component, globalFix, localFix] of [
    ["CLI", "bun add -g trekoon", "bun add -d trekoon"],
    ["Trekoon-managed skill", "trekoon --toon skills update", `${local} --toon skills update --local`],
    ["skills.sh skill", "npx skills update -g trekoon", "npx skills update -p trekoon"],
  ] as const) {
    expect(setup).toContain(`| ${component} | \`${globalFix}\` | \`${localFix}\` |`);
  }
});
