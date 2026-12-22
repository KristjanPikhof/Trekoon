import { expect, test } from "bun:test";
import { leadChecks } from "../../src/pilot/submission";
import plan from "../fixtures/pilot/session-renewal.json";

const criteria = plan.pilot.tasks.ui.criteria;
const resume = { pass: "One saved request sent" };
const denial = { fix: "Lost the action. Keep it on denial." };
const check = (checks: unknown) => leadChecks({ submissionId: "current", checks }, "current", criteria);

test("lead checks keep all observations and identify every correction", () => {
  expect(check({ denial, resume })).toEqual({ checks: { resume, denial }, fixes: ["denial"] });
  expect(check({ resume: denial, denial }).fixes).toEqual(["resume", "denial"]);
  expect(check({ resume, denial: { pass: "No request on denial" } }).fixes).toEqual([]);
});

test("lead checks reject stale, missing, ambiguous or unknown results", () => {
  expect(() => leadChecks({ submissionId: "old", checks: { resume, denial } }, "current", criteria)).toThrow("Stale");
  expect(() => check({ resume })).toThrow("denial");
  expect(() => check({ resume, denial, extra: resume })).toThrow("Unknown");
  for (const value of [null, true, "pass", {}, { pass: " " }, { pass: "TODO" }, { fail: "Two" }, { ...denial, ...resume }]) {
    expect(() => check({ resume: value, denial })).toThrow("checks.resume");
  }
});
