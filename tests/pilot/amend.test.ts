import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, spyOn, test } from "bun:test";

import { runEpic } from "../../src/commands/epic";
import { MutationService } from "../../src/domain/mutation-service";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import fixture from "../fixtures/pilot/session-renewal.json";
import { readPilotOverview } from "../../src/pilot/workflow";
import { approval, openFixture } from "./fixture";

test("add-only amendments cannot silently release an unanswered task or epic hold", () => {
  for (const tasks of [["ui"], []]) {
    const plan = structuredClone(fixture);
    plan.pilot.questions[0]!.tasks = tasks;
    const f = openFixture(plan);
    try {
      const before = readPilotOverview(f.db, f.id)!;
      const args = {
        input: { ...plan, pilot: { ...plan.pilot, questions: [] } },
        ref: String(before.version), text: "Remove the sign-in question.",
      };
      expect(() => f.call(f.lead, "amend", { ...args, preserveTasks: true })).toThrow("--preserve-tasks");
      expect(readPilotOverview(f.db, f.id)).toEqual(before);
      expect(f.call(f.lead, "amend", args).changedTasks).toEqual([]);
      expect(readPilotOverview(f.db, f.id)!.readiness.status).toBe("ready");
    } finally { f.close(); }
  }
});

test("epic show keeps the plan and epic on one snapshot during a concurrent amendment", async () => {
  for (const view of ["compact", "tree", "detail"]) {
    const f = openFixture();
    const before = readPilotOverview(f.db, f.id)!;
    const read = spyOn(TrackerDomain.prototype, "getEpicOrThrow");
    try {
      // Commit on the fixture connection after the CLI reads the plan, before it reads the epic row.
      read.mockImplementationOnce(function (this: TrackerDomain, id: string) {
        read.mockRestore();
        f.call(f.lead, "amend", {
          ref: String(before.version), text: "Rename the feature.", input: { ...fixture, title: "Revised" },
        });
        return this.getEpicOrThrow(id);
      });
      const show = await runEpic({ cwd: f.cwd, mode: "json", args: ["show", f.id, "--view", view] });
      expect(readPilotOverview(f.db, f.id)!.title).toBe("Revised");
      expect(show.data).toMatchObject(view === "compact"
        ? { epic: { title: before.title, version: before.version } }
        : { tree: { title: before.title } });
    } finally { read.mockRestore(); f.close(); }
  }
});

test("epic show retains revised criteria when the lead adds work", async () => {
  const f = openFixture();
  try {
    const criteria = [{ id: "guide", outcome: "Explain the sign-in flow.", proof: "Show both outcomes." }];
    f.call(f.lead, "resolve", { ref: "0", text: "Open sign-in." });
    f.call(f.lead, "criteria", { task: "docs", input: criteria, text: "Clarify the sign-in guide." });
    const show = await runEpic({ cwd: f.cwd, mode: "json", args: ["show", f.id] });
    expect(show.data).toMatchObject({ pilot: { tasks: { docs: { criteria, revision: 2 } } } });
    const plan = structuredClone(fixture);
    plan.pilot.tasks.docs.criteria = criteria;
    plan.tasks.push({ key: "more", title: "Verify renewal", description: "Test a third case." });
    Object.assign(plan.pilot.tasks, { more: plan.pilot.tasks.api });
    const args = { input: plan, ref: String((show.data as { version: number }).version), text: "Include the third case." };
    expect(f.call(f.lead, "amend", args).changedTasks).toEqual([]);
    expect(readPilotOverview(f.db, f.id)!.tasks[2]).toMatchObject({ criteria, criteriaRevision: 2 });
    expect(f.call(f.lead, "history").planHistory).toMatchObject([{
      plan: { questions: fixture.pilot.questions, tasks: { docs: { criteria, revision: 2 } } },
      answers: { "0": "Open sign-in." },
    }]);
  } finally { f.close(); }
});

test("reopening keeps closure proof in lead history, clears an explicit archive on request and preserves accepted work", async () => {
  const plan = {
    ...fixture, tasks: [fixture.tasks[2]!], deps: [],
    pilot: { ...fixture.pilot, tasks: { docs: fixture.pilot.tasks.docs }, questions: [], deliverables: [] },
  };
  const f = openFixture(plan);
  try {
    const worker = f.worker("docs");
    f.call(worker, "claim");
    const submission = f.call(worker, "submit", { input: {
      criteriaRevision: 1, summary: "Checked the guide", artifact: "guide-v1", evidence: { guide: "Both paths" },
    } });
    f.call(f.lead, "accept", approval("docs", submission.submission));
    const proof = { journey: "./journey.log" };
    writeFileSync(join(f.cwd, "journey.log"), "Renewal succeeds and denial opens sign-in.");
    const done = f.call(f.lead, "close", { input: { version: f.call(f.lead, "resume").version,
      revision: "integrated-v1", observed: "Renewal succeeds and denial opens sign-in.", proof } });
    const writer = new MutationService(f.db, f.cwd);
    const preview = writer.previewEpicArchive(f.id);
    writer.archiveEpic(f.id, preview.version, preview.fingerprint, [], "archive");
    const show = () => runEpic({ cwd: f.cwd, mode: "json", args: ["show", f.id, "--view", "compact"] });
    const before = readPilotOverview(f.db, f.id)!;
    expect((await show()).data).toMatchObject({ archived: true, epic: { status: "done" } });
    const args = { input: fixture, ref: String(before.version), text: "User requested reopening for the client and API.", unarchive: true };
    const { unarchive: _, ...withoutUnarchive } = args;
    expect(() => f.call(null, "amend", args)).toThrow();
    expect(() => f.call(worker, "amend", args)).toThrow("lead");
    expect(() => f.call(f.lead, "amend", { ...args, ref: "0" })).toThrow("plan changed");
    expect(() => f.call(f.lead, "amend", withoutUnarchive)).toThrow("--unarchive");
    expect(readPilotOverview(f.db, f.id)).toEqual(before);
    expect((await show()).data).toMatchObject({ archived: true, epic: { status: "done" } });
    f.call(f.lead, "amend", args);
    expect((await show()).data).toMatchObject({ archived: false, epic: { status: "in_progress" } });
    const after = readPilotOverview(f.db, f.id)!;
    expect(after.closure).toBeUndefined();
    expect(after.tasks[2]).toEqual(before.tasks[0]);
    expect(f.call(f.lead, "history").planHistory).toMatchObject([{ featureProof: proof, closure: done.closure }]);
  } finally { f.close(); }
});

test("amending an archived open epic also requires --unarchive", async () => {
  const f = openFixture();
  try {
    const writer = new MutationService(f.db, f.cwd);
    const preview = writer.previewEpicArchive(f.id);
    writer.archiveEpic(f.id, preview.version, preview.fingerprint, [], "archive-open");
    const before = readPilotOverview(f.db, f.id)!;
    const base = { input: { ...fixture, title: "Restored open epic" }, ref: String(before.version), text: "Restore archived work." };
    expect(() => f.call(f.lead, "amend", base)).toThrow("--unarchive");
    expect(readPilotOverview(f.db, f.id)).toEqual(before);
    f.call(f.lead, "amend", { ...base, unarchive: true });
    const show = await runEpic({ cwd: f.cwd, mode: "json", args: ["show", f.id, "--view", "compact"] });
    expect(show.data).toMatchObject({ archived: false, epic: { title: "Restored open epic", status: "todo" } });
  } finally { f.close(); }
});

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
    f.call(f.lead, "accept", approval("docs", result.submission));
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
    f.call(f.lead, "accept", approval("api", ref));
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
    expect(() => f.call(f.lead, "accept", approval("api", ref))).toThrow("stale");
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
