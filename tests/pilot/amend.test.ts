import { expect, test } from "bun:test";
import fixture from "../fixtures/pilot/session-renewal.json";
import { readPilotOverview } from "../../src/pilot/workflow";
import { openFixture } from "./fixture";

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
