import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Criterion, checkSubmittedFiles, checkCommits, checkCoverage, makeSubmission } from "../../src/pilot/submission";
import plan from "../fixtures/pilot/session-renewal.json";

test("an incomplete submission identifies the missing denial proof at review", () => {
  const dir = mkdtempSync(join(tmpdir(), "trekoon-proof-"));
  const criteria = plan.pilot.tasks.ui.criteria;
  const data = {
    criteriaRevision: 1,
    artifact: "capture v1",
    summary: "Renewal succeeds",
    evidence: { resume: "note: One renewal request" },
  };
  try {
    const first = makeSubmission(dir, data, criteria, 1, "hand-off", "client");
    expect(() => checkCoverage(criteria, first.evidence)).toThrow("denial");
    expect(() => makeSubmission(dir, {}, criteria, 1, "hand-off", "client")).toThrow("Copy criteriaRevision");
    expect(() => makeSubmission(dir, data, criteria, 2, "hand-off", "client")).toThrow("Criteria changed");
    expect(() => checkCommits(dir, ["HEAD"])).toThrow("full Git");
    expect(() => checkCommits(dir, ["a".repeat(40)])).toThrow("unavailable");
    const corrected = makeSubmission(
      dir,
      { ...data, evidence: { ...data.evidence, denial: "note: Denial opens sign-in" } },
      criteria,
      1,
      "hand-off",
      "client",
    );
    expect(corrected.id).not.toBe(first.id);
    checkCoverage(criteria, corrected.evidence);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("proof kinds bind paths, observations and stable external receipts to the criterion", () => {
  const dir = mkdtempSync(join(tmpdir(), "trekoon-proof-"));
  const file = join(dir, "trace.log");
  const submit = (resume: string, proofKind?: Criterion["proofKind"], external?: unknown) =>
    makeSubmission(dir, { criteriaRevision: 1, artifact: "run v1", summary: "Checked", evidence: { resume }, external },
      [{ id: "resume", outcome: "One request", proof: "Trace", ...(proofKind ? { proofKind } : {}) }], 1, "id", "ui");
  try {
    const paths = ["trace.log", "./trace.log", file, pathToFileURL(file).href];
    for (const ref of [...paths, dir]) expect(() => submit(ref)).toThrow("evidence.resume");
    for (const value of ["note: one request", "one request", "./missing.log"]) {
      expect(() => submit(value, "file")).toThrow("evidence.resume requires file proof. Save the check output");
    }
    expect(submit("note: trace.log", "note").files).toBeUndefined();
    writeFileSync(file, "one");
    for (const ref of paths) {
      const sub = submit(ref, "file");
      writeFileSync(file, "two");
      expect(() => checkSubmittedFiles(dir, sub)).toThrow("evidence.resume");
      writeFileSync(file, "one");
      checkSubmittedFiles(dir, sub);
    }
    const url = "https://example.test/trace";
    expect(() => submit(url, "external")).toThrow("revision");
    expect(() => submit(url + "?token=private")).toThrow("stable");
    const external = { [url]: { revision: "v1", accessProof: "Reader opened both paths" } };
    expect(submit(url, "external", external).external).toEqual(external);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("padding an artifact cannot bypass URL or file validation", () => {
  const dir = mkdtempSync(join(tmpdir(), "trekoon-artifact-"));
  const submit = (artifact: string) => makeSubmission(dir,
    { criteriaRevision: 1, artifact, summary: "Checked", evidence: {} }, [], 1, "id", "worker");
  try {
    expect(() => submit(" https://example.test/trace?token=private ")).toThrow("stable");
    expect(() => submit(" ./trace.log ")).toThrow("artifact");
    writeFileSync(join(dir, "trace.log"), "observed");
    const result = submit(" ./trace.log ");
    expect(result.artifact).toBe("./trace.log");
    expect(result.files?.[0]?.ref).toBe(result.artifact);
    writeFileSync(join(dir, "trace.log"), "changed");
    expect(() => checkSubmittedFiles(dir, result)).toThrow("artifact");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
