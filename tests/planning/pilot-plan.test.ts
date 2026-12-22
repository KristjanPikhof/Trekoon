import { describe, expect, test } from "bun:test";

import { parseEpicFilePlan } from "../../src/commands/epic-from-file";
import { pilotReadiness } from "../../src/planning/pilot-plan";
import fixture from "../fixtures/pilot/session-renewal.json";

function readiness(input: unknown) {
  const parsed = parseEpicFilePlan(JSON.stringify(input));
  if (!parsed.ok) throw Error(JSON.stringify(parsed.issues));
  return pilotReadiness(parsed.plan.pilot!);
}

describe("pilot readiness", () => {
  test("a local question holds UI while API and Docs have usable criteria and proof", () => {
    const partial = readiness(fixture);
    expect(partial.status).toBe("partial");
    expect(partial.tasks).toEqual({ api: [], docs: [], ui: [fixture.pilot.questions[0]!.text] });
    expect(readiness({ ...fixture, pilot: { ...fixture.pilot, questions: [] } }).status).toBe("ready");
  });

  test("a feature-wide question holds every task", () => {
    const result = readiness({ ...fixture, pilot: { ...fixture.pilot, questions: [{text:"Which protocol?"}] } });
    expect(result.holds).toEqual(["Which protocol?"]);
    expect(result.status).toBe("draft");
  });

  test("placeholder criteria, missing evidence and missing deliverables stay editable as drafts", () => {
    const result = readiness({
      ...fixture, pilot: {
        ...fixture.pilot, outcome:"TBD", criteria:[{id:"journey",outcome:"TBD",proof:""}],
        deliverables:[], questions:[], tasks: {},
      },
    });
    expect(result.status).toBe("draft");
    expect(result.holds).toContain("Define the intended feature outcome.");
    expect(result.holds).toContain("Define the expected proof for criterion journey.");
    expect(result.tasks.ui).toContain("Define the result supplied by api.");
    expect(result.tasks.api).toContain("Define at least one success criterion.");
  });

  test.each([
    ["unknown question task", { questions:[{text:"Needs clarification", tasks:["missing"]}] }],
    ["unknown task spec", { tasks:{ missing:{} } }],
    ["wrong dependency direction", { deliverables:[{source:"api",dependsOn:"ui",result:"Fixture"}] }],
    ["duplicate criterion", { criteria:[{id:"one"}, {id:"one"}] }],
    ["criterion consumed as a CLI option", { tasks: { api: { criteria: [{ id: "--help" }] } } }],
    ["unrecognized plan field", { successs:"Misspelled" }],
    ["invalid input type", { decisions:"Already decided" }],
  ])("rejects %s without saving a misleading plan", (_name, invalid) => {
    expect(parseEpicFilePlan(JSON.stringify({ ...fixture, pilot: {...fixture.pilot, ...invalid} })).ok).toBe(false);
  });

  test("a bounded investigation with observable proof can run before the dependent decision", () => {
    const input = {
      ...fixture,
      tasks:[{key:"investigate", title:"Check retry support", description:"Determine whether renewal preserves the original action."}],
      deps:[], pilot:{
        ...fixture.pilot, tasks:{ investigate:{ criteria:[{id:"finding", outcome:"Record which client versions support retries.", proof:"A fixture for each version."}] } },
        deliverables:[], questions:[],
      },
    };
    expect(readiness(input).status).toBe("ready");
  });
});
