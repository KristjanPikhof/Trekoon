import { expect, test } from "bun:test";
import { openFixture } from "./fixture";
import fixture from "../fixtures/pilot/session-renewal.json";

test("the first suggested operation runs under the right role and never executes question text", () => {
  const data = structuredClone(fixture);
  data.pilot.questions = [{ text: "Which route? $(unsafe)", tasks: [] }];
  const f = openFixture(data);
  try {
    const read = () => f.call(f.lead, "resume");
    const execute = (result: Record<string, unknown>, ...args: string[]) => {
      const guide = result.guidance as { command: string };
      expect(guide.command).toStartWith("trekoon --toon ");
      expect(guide.command).not.toContain("unsafe");
      const proc = Bun.spawnSync([process.execPath, import.meta.dir + "/../../src/index.ts",
        ...guide.command.split(" ").slice(1), ...args],
        { cwd: f.cwd, env: { ...process.env, TREKOON_ROLE_FILE: f.cwd + "/lead" } });
      expect(proc.exitCode).toBe(0);
    };
    expect(read()).toMatchObject({ next: "resolve", readyKeys: [], questions: [{ ref: "0" }] });
    execute(read(), "--text", "Use /sign-in");
    expect(read()).toMatchObject({ next: "assign", readyKeys: ["api", "docs"] });
    execute(read(), "--name", "Alice", "--role-out", f.cwd + "/alice");
    expect(read().readyKeys).toEqual(["docs"]);
  } finally { f.close(); }
});

test("an empty draft asks the lead for an amendment", () => {
  const f = openFixture({ title: "Plan", description: "Current behavior", tasks: [], pilot: {} });
  try {
    expect(f.call(f.lead, "resume")).toMatchObject({ next: "amend", guidance: { actor: "lead" } });
  } finally { f.close(); }
});

test("the role and open verification determine the next action on both claim and resume", () => {
  const f = openFixture({ ...fixture, subtasks: [
    { key: "check", parent: "@api", title: "Test", description: "Run the denial case." },
  ] });
  try {
    const worker = f.worker("api");
    for (const action of ["claim", "resume"]) {
      expect(f.call(worker, action)).toMatchObject({ next: "subtask", guidance: { action: "subtask", actor: "api" } });
    }
    expect(f.call(f.lead, "brief", { task: "api" })).toMatchObject({
      next: "await api", guidance: { action: "wait", actor: "api", command: null },
    });
    f.call(worker, "subtask", { ref: f.graph.subtasks[0]!.id, text: "Denial verified." });
    expect(f.call(worker, "resume")).toMatchObject({ next: "submit", guidance: { action: "submit" } });
  } finally { f.close(); }
});
