import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "bun:test";

import { runPilot } from "../../src/commands/pilot";

const roots: string[] = [];
function workspace(): string {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-pilot-cli-"));
  roots.push(cwd);
  return cwd;
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("malformed options fail before opening a database", async () => {
  const cwd = workspace();
  for (const args of [
    ["submit", "epic", "--summary"], ["self", "epic", "--summary", "yes"], ["self", "epic", "--summary", "--task"],
    ["submit", "epic", "--view", "guided"], ["resume", "epic", "--view", "long"],
    ["unknown", "epic"], ["claim"], ["claim", "epic", "extra"], ["claim", "epic", "--task"],
    ["claim", "epic", "--unknown", "value"], ["claim", "epic", "--task", "one", "--task", "two"],
  ]) {
    const out = await runPilot({ args, mode: "json", cwd });
    expect(out.ok).toBe(false);
    expect(out.error?.code).toBe("invalid_input");
  }
});

test("pilot input parsing errors omit the contents of an invalid file", async () => {
  const cwd = workspace();
  writeFileSync(join(cwd, "bad.json"), "sensitive-evidence-here");
  const out = await runPilot({ args: ["submit", "epic", "--file", "bad.json"], mode: "json", cwd });
  expect(out.ok).toBe(false);
  expect(JSON.stringify(out)).not.toContain("sensitive-evidence-here");
});

test("a missing submission file directs the lead to the assigned task template", () => {
  const cwd = workspace();
  const role = join(cwd, "role");
  writeFileSync(role, JSON.stringify({ kind: "lead", epicId: "epic", taskId: null, name: "lead", secret: "b".repeat(64) }), { mode: 0o600 });
  const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../src/index.ts"), "--json",
    "pilot", "submit", "epic", "--task", "ui", "--file", "missing.json"], { cwd, env: { ...process.env, TREKOON_ROLE_FILE: role } });
  const reply = JSON.parse(result.stderr.toString());
  expect(reply.error.message).toContain("data.template");
  expect(reply.data.next).toBe("trekoon --toon pilot resume epic --task ui --view guided");
});

test("a scoped child cannot bootstrap or recover a lead, and cannot print its credential", () => {
  const cwd = workspace();
  const secret = "b".repeat(64);
  const rolePath = join(cwd, "worker.role");
  writeFileSync(rolePath, JSON.stringify({ kind: "worker", taskId:"task", epicId:"epic", name:"worker", secret }), { mode:0o600 });
  for (const verb of ["lead", "recover"]) {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../src/index.ts"), "--json", "pilot", verb, "epic"], {
      cwd, env: { ...process.env, TREKOON_ROLE_FILE: rolePath }, stdin:"ignore", stdout:"pipe", stderr:"pipe",
    });
    const json = result.stderr.toString();
    expect(JSON.parse(json).error.code).toBe("permission_denied");
    expect(json + result.stderr.toString()).not.toContain(secret);
  }
});

test("lead recovery refuses a noninteractive process", () => {
  const cwd = workspace();
  const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "../../src/index.ts"), "--json", "pilot", "recover", "epic"], {
    cwd, env: {...process.env, TREKOON_ROLE_FILE:""}, stdin:"ignore", stdout:"pipe", stderr:"pipe",
  });
  expect(JSON.parse(result.stderr.toString()).error.code).toBe("confirmation_required");
});
