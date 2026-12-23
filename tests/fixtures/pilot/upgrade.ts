import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { renewalChecks } from "./renewal";
import original from "./session-renewal.json";

assert(process.argv[2], "Pass the 9.1.0 launcher");
const old = resolve(process.argv[2]);
const candidate = resolve(process.env.TREKOON_TEST_LAUNCHER ?? "bin/trekoon");

for (const scenario of ["draft", "returned", "closed", "review"]) {
  const cwd = mkdtempSync(join(tmpdir(), "upgrade-"));
  function save(name: string, value: unknown) {
    writeFileSync(join(cwd, name), JSON.stringify(value));
    return "./" + name;
  }
  function call(app: string, role: string, args: string[], error?: string, dir = cwd) {
    const env = { ...process.env, TREKOON_ROLE_FILE: role ? join(cwd, role) : "" };
    const result = Bun.spawnSync([app, "--json", ...args], { cwd: dir, env });
    if (error) {
      assert(result.exitCode, "Unexpected success for " + args[1] + " on " + scenario);
      assert(result.stderr.toString().includes(error), result.stderr.toString());
      return;
    }
    assert.equal(result.exitCode, 0, result.stderr.toString());
    return JSON.parse(result.stdout.toString()).data;
  }
  try {
    assert.equal(call(old, "", ["--version"]).version, "9.1.0");
    const plan = structuredClone(original);
    plan.tasks = plan.tasks.filter(t => t.key === "ui");
    plan.deps = plan.pilot.deliverables = [];
    plan.pilot.decisions = [];
    plan.pilot.questions = [];
    for (const key of ["api", "docs"]) Reflect.deleteProperty(plan.pilot.tasks, key);
    if (scenario === "review") Object.assign(plan.pilot.tasks.ui, { independentReview: true });
    if (scenario === "draft") plan.pilot.tasks.ui.criteria = [];
    const id = call(old, "", ["epic", "create", "--from-file", save("plan.json", plan)]).epic.id;
    const run = (app: string, op: string, ...args: string[]) => call(app, "lead", ["pilot", op, id, ...args]);
    call(old, "", ["pilot", "lead", id, "--name", "Lead", "--role-out", "lead"]);
    if (scenario === "draft") {
      const draft = run(candidate, "resume");
      assert.equal(draft.guidance.action, "amend");
      assert.equal(draft.guidance.reason, "Define at least one success criterion.");
    } else {
      run(old, "self", "--task", "ui");
      run(old, "claim", "--task", "ui");
      const artifact = save("trace.json", { requests: 1, denial: 0 });
      const file = save("submission.json", { criteriaRevision: 1, summary: "Checked both paths", artifact,
        evidence: { resume: artifact, denial: artifact } });
      const ref = run(old, "submit", "--task", "ui", "--file", file).submission;
      const task = ["--task", "ui", "--ref", ref];
      const accept = ["pilot", "accept", id, ...task, "--text", "Checked"];
      if (scenario === "returned") {
        run(old, "return", ...task, "--criterion", "resume", "--text", "Show the action ID.");
        const again = run(candidate, "resume", "--task", "ui", "--view", "guided");
        assert.equal(again.guidance.action, "submit");
        assert.equal(again.feedback.reason, "Show the action ID.");
        assert.equal(again.template.criteriaRevision, 1);
      } else if (scenario === "closed") {
        call(old, "lead", accept);
        const proof = { journey: "./historic.log" };
        const historical = save("historical.json", proof);
        run(old, "close", "--file", historical);
        const closed = run(candidate, "resume");
        assert.equal(closed.next, "complete");
        assert.deepEqual(closed.featureProof, proof);
        assert.equal(closed.closure, undefined);
        call(candidate, "lead", ["pilot", "close", id, "--file", historical], "historical");
        run(candidate, "reopen", "--task", "ui", "--text", "Verify again.");
        const fresh = run(candidate, "submit", "--task", "ui", "--file", file);
        run(candidate, "accept", "--task", "ui", "--ref", fresh.submission, "--file", save("checks.json", renewalChecks("ui", fresh.submission)));
        call(candidate, "lead", ["pilot", "close", id, "--file", historical], "journey");
        assert.equal(run(candidate, "resume").featureProof, null);
      } else {
        run(old, "reviewer", "--task", "ui", "--name", "Reader", "--role-out", "peer");
        const review = ["pilot", "review", id, ...task, "--text", "Two requests."];
        call(old, "peer", review);
        const backup = call(old, "", ["migrate", "backup"]);
        const restored = join(cwd, "recovery");
        mkdirSync(join(restored, ".trekoon"), { recursive: true });
        copyFileSync(backup.backupPath, join(restored, ".trekoon", "trekoon.db"));
        assert.equal(call(old, "lead", ["pilot", "resume", id, "--task", "ui"], undefined, restored).submission.id, ref);
        assert.equal(call(candidate, "peer", ["pilot", "resume", id]).guidance.action, "review");
        call(candidate, "lead", accept, "independent");
        call(candidate, "peer", [...review, "--decision", "request-changes", "--criterion", "resume"]);
        call(old, "lead", accept, "Upgrade");
        assert.equal(run(candidate, "brief", "--task", "ui").guidance.action, "return");
        call(candidate, "lead", accept, "requested changes");
      }
    }
    console.log("Passed", scenario);
  } finally { rmSync(cwd, { force: true, recursive: true }); }
}
