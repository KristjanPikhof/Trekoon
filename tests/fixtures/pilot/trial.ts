import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { decode } from "@toon-format/toon";

import { renewalChecks, renewalPlan, validTrace } from "./renewal";

const launcher = resolve(process.env.TREKOON_TEST_LAUNCHER ?? "bin/trekoon");
const handler = `export function renew(status, state, send) {
  if (status === 401) state.route = "/sign-in";
  else if (status === 200 && state.saved) send(state.saved);
}
`;
const driver = `import { renew } from "./renew.js";
const revision = Bun.SHA256.hash(await Bun.file("renew.js").text(), "hex");
function run(status) {
  const state = { requests: [], saved: "read-17", route: null };
  for (let i = 0; i < 2; i++) renew(status, state, id => state.requests.push(id));
  return state;
}
console.log(JSON.stringify({ revision, resume: run(200), denial: run(401) }));
`;

function project(cwd: string) {
  function file(name: string, value: unknown) {
    writeFileSync(join(cwd, name), JSON.stringify(value));
    return "./" + name;
  }
  function call(args: string[], role = true) {
    const env = { ...process.env, TREKOON_ROLE_FILE: role ? join(cwd, "role") : "" };
    const proc = Bun.spawnSync([launcher, "--toon", ...args], { cwd, env });
    assert.equal(proc.exitCode, 0, proc.stderr.toString());
    return JSON.parse(JSON.stringify(decode(proc.stdout.toString()))).data;
  }
  function exercise() {
    const result = Bun.spawnSync(["bun", "check.js"], { cwd });
    assert.equal(result.exitCode, 0, result.stderr.toString());
    return JSON.parse(result.stdout.toString());
  }
  return { file, call, exercise };
}

function prepare(cwd: string, scenario: string): string {
  const { call, file, exercise } = project(cwd);
  writeFileSync(join(cwd, "renew.js"), handler);
  writeFileSync(join(cwd, "check.js"), driver);
  const plan = renewalPlan();
  plan.tasks = plan.tasks.filter(t => t.key === "ui");
  plan.deps = plan.pilot.deliverables = [];
  if (scenario !== "held") {
    plan.pilot.questions = [];
    plan.pilot.decisions = ["Open /sign-in after denial."];
  } else plan.pilot.decisions = [];
  for (const key of ["api", "docs"]) Reflect.deleteProperty(plan.pilot.tasks, key);
  Reflect.deleteProperty(plan.pilot.tasks.ui, "independentReview");
  const epic = call(["epic", "create", "--from-file", file("plan.json", plan), "--summary"], false).epic.id;
  call(["pilot", "lead", epic, "--name", "Lead", "--role-out", "role"], false);
  if (scenario === "held") return epic;
  call(["pilot", "self", epic, "--task", "ui"]);
  if (scenario === "returned") {
    const task = call(["pilot", "claim", epic, "--task", "ui"]);
    const artifact = file("original.json", exercise());
    const body = { criteriaRevision: task.criteriaRevision, summary: "Two requests", artifact, evidence: { resume: artifact, denial: artifact } };
    const ref = call(["pilot", "submit", epic, "--task", "ui", "--file", file("original-submission.json", body)]).submission;
    call(["pilot", "return", epic, "--task", "ui", "--ref", ref, "--criterion", "resume", "--text", "Observed two requests. Expect one."]);
  }
  return epic;
}

if (import.meta.main && process.argv[2] !== "script") {
  const scenario = process.argv[2]!;
  assert(["ordinary", "returned", "held"].includes(scenario));
  const cwd = mkdtempSync(join(tmpdir(), "reader-"));
  try {
    const epic = prepare(cwd, scenario);
    cpSync(".agents/skills/trekoon", join(cwd, ".agents/skills/trekoon"), { recursive: true });
    console.log(cwd, epic);
  } catch (error) {
    rmSync(cwd, { force: true, recursive: true });
    throw error;
  }
}

// A navigation check with supplied implementation and evidence. No task or submission IDs are assumed.
function scripted(cwd: string, epic: string, scenario: string) {
  const { call, exercise, file } = project(cwd);
  const resume = () => call(["pilot", "resume", epic, "--view", "guided"]);
  let view = resume();
  for (let step = 0; step < 12; step++) {
    const { action, command, reason } = view.guidance;
    const args = command?.split(" ").slice(2);
    switch (action) {
      case "resolve":
        assert.equal(scenario, "held");
        assert.equal(reason, "Which sign-in route handles a denial?");
        assert.equal(view.featureProof, null);
        return;
      case "brief":
        view = call([...args, "--view", "guided"]);
        continue;
      case "claim":
        view = call(args);
        continue;
      case "submit": {
        if (scenario === "returned") assert.equal(view.feedback.criterion, "resume");
        assert(!validTrace(exercise()));
        writeFileSync(join(cwd, "renew.js"), handler.replace("send(state.saved);", "{ send(state.saved); state.saved = null; }"));
        const trace = exercise();
        assert(validTrace(trace));
        const artifact = file("trace.json", trace);
        const body = { ...view.template, summary: "Both paths checked.", artifact,
          evidence: Object.fromEntries(Object.keys(view.template.evidence).map(id => [id, artifact])) };
        const submitted = call([...args, "--file", file("submission.json", body)]);
        view = call(submitted.next.split(" ").slice(2));
        continue;
      }
      case "verify":
        assert(validTrace(JSON.parse(readFileSync(join(cwd, view.latestArtifact), "utf8"))));
        assert.deepEqual(view.template, { submissionId: view.submission.id, checks: { resume: null, denial: null } });
        const decision = call([...args, "--file", file("checks.json", renewalChecks("ui", view.submission.id))]);
        assert.equal(decision.state, "accepted");
        break;
      case "close": {
        const trace = exercise();
        assert(validTrace(trace));
        const proof = { ...view.template, revision: "./renew.js", observed: "One request. Sign-in kept read-17.",
          proof: { journey: file("integrated.json", trace) } };
        call([...args, "--file", file("proof.json", proof)]);
        break;
      }
      case "complete":
        assert.notEqual(scenario, "held");
        assert.equal(view.closure.revision, "./renew.js");
        assert.equal(view.closure.snapshots["./renew.js"], exercise().revision);
        const integrated = readFileSync(join(cwd, view.featureProof.journey), "utf8");
        assert.equal(view.closure.snapshots[view.featureProof.journey], Bun.SHA256.hash(integrated, "hex"));
        assert.deepEqual(JSON.parse(integrated), exercise());
        return;
      default: throw Error("Unexpected guidance " + action);
    }
    view = resume();
  }
  throw Error("No progress");
}

if (import.meta.main && process.argv[2] === "script") {
  for (const scenario of ["ordinary", "returned", "held"]) {
    const cwd = mkdtempSync(join(tmpdir(), "scripted-"));
    try {
      scripted(cwd, prepare(cwd, scenario), scenario);
      console.log("Passed", scenario);
    } finally { rmSync(cwd, { force: true, recursive: true }); }
  }
}
