import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRole } from "../../src/pilot/role";
import { steerPilot } from "../../src/pilot/messages";
import { readPilotOverview } from "../../src/pilot/workflow";
import fixture from "../fixtures/pilot/session-renewal.json";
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

test("the claim alone supplies instructions and a usable template, including after a change", () => {
  const plan = structuredClone(fixture);
  Object.assign(plan.pilot.tasks.docs, { outcome: "Readers know the renewal rules." });
  const f = openFixture(plan);
  try {
    const worker = f.worker("docs");
    const first = f.call(worker, "claim");
    expect(first.instructions).toBe(plan.tasks[2]!.description);
    expect(first.template).toEqual({ criteriaRevision: 1, evidence: { guide: null },
      summary: null, artifact: null, gaps: [] });
    expect(f.call(worker, "claim")).toMatchObject({ claimed: false, template: first.template });
    f.call(f.lead, "criteria", { task: "docs", text: "Require a trace.",
      input: [{ id: "trace", outcome: "Both paths", proof: "Log file", proofKind: "file" }] });
    const revised = f.call(worker, "claim");
    expect(revised.template).toMatchObject({ criteriaRevision: 2, evidence: { trace: null } });
    writeFileSync(join(f.cwd, "proof.log"), "Renewal and denial verified");
    const input = { ...revised.template as object, summary: "Both paths", artifact: "proof.log",
      evidence: { trace: "proof.log" } };
    expect(f.call(worker, "submit", { input }).state).toBe("review");
  } finally { f.close(); }
});
