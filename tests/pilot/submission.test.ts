import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCommits, checkCoverage, makeSubmission } from "../../src/pilot/submission";
import plan from "../fixtures/pilot/session-renewal.json";

test("an incomplete submission identifies the missing denial proof at review", () => {
  const dir = mkdtempSync(join(tmpdir(), "trekoon-proof-"));
  const criteria = plan.pilot.tasks.ui.criteria;
  const data = {
    criteriaRevision: 1,
    artifact: "capture v1",
    summary: "Renewal succeeds",
    evidence: { resume: "success.mov" },
  };
  try {
    const first = makeSubmission(dir, data, criteria, 1, "hand-off", "client");
    expect(() => checkCoverage(criteria, first.evidence)).toThrow("denial");
    expect(() => makeSubmission(dir, data, criteria, 2, "hand-off", "client")).toThrow("Criteria changed");
    expect(() => checkCommits(dir, ["HEAD"])).toThrow("full Git");
    expect(() => checkCommits(dir, ["a".repeat(40)])).toThrow("unavailable");
    const corrected = makeSubmission(
      dir,
      { ...data, evidence: { ...data.evidence, denial: "failure.mov" } },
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
