import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { decode } from "@toon-format/toon";
import { expect } from "bun:test";

const launcher = process.env.TREKOON_TEST_LAUNCHER ?? fileURLToPath(new URL("../../bin/trekoon", import.meta.url));

export function installedProject(format = "--json") {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-installed-"));
  const path = (name: string) => join(cwd, name);
  const file = (name: string, value: unknown) => {
    writeFileSync(path(name), JSON.stringify(value));
    return path(name);
  };
  async function run(role: string | null, args: string[], failure?: string) {
    const env = { ...process.env };
    delete env.TREKOON_ROLE_FILE;
    if (role) env.TREKOON_ROLE_FILE = path(role);
    const proc = Bun.spawn([launcher, format, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (failure) {
      expect(code).not.toBe(0);
      expect(stderr).toContain(failure);
    } else if (code !== 0) throw Error(args.slice(0, 2).join(" ") + " failed: " + stderr);
    const output = failure ? stderr : stdout;
    const json = format === "--toon" ? JSON.stringify(decode(output)) : output;
    return JSON.parse(json).data;
  }
  async function installExamples() {
    const { installedDir } = await run(null, ["skills", "install"]);
    return (name: string) => Array.from(
      readFileSync(join(installedDir, "reference", name), "utf8").matchAll(/```json\n([\s\S]*?)```/g), match => match[1]!,
    );
  }
  return { cwd, path, file, run, installExamples };
}
