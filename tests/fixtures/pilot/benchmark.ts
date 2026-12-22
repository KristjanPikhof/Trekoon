import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { decode, encode } from "@toon-format/toon";

import { renewalPlan, runRenewal, validTrace } from "./renewal";

function input(size: number) {
  const plan = renewalPlan();
  // Both launchers get the same plan in the 9.1.0 schema.
  for (const criterion of [...plan.pilot.criteria, ...plan.pilot.tasks.ui.criteria]) Reflect.deleteProperty(criterion, "proofKind");
  if (size === 1) {
    plan.tasks = plan.tasks.filter(t => t.key === "ui");
    plan.deps = plan.pilot.deliverables = [];
    plan.pilot.decisions = ["The response fixture is supplied."];
    for (const key of ["api", "docs"]) Reflect.deleteProperty(plan.pilot.tasks, key);
  }
  for (let i = 4; i <= size; i++) {
    const key = "page" + i;
    plan.tasks.push({ ...plan.tasks[2]!, title: "Document renewal on page " + i, key });
    Object.assign(plan.pilot.tasks, { [key]: plan.pilot.tasks.docs });
  }
  return plan;
}

type Row = { size: number; version: string; phase: string; json: string; toon: string; repeat: number; retry: number };
const rows: Row[] = [];

function measure(size: number, version: string, app: string) {
  const cwd = mkdtempSync(join(tmpdir(), "renewal-"));
  function save(name: string, value: unknown) {
    writeFileSync(join(cwd, name), JSON.stringify(value));
    return "./" + name;
  }
  let phase = "planning";
  const reads = new Set<string>();
  function run(role: string, args: string[], expectedError = "", retry = 0) {
    const env = { ...process.env, TREKOON_ROLE_FILE: role ? join(cwd, role) : "" };
    const proc = Bun.spawnSync([app, "--json", ...args], { cwd, env });
    const text = (proc.exitCode ? proc.stderr : proc.stdout).toString().trim();
    assert.equal(proc.exitCode !== 0, Boolean(expectedError), args.slice(0, 2).join(" ") + " " + proc.stderr);
    if (expectedError) assert(text.includes(expectedError));
    const reply = JSON.parse(text);
    const toon = encode(reply);
    assert.deepEqual(decode(toon), reply);
    const key = args.join(" ");
    const repeat = Number(reads.has(key));
    if (["resume", "show", "brief"].includes(args[1]!)) reads.add(key);
    rows.push({ size, version, phase, json: JSON.stringify(reply), toon, repeat, retry });
    return reply.data;
  }
  try {
    const current = version === "candidate";
    const plan = input(size);
    const create = ["epic", "create", "--from-file", save("plan.json", plan), ...(current ? ["--quality", "strict"] : [])];
    const preview = run("", [...create, "--dry-run"]);
    const created = run("", current ? [...create, "--summary"] : create);
    const epic = created.epic.id;
    const creationRow = rows.at(-1)!;
    if (current) {
      assert(preview.fingerprint && preview.fingerprint === created.fingerprint);
      assert.equal(created.warnings, preview.quality.summary.warnings);
      assert.equal(created.errors, 0);
    } else run("", ["epic", "show", epic]);
    phase = "execution";
    const pilot = (op: string, ...args: string[]) => run("lead", ["pilot", op, epic, ...args]);
    run("", ["pilot", "lead", epic, "--name", "Lead", "--role-out", "lead"]);
    const contract = { renewed: 200, denied: 401 };
    const target = save("contract.json", contract);
    for (const { key } of plan.tasks.filter(t => t.key !== "ui")) {
      const api = key === "api";
      const artifact = api ? target : save(key + ".json", ["Resume once", "Keep the action on denial"]);
      pilot("self", "--task", key, ...(current ? ["--summary"] : []));
      const claim = pilot("claim", "--task", key);
      const file = save("submit.json", { criteriaRevision: claim.criteriaRevision, summary: "Checked both paths",
        artifact, evidence: { [api ? "contract" : "guide"]: artifact } });
      const { submission } = pilot("submit", "--task", key, "--file", file);
      pilot("accept", "--task", key, "--ref", submission, "--text", "Verified both paths.", ...(api ? ["--target", target] : []));
    }
    const route = "/sign-in";
    pilot("resolve", "--ref", "0", "--text", route);
    pilot("self", "--task", "ui", ...(current ? ["--summary"] : []));
    const claim = pilot("claim", "--task", "ui");
    pilot("reviewer", "--task", "ui", "--name", "Peer", "--role-out", "peer");
    const submit = (fixed: boolean, template: object) => {
      const trace = runRenewal(contract, route, fixed);
      assert.equal(validTrace(trace), fixed);
      const artifact = save(fixed ? "fixed.json" : "bad.json", trace);
      const file = save("submit.json", { ...template, summary: "Observed " + trace.resume.requests.length + " requests",
        artifact, evidence: { resume: artifact, denial: artifact } });
      return run("lead", ["pilot", "submit", epic, "--task", "ui", "--file", file], "", Number(fixed)).submission;
    };
    const review = (ref: string, ok: boolean) => run("peer", ["pilot", "review", epic, "--ref", ref,
      "--text", ok ? "One request." : "Two requests. Expect one.",
      ...(current ? ["--decision", ok ? "approve" : "request-changes", ...(ok ? [] : ["--criterion", "resume"])] : [])]);
    phase = "failure";
    const bad = submit(false, { criteriaRevision: claim.criteriaRevision });
    review(bad, false);
    pilot("return", "--task", "ui", "--ref", bad, "--criterion", "resume", "--text", "Two requests. Expect one.");
    phase = "recovery";
    const resume = ["--task", "ui", ...(current ? ["--view", "guided"] : [])];
    const again = pilot("resume", ...resume);
    assert.equal(again.feedback.criterion, "resume");
    const fixed = submit(true, current ? again.template : { criteriaRevision: again.criteriaRevision });
    const accept = ["pilot", "accept", epic, "--task", "ui", "--ref"];
    run("lead", [...accept, bad, "--text", "Stale ref"], "stale");
    pilot("resume", ...resume);
    review(fixed, true);
    run("lead", [...accept, fixed, "--text", "Checked both traces."], "", 1);
    phase = "execution";
    const closing = pilot("resume", ...(current ? ["--view", "guided"] : []));
    const trace = runRenewal(JSON.parse(readFileSync(join(cwd, target), "utf8")), route);
    assert(validTrace(trace));
    const proof = { journey: save("journey.log", trace) };
    const body = current ? { ...closing.template, revision: "v2", observed: "One request. Denial kept read-17.", proof } : proof;
    assert.equal(pilot("close", "--file", save("proof.json", body)).next, "complete");
    assert.deepEqual(pilot("resume").featureProof, proof);
    if (current) {
      phase = "full create";
      run("", create);
      rows.push({ ...creationRow, phase: "summary" });
    }
  } finally { rmSync(cwd, { force: true, recursive: true }); }
}

assert(process.argv[2], "Pass the absolute path to the 9.1.0 launcher");
for (const size of [1, 3, 20]) {
  measure(size, "9.1.0", resolve(process.argv[2]));
  measure(size, "candidate", resolve(process.argv[3] ?? "bin/trekoon"));
}
const report = Bun.spawnSync(["uv", "run", "--no-project", "--with", "tiktoken==0.14.0", "python", "-c", `
import json, sys, tiktoken
from collections import Counter, defaultdict
encoder = tiktoken.get_encoding("o200k_base")
totals = defaultdict(Counter)
for row in json.load(sys.stdin):
    values = Counter(calls=1, repeat=row["repeat"], retry=row["retry"])
    for kind in ["json", "toon"]:
        values[kind+" bytes"] = len(row[kind].encode())
        values[kind+" tokens"] = len(encoder.encode_ordinary(row[kind]))
    phases = [row["phase"]]
    if row["phase"] not in ["full create","summary"]: phases.append("total")
    for phase in phases: totals[row["size"],row["version"],phase].update(values)
print("| Tasks | Build | Phase | Calls | Rereads | Retries | JSON bytes | JSON tokens | TOON bytes | TOON tokens |")
print("| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
for key, counts in sorted(totals.items()):
    print("| " + " | ".join(map(str, [*key, *counts.values()])) + " |")
for n in [3,20]:
    for k in ["json tokens","toon tokens"]:
        assert totals[n,"candidate","summary"][k] < totals[n,"candidate","full create"][k]
        assert totals[n,"candidate","planning"][k] < totals[n,"9.1.0","planning"][k]
`], { stdin: Buffer.from(JSON.stringify(rows)) });
process.stdout.write(report.stdout);
assert.equal(report.exitCode, 0, report.stderr.toString());
