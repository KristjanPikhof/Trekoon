import { expect, test } from "bun:test";
import { join } from "node:path";
import { readRole } from "../../src/pilot/role";
import { steerPilot } from "../../src/pilot/messages";
import { readPilotOverview } from "../../src/pilot/workflow";
import { openFixture } from "./fixture";

test("independent assignments run together, grants rotate and addressed questions survive reassignment", () => {
  const f = openFixture();
  try {
    expect(() => f.worker("ui")).toThrow("held");
    const api = f.worker("api");
    const docs = f.worker("docs");
    expect(f.call(api, "claim").claimed).toBe(true);
    expect(f.call(api, "claim").claimed).toBe(false);
    expect(f.call(docs, "claim").claimed).toBe(true);
    expect(() => f.call(api, "claim", { task: "docs" })).toThrow();
    const send = { target: "api", text: "Which units?", requestId: "docs-1" };
    const reply = f.call(docs, "send", send).message as { id: string };
    expect(f.call(docs, "send", send).message).toEqual(reply);
    expect(f.call(api, "resume").inbox).toHaveLength(1);
    const replacementFile = join(f.cwd, "replacement.role");
    f.call(f.lead, "assign", {
      task: "api",
      name: "replacement",
      roleOut: replacementFile,
      ref: String(f.call(api, "resume").revision),
    });
    const replacement = readRole(replacementFile)!;
    expect(() => f.call(api, "resume")).toThrow("revoked");
    f.call(replacement, "answer", { ref: reply.id, text: "Milliseconds." });
    expect(f.call(docs, "resume").inbox).toHaveLength(1);
    f.call(docs, "ack", { ref: reply.id });
    expect(f.call(docs, "resume").inbox).toHaveLength(0);
    const task = readPilotOverview(f.db, f.id)!.tasks.find((t) => t.id === docs.taskId)!;
    steerPilot(f.db, f.id, task.id, task.revision, "Pause for copy review", "board-1", f.cwd);
    steerPilot(f.db, f.id, task.id, task.revision, "Pause for copy review", "board-1", f.cwd);
    expect(() => steerPilot(f.db, f.id, task.id, task.revision, "New instruction", "board-2", f.cwd)).toThrow(
      "changed",
    );
    const file = join(f.cwd, "next-lead");
    f.call(f.lead, "transfer", { name: "next", roleOut: file });
    expect(() => f.call(f.lead, "resume")).toThrow("revoked");
    expect(f.call(readRole(file), "resume").inbox).toHaveLength(1);
    expect(JSON.stringify(readPilotOverview(f.db, f.id))).not.toContain(replacement.secret);
  } finally {
    f.close();
  }
});
