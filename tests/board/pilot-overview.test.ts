import { expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openWorksheetFixture } from "./worksheet-fixture";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { applySnapshotDelta, normalizeSnapshot } from "../../src/board/assets/state/utils.js";

test("pilot updates preserve legacy snapshots and propagate goals, review and task readiness", () => {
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
  expect(updated.epics[0].pilot).toEqual(pilot);
});

test("a delayed steering response cannot replace newer worker progress on the same epic", () => {
  const epic = { id: "e", pilot: { version: 5 } };
  const updated = applySnapshotDelta({ epics: [epic] }, { epics: [{ ...epic, pilot: { version: 4 } }] });
  expect(updated.epics[0].pilot.version).toBe(5);
});

test("requirements and reviewer and lead decisions stay with the submitted revision", async () => {
  const f = openWorksheetFixture();
  try {
    const domain = new TrackerDomain(f.db);
    const task = () => buildBoardSnapshot(domain).epics.find(e => e.id === f.id)!.pilot!.tasks.find(t => t.id === f.ids.export)!;
    const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "board" });
    const read = async () => {
      const response = await handle(new Request(`http://board.test/api/epics/${f.id}/tasks/${f.ids.export}/reviews`,
        { headers: { authorization: "Bearer board" } }));
      expect(response.status).toBe(200);
      return (await response.json()).data;
    };
    expect((await read()).review).toMatchObject({ required: true, reviewer: null, decision: null });
    f.advanceTo("returned");
    expect(task().submissionVerdict?.decision).toBe("return");
    expect(JSON.stringify(await read()).match(/The last exercise is clipped\./gu)).toHaveLength(1);
    f.advanceTo("corrected");
    const corrected = await read();
    expect(corrected).toMatchObject({ state: "review", currentSubmissionNumber: 2,
      review: { required: true, reviewer: "Rae", decision: "approve" } });
    expect(corrected.rounds[1].verdict).toBeNull();
    expect(task().submissionVerdict).toBeNull();
    f.advanceTo("six");
    const accepted = await read();
    const [first, second] = accepted.rounds;
    expect(first).toMatchObject({ submissionNumber: 1, criteriaRevision: 1, resolvedBy: 2, author: "Luna",
      review: { actor: "Rae", decision: "request-changes", criterion: "result" },
      verdict: { actor: "lead", decision: "return", criterion: "result" } });
    expect(JSON.stringify(accepted).match(/The last exercise is clipped\./gu)).toHaveLength(1);
    expect(first.evidence.result).toMatchObject({ status: "note", href: null });
    expect(first.artifact.href).not.toBe(second.artifact.href);
    expect(second.verdict).toMatchObject({ submissionId: second.id, decision: "accept",
      checks: { result: { pass: "Checked the teacher workflow with both copies." } } });
    expect(second.criteria).toEqual(task().criteria);
    expect(task()).not.toHaveProperty("rounds");
    f.advanceTo("reopened");
    const reopened = await read();
    expect(reopened.currentSubmissionNumber).toBeNull();
    expect(reopened.rounds[1]).toMatchObject({ verdict: second.verdict, resolvedBy: null,
      reopenedBy: { actor: "lead", at: Date.parse("2026-12-23T14:00:00+02:00"), reason: expect.stringContaining("Landscape printing") } });
    expect(task().submissionVerdict).toBeNull();
    f.advanceTo("recovered");
    const recovered = await read();
    expect(recovered.currentSubmissionNumber).toBe(3);
    expect(recovered.rounds[0].resolvedBy).toBe(2);
    expect(recovered.rounds[1]).toMatchObject({ reopenedBy: reopened.rounds[1].reopenedBy, resolvedBy: 3 });
    f.call(f.lead, "criteria", { task: "export", text: "Check larger paper too.",
      input: [{ id: "size", outcome: "Fits A3.", proof: "Print an A3 sheet." }] });
    const changed = await read();
    expect(changed.rounds[2].reopenedBy).toBeNull();
    expect(changed.criteria[0].id).toBe("size");
    expect(changed.rounds[0].criteria).toEqual(second.criteria);
    expect(changed.currentSubmissionNumber).toBeNull();
    expect(JSON.stringify(changed)).not.toMatch(/sha256|assignment|snapshot|secret|\.trekoon\//u);
  } finally { f.close(); }
});
