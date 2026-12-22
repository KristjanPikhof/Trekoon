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
    const verified = f.call(worker, "subtask", { ref: child.id, text: proof });
    expect(verified.next).toBe("trekoon --toon pilot resume " + f.id);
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

test("amending a contract invalidates the entire consumer chain and leaves unrelated evidence alone", () => {
  const data = structuredClone(fixture);
  data.tasks.push({ key: "integration", title: "Verify client", description: "Use the UI trace." });
  Object.assign(data.pilot.tasks, { integration: data.pilot.tasks.ui });
  data.deps.push({ source: "@integration", dependsOn: "@ui" });
  data.pilot.deliverables.push({ source: "integration", dependsOn: "ui", result: "Client trace" });
  const f = openFixture(data);
  try {
    const writer = f.worker("docs");
    f.call(writer, "claim");
    const result = f.call(writer, "submit", { input: {
      criteriaRevision: 1, summary: "Read the guide", artifact: "guide-v1", evidence: { guide: "Both paths" },
    } });
    f.call(f.lead, "accept", { task: "docs", ref: String(result.submission), text: "Checked both paths" });
    const before = readPilotOverview(f.db, f.id)!;
    data.pilot.tasks.api.criteria[0]!.outcome = "Publish a third response.";
    const args = { text: "Agreed new API", ref: String(before.version), input: data };
    const cycle = structuredClone(data);
    cycle.deps.push({ source: "@api", dependsOn: "@integration" });
    expect(() => f.call(f.lead, "amend", { ...args, input: cycle })).toThrow();
    expect(readPilotOverview(f.db, f.id)).toEqual(before);
    expect(f.call(f.lead, "amend", args).changedTasks).toEqual(["api", "ui", "integration"]);
    const after = readPilotOverview(f.db, f.id)!;
    expect(after.tasks.map(t => t.criteriaRevision)).toEqual([2, 2, 1, 2]);
    expect(after.tasks[2]).toEqual(before.tasks[2]);
  } finally {
    f.close();
  }
});

test("new questions invalidate prior evidence only in the affected chain and preserve existing answers", () => {
  const f = openFixture();
  try {
    f.call(f.lead, "resolve", { ref: "0", text: "Open sign-in." });
    const worker = f.worker("api");
    f.call(worker, "claim");
    const input = { criteriaRevision: 1, artifact: "api-v1", summary: "Checked", evidence: { contract: "Both responses" } };
    const ref = String(f.call(worker, "submit", { input }).submission);
    f.call(f.lead, "accept", { task: "api", ref, text: "Reviewed both responses" });
    const plan = structuredClone(fixture);
    plan.pilot.questions.unshift({ tasks: ["api"], text: "Which status indicates denial?" });
    const amend = () => f.call(f.lead, "amend", {
      ref: String(readPilotOverview(f.db, f.id)!.version), input: plan, text: "Clarify the denial status.",
    });
    expect(amend().changedTasks).toEqual(["api", "ui"]);
    f.call(f.lead, "resolve", { ref: "0", text: "Return 403." });
    expect(amend().changedTasks).toEqual([]);
    const after = readPilotOverview(f.db, f.id)!;
    expect(after.tasks.map(t => t.criteriaRevision)).toEqual([2, 2, 1]);
    expect(after.tasks[0]!.state).toBe("returned");
    expect(after.readiness.status).toBe("ready");
    expect(() => f.call(f.lead, "accept", { task: "api", ref, text: "Old response" })).toThrow("stale");
  } finally {
    f.close();
  }
});

test("changed worker instructions invalidate proof even with a separate outcome", () => {
  const plan = structuredClone(fixture);
  Object.assign(plan.pilot.tasks.docs, { outcome: "Readers know the renewal rules." });
  const f = openFixture(plan);
  try {
    const writer = f.worker("docs");
    f.call(writer, "claim");
    f.call(writer, "submit", { input: { criteriaRevision: 1, artifact: "guide-v1",
      summary: "Checked", evidence: { guide: "Both responses" } } });
    const description = "Add a signed-out example and verify both paths.";
    plan.tasks[2]!.description = description;
    const result = f.call(f.lead, "amend", { input: plan, text: "Confirm the new example.",
      ref: String(readPilotOverview(f.db, f.id)!.version) });
    expect(result.changedTasks).toEqual(["docs"]);
    const resumed = f.call(writer, "resume", { guided: true });
    expect(resumed).toMatchObject({ state: "returned", criteriaRevision: 2 });
    expect(resumed.steps).toContain(description);
    expect(f.call(f.lead, "resume").returns).toEqual([]);
  } finally { f.close(); }
});
