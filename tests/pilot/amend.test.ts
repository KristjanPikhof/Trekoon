import { expect, test } from "bun:test";
import fixture from "../fixtures/pilot/session-renewal.json";
import { readPilotOverview } from "../../src/pilot/workflow";
import { openFixture } from "./fixture";

test("a lead can finish a placeholder draft without replacing the epic or losing the approved intent", () => {
  const draft = structuredClone(fixture);
  draft.pilot.outcome = "TBD";
  const f = openFixture(draft);
  try {
    const before = readPilotOverview(f.db, f.id)!;
    expect(before.readiness.status).toBe("draft");
    const args = { input: fixture, ref: String(before.version), text: "User approved the two renewal outcomes." };
    f.call(f.lead, "amend", args);
    const revised = readPilotOverview(f.db, f.id)!;
    expect(revised.readiness.status).toBe("partial");
    expect(revised.tasks.map((t) => t.id)).toEqual(before.tasks.map((t) => t.id));
    expect(() => f.call(f.lead, "amend", args)).toThrow("plan changed");
    expect(f.call(f.lead, "history").planHistory).toHaveLength(1);
    expect(f.worker("api").name).toBe("api");
  } finally {
    f.close();
  }
});

test("amendment keeps imported subtask IDs and worker verification", () => {
  const step = { key: "exercise", parent: "@api", title: "Exercise renewal", description: "Verify the published response." };
  const f = openFixture({ ...fixture, subtasks: [step] });
  try {
    const worker = f.worker("api");
    f.call(worker, "claim");
    const child = f.graph.subtasks[0]!;
    const proof = "Both renewal responses matched the published fixture.";
    f.call(worker, "subtask", { ref: child.id, text: proof });
    const args = {
      ref: String(readPilotOverview(f.db, f.id)!.version),
      text: "The lead agreed to clarify the session expiry description.",
    };
    const revised = { ...fixture, description: "Resume the interrupted action after session expiry." };
    expect(() => f.call(f.lead, "amend", {
      ...args, input: { ...revised, subtasks: [{ ...step, key: "another" }] },
    })).toThrow("Omit subtasks from the amendment");
    f.call(f.lead, "amend", { ...args, input: revised });
    expect(f.db.query("SELECT id, task_id, status FROM subtasks").all()).toEqual([
      { id: child.id, task_id: worker.taskId, status: "done" },
    ]);
    expect(f.call(worker, "history").history).toContainEqual(expect.objectContaining({
      action: "verified subtask", task: worker.taskId, detail: child.id + " " + proof,
    }));
  } finally {
    f.close();
  }
});
