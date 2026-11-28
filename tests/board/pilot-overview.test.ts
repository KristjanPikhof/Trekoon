import { expect, test } from "bun:test";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { renderPilotWorkspace } from "../../src/board/assets/components/PilotReview.js";
// @ts-expect-error The browser asset modules are plain JavaScript.
import { applySnapshotDelta, normalizeSnapshot } from "../../src/board/assets/state/utils.js";

test("pilot updates preserve legacy snapshots and show the goal before review and task readiness", () => {
  const epic = { id: "e", title: "Renewal", version: 1 };
  const snapshot = normalizeSnapshot({ epics: [epic] });
  expect(snapshot.epics[0]).not.toHaveProperty("pilot");
  const pilot = {
    goal: "Resume once after renewal", criteria: [{ outcome: "Failure shows sign-in" }], decisions: [],
    tasks: [{ id: "ui", title: "Renewal UI", state: "review", blockers: [], criteria: [] },
      { id: "docs", title: "Help page", state: "ready", blockers: [], criteria: [] },
      { id: "other", title: "Consumer", state: "blocked", blockers: ["Needs the agreed interface"], criteria: [] }],
  };
  const updated = normalizeSnapshot(applySnapshotDelta(snapshot, { epics: [{ ...epic, pilot }] }));
  const html = renderPilotWorkspace(updated.epics[0], updated.epics);
  expect(html.indexOf(pilot.goal)).toBeLessThan(html.indexOf("Needs a decision"));
  for (const text of ["Failure shows sign-in", "Needs the agreed interface", 'data-task-id="ui"', "Review submission", "Available"]) {
    expect(html).toContain(text);
  }
});

test("a delayed steering response cannot replace newer worker progress on the same epic", () => {
  const epic = { id: "e", pilot: { version: 5 } };
  const updated = applySnapshotDelta({ epics: [epic] }, { epics: [{ ...epic, pilot: { version: 4 } }] });
  expect(updated.epics[0].pilot.version).toBe(5);
});
