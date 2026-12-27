import { expect, test } from "bun:test";
import { leadChecks } from "../../src/pilot/submission";
import plan from "../fixtures/pilot/session-renewal.json";
import { openFixture } from "./fixture";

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
  expect(() => leadChecks({ checks: { resume, denial } }, "current", criteria)).toThrow("Copy submissionId");
  expect(() => leadChecks({ submissionId: "old", checks: { resume, denial } }, "current", criteria)).toThrow("Stale");
  expect(() => check({ resume })).toThrow("denial");
  expect(() => check({ resume, denial, extra: resume })).toThrow("Unknown");
  for (const value of [null, true, "pass", {}, { pass: " " }, { pass: "TODO" }, { fail: "Two" }, { ...denial, ...resume }]) {
    expect(() => check({ resume: value, denial })).toThrow("checks.resume");
  }
});

test("only the lead can check a revision, return all failures and verify every correction again", () => {
  const data = structuredClone(plan);
  data.pilot.tasks.docs.criteria = criteria;
  const f = openFixture(data);
  try {
    const task = "docs";
    const worker = f.worker(task);
    expect(f.call(worker, "claim").guidance).toMatchObject({ reason: expect.stringContaining("keeping criteriaRevision") });
    const submit = () => String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "report", summary: "Both paths", evidence: { resume: "trace A", denial: "trace B" },
    } }).submission);
    const verify = (ref: string, checks: unknown) => ({ task, ref, input: { submissionId: ref, checks } });
    const first = verify(submit(), { resume: { fix: "Send once" }, denial });
    expect(() => f.call(worker, "verify", first)).toThrow("lead");
    expect(() => f.call(f.lead, "accept", { task, ref: first.ref, text: "OK" })).toThrow("checks.json");
    expect(() => f.call(f.lead, "accept", first)).toThrow("corrections");
    const guide = f.call(f.lead, "brief", { task, guided: true });
    expect(guide).toMatchObject({
      template: { submissionId: first.ref, checks: { resume: null, denial: null } },
      guidance: { action: "verify", inputs: ["--file checks.json"] },
    });
    expect(guide.steps).toContainEqual(expect.stringContaining("Check denial."));
    const request = { ...first, requestId: "first" };
    const returned = f.call(f.lead, "verify", request);
    expect(returned).toMatchObject({ state: "returned", worker: task, handoff: expect.stringContaining("Wake") });
    expect(f.call(f.lead, "verify", request)).toEqual(returned);
    expect(f.call(f.lead, "resume").tasks).toContainEqual(expect.objectContaining({ state: "returned", worker: task }));
    const resumed = f.call(worker, "resume");
    expect(resumed.guidance).toMatchObject({ reason: expect.stringContaining("Retest every criterion") });
    expect(resumed.feedback).toMatchObject({
      checks: first.input.checks, reason: "resume: Send once\ndenial: Lost the action. Keep it on denial.",
    });
    const second = verify(submit(), { resume, denial });
    expect(() => f.call(f.lead, "verify", first)).toThrow("stale");
    expect(() => f.call(f.lead, "verify", { ...second, input: first.input })).toThrow("Stale");
    expect(f.call(f.lead, "verify", second).state).toBe("returned");
    const third = verify(submit(), { resume, denial: { pass: "Saved action retained" } });
    expect(() => f.call(f.lead, "verify", verify(third.ref, { denial }))).toThrow("resume");
    expect(f.call(f.lead, "verify", third).state).toBe("accepted");
    expect(f.call(f.lead, "verify", third).state).toBe("accepted");
    expect(f.call(f.lead, "history", { task }).verdicts).toMatchObject([first, second, third].map(({ ref, input }) =>
      ({ submissionId: ref, checks: input.checks })));
  } finally { f.close(); }
});
