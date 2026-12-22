import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPilotOverview } from "../../src/pilot/workflow";
import { readRole } from "../../src/pilot/role";
import { steerPilot } from "../../src/pilot/messages";
import plan from "../fixtures/pilot/session-renewal.json";
import { openFixture } from "./fixture";

test("a replacement names the task revision and stale grants cannot rotate it", () => {
  const f = openFixture();
  try {
    const worker = f.worker("api");
    const first = f.call(worker, "resume").revision;
    const path = join(f.cwd, "replacement");
    const replace = (ref?: string) =>
      f.call(f.lead, "assign", { task: "api", name: "replacement", roleOut: path, ...(ref ? { ref } : {}) });
    expect(() => replace()).toThrow("revision");
    expect(existsSync(path)).toBe(false);
    f.call(worker, "claim");
    expect(() => replace(String(first))).toThrow("revision");
    const submitted = f.call(worker, "submit", {
      input: {
        criteriaRevision: 1,
        artifact: "snapshot-v1",
        summary: "Verified",
        evidence: { contract: "sample-v1" },
      },
    });
    const reviewerPath = join(f.cwd, "reviewer");
    const reviewerGrant = { task: "api", name: "reviewer", roleOut: reviewerPath };
    f.call(f.lead, "reviewer", reviewerGrant);
    const reviewer = readRole(reviewerPath)!;
    expect(f.call(reviewer, "resume").next).toBe("review");
    const reviewed = { task: "api", ref: String(submitted.submission), text: "Verified the contract" };
    f.call(reviewer, "review", { ...reviewed, decision: "approve" });
    expect(() => f.call(f.lead, "reviewer", { ...reviewerGrant, roleOut: path })).toThrow("revision");
    const revision = String(f.call(worker, "resume").revision);
    expect(() => f.call(f.lead, "assign", { ...reviewerGrant, roleOut: path, ref: revision })).toThrow(
      "independent",
    );
    replace(revision);
    expect(() => f.call(worker, "resume")).toThrow("revoked");
    expect(() => f.call(f.lead, "accept", reviewed)).toThrow("stale");
    const resumed = f.call(reviewer, "resume");
    expect(resumed.next).toBe("await submission");
    expect(resumed.submission).toBeNull();
    expect(f.call(f.lead, "history", { task: "api" }).submissions).toHaveLength(1);
  } finally {
    f.close();
  }
});

test("two reopened results and a human pause each need their own disposition", () => {
  const data = structuredClone(plan);
  data.deps.push({ source: "@ui", dependsOn: "@docs" });
  data.pilot.deliverables.push({ source: "ui", dependsOn: "docs", result: "Reviewed guide" });
  const f = openFixture(data);
  try {
    for (const task of ["api", "docs"]) {
      const worker = f.worker(task);
      f.call(worker, "claim");
      const criterion = task === "api" ? "contract" : "guide";
      const artifact = join(f.cwd, task + ".txt");
      writeFileSync(artifact, task + " fixture");
      const submit = () =>
        f.call(worker, "submit", {
          input: { criteriaRevision: 1, artifact, summary: "Verified", evidence: { [criterion]: artifact } },
        });
      f.call(f.lead, "accept", { task, ref: String(submit().submission), target: artifact, text: "Checked" });
    }
    f.call(f.lead, "resolve", { ref: "0", text: "Use sign-in" });
    const ui = f.worker("ui");
    f.call(ui, "claim");
    const revision = Number(f.call(ui, "resume").revision);
    steerPilot(f.db, f.id, ui.taskId!, revision, "Pause for copy review", "steer-1", f.cwd);
    for (const task of ["api", "docs"]) {
      f.call(f.lead, "reopen", { task, text: "Changed the contract" });
    }
    const disposition = (ref?: string) =>
      f.call(f.lead, "continue", { task: "ui", text: "Confirmed this result is usable", ...(ref ? { ref } : {}) });
    const holds = () => f.call(ui, "resume").holds as string[];
    expect(holds()).toContain("Pause for copy review");
    expect(holds().filter((h) => h.startsWith("Recheck "))).toHaveLength(2);
    for (const task of ["api", "docs"]) {
      expect(() => disposition(task)).toThrow("deliver");
      const artifact = join(f.cwd, task + ".txt");
      const input = { criteriaRevision: 1, artifact, summary: "Rechecked", evidence: { [task === "api" ? "contract" : "guide"]: artifact } };
      const ref = String(f.call(readRole(join(f.cwd, task + ".role")), "submit", { input }).submission);
      f.call(f.lead, "accept", { task, ref, target: artifact, text: "Verified" });
    }
    disposition("api");
    expect(holds()).toContain("Pause for copy review");
    expect(holds().filter((h) => h.startsWith("Recheck "))).toHaveLength(1);
    disposition();
    expect(() => disposition()).toThrow("prerequisite");
    disposition("docs");
    expect(holds()).toEqual([]);
    expect(() => disposition("docs")).toThrow("prerequisite");
    const path = join(f.cwd, "new-ui");
    f.call(f.lead, "assign", {
      task: "ui",
      name: "replacement",
      roleOut: path,
      ref: String(f.call(ui, "resume").revision),
    });
    writeFileSync(join(f.cwd, "api.txt"), "unreviewed");
    expect(() => f.call(readRole(path), "claim")).toThrow("held");
  } finally {
    f.close();
  }
});

test("a criteria edit preserves an unclaimed assignment", () => {
  const f = openFixture();
  try {
    const api = f.worker("api");
    f.call(f.lead, "criteria", {
      task: "api",
      text: "Approved expectations",
      input: plan.pilot.tasks.api.criteria,
    });
    expect(f.call(api, "resume").state).toBe("assigned");
    const input = {
      criteriaRevision: 2,
      artifact: "v2",
      summary: "Verified",
      evidence: { contract: "full sample" },
    };
    expect(() => f.call(api, "submit", { input })).toThrow("Claim");
    expect(f.call(api, "claim").claimed).toBe(true);
    const submission = f.call(api, "submit", { input }).submission;
    expect(f.call(f.lead, "accept", { task: "api", ref: String(submission), text: "Checked" }).state).toBe(
      "accepted",
    );
  } finally {
    f.close();
  }
});

test("a new lead can finish work started by its predecessor", () => {
  const f = openFixture();
  try {
    f.call(f.lead, "self", { task: "api" });
    f.call(f.lead, "claim", { task: "api" });
    const input = {
      criteriaRevision: 1,
      artifact: "sample-v3",
      summary: "Verified",
      evidence: { contract: "sample-v3" },
    };
    const first = String(f.call(f.lead, "submit", { task: "api", input }).submission);
    const path = join(f.cwd, "next-lead");
    f.call(f.lead, "transfer", { name: "successor", roleOut: path });
    const successor = readRole(path)!;
    expect(() => f.call(f.lead, "resume")).toThrow("revoked");
    expect(f.call(successor, "brief", { task: "api" }).worker).toBe("successor");
    expect(() => f.call(successor, "accept", { task: "api", ref: first, text: "Late verdict" })).toThrow("stale");
    f.call(successor, "claim", { task: "api" });
    const current = f.call(successor, "submit", { task: "api", input }).submission;
    expect(f.call(successor, "accept", { task: "api", ref: String(current), text: "Checked" }).state).toBe(
      "accepted",
    );
  } finally {
    f.close();
  }
});

test("an accepted consumer can reopen while its producer needs rework", () => {
  const f = openFixture();
  try {
    f.call(f.lead, "resolve", { ref: "0", text: "Use sign-in" });
    for (const task of ["api", "ui"] as const) {
      const worker = f.worker(task);
      f.call(worker, "claim");
      const artifact = join(f.cwd, task + ".txt");
      writeFileSync(artifact, task + " fixture");
      const evidence = Object.fromEntries(plan.pilot.tasks[task].criteria.map((c) => [c.id, artifact]));
      const input = { criteriaRevision: 1, artifact, summary: "Verified", evidence };
      const result = f.call(worker, "submit", { input });
      f.call(f.lead, "accept", { task, ref: String(result.submission), target: artifact, text: "Verified" });
    }
    f.call(f.lead, "reopen", { task: "api", text: "New contract" });
    expect(f.call(f.lead, "reopen", { task: "ui", text: "Update consumer" }).state).toBe("returned");
    expect(f.call(f.lead, "brief", { task: "ui" }).state).toBe("paused");
  } finally {
    f.close();
  }
});

test("removing every task from an active pilot leaves a draft that cannot close", () => {
  const f = openFixture();
  try {
    const api = f.worker("api");
    f.call(api, "claim");
    const empty = {
      ...plan,
      tasks: [],
      deps: [],
      pilot: { ...plan.pilot, questions: [], tasks: {}, deliverables: [] },
    };
    const row = f.db.query<{ version: number }, [string]>("SELECT version FROM epics WHERE id=?").get(f.id)!;
    f.call(f.lead, "amend", { ref: String(row.version), text: "The user removed all planned tasks", input: empty });
    expect(() => f.call(f.lead, "close", { input: { journey: "archive" } })).toThrow("at least one task");
  } finally {
    f.close();
  }
});

test("racing lead processes issue exactly one first assignment", async () => {
  const f = openFixture();
  try {
    const attempts = ["first", "second"].map((name) => {
      const roleOut = join(f.cwd, name + ".role");
      return Bun.spawn([
        process.execPath,
        join(import.meta.dir, "../../src/index.ts"),
        "--json",
        "pilot",
        "assign",
        f.id,
        "--task",
        "api",
        "--name",
        name,
        "--role-out",
        roleOut,
      ], {
        cwd: f.cwd,
        env: { ...process.env, TREKOON_ROLE_FILE: join(f.cwd, "lead") },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
    });
    const statuses = await Promise.all(attempts.map((attempt) => attempt.exited));
    expect(statuses.filter((code) => code === 0)).toHaveLength(1);
    const issued = ["first", "second"].map((name) => join(f.cwd, name + ".role")).filter((path) =>
      existsSync(path)
    );
    expect(issued).toHaveLength(1);
    expect(f.call(readRole(issued[0]), "claim").claimed).toBe(true);
  } finally {
    f.close();
  }
});

test("the same request produces one submission and one return, a deliberate new submission gets a new ID", () => {
  const f = openFixture();
  try {
    const worker = f.worker("api");
    f.call(worker, "claim");
    const input = { criteriaRevision: 1, artifact: "run-v1", summary: "Checked", evidence: { contract: "note: Both paths." } };
    const submit = (requestId: string) => f.call(worker, "submit", { input, requestId });
    const first = submit("first");
    const verdict = { task: "api", ref: String(first.submission), criterion: "contract", text: "Report count", requestId: "change" };
    f.call(f.lead, "return", verdict);
    const history = () => f.call(worker, "history");
    const before = history();
    expect(submit("first").submission).toBe(first.submission);
    f.call(f.lead, "return", verdict);
    expect(history()).toEqual(before);
    expect(submit("second").submission).not.toBe(first.submission);
    expect(history().submissions).toHaveLength(2);
    expect(history().verdicts).toHaveLength(1);
  } finally { f.close(); }
});

test("amending accepted lead work lets the successor resubmit it", () => {
  const f = openFixture();
  try {
    const task = "docs";
    f.call(f.lead, "self", { task });
    f.call(f.lead, "claim", { task });
    const input = { criteriaRevision: 1, artifact: "guide-v1", summary: "Checked", evidence: { guide: "Both paths" } };
    const ref = String(f.call(f.lead, "submit", { task, input }).submission);
    f.call(f.lead, "accept", { task, ref, text: "Verified" });
    const path = join(f.cwd, "next-lead");
    f.call(f.lead, "transfer", { name: "successor", roleOut: path });
    const successor = readRole(path)!;
    const updated = structuredClone(plan);
    updated.pilot.tasks.docs.criteria[0]!.proof = "Trace both paths in the revised guide.";
    f.call(successor, "amend", {
      input: updated, ref: String(readPilotOverview(f.db, f.id)!.version), text: "Clarify the review.",
    });
    const revised = { ...input, criteriaRevision: 2, artifact: "guide-v2" };
    expect(f.call(successor, "submit", { task, input: revised }).state).toBe("review");
    expect(f.call(successor, "brief", { task }).worker).toBe("successor");
  } finally {
    f.close();
  }
});
