import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { pilotActivity, readConversationActivity } from "../../src/board/conversation-activity";
import { MutationService } from "../../src/domain/mutation-service";
import { loadPilot } from "../../src/pilot/workflow";
import { openTrekoonDatabase } from "../../src/storage/database";
import { approval, openFixture } from "../pilot/fixture";
import { openWorksheetFixture } from "./worksheet-fixture";

test("conversation activity reports recorded status changes once and excludes description edits", () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-activity-"));
  const storage = openTrekoonDatabase(cwd);
  try {
    const tracker = new MutationService(storage.db, cwd);
    const epic = tracker.createEpic({ title: "Reading", description: "Save position" });
    const task = tracker.createTask({ epicId: epic.id, title: "Restore", description: "Use paragraph ID" });
    tracker.updateTask(task.id, { status: "in_progress" });
    tracker.updateTask(task.id, { description: "Use nearest paragraph" });
    tracker.updateTask(task.id, { status: "done" });
    expect(readConversationActivity(storage.db, epic.id)).toEqual([
      expect.objectContaining({ taskId: task.id, status: "in_progress" }),
      expect.objectContaining({ taskId: task.id, status: "done" }),
    ]);
    expect(readConversationActivity(storage.db, "another-epic")).toEqual([]);
  } finally {
    storage.close();
    rmSync(cwd, { force: true, recursive: true });
  }
});

test("the worker submission and lead acceptance are separate recorded events", () => {
  const fixture = openFixture();
  try {
    const worker = fixture.worker("api", "Mira");
    fixture.call(worker, "claim");
    const submission = fixture.call(worker, "submit", { input: {
      criteriaRevision: 1, summary: "Published the renewal contract", artifact: "contract v1",
      evidence: { contract: "verified the renewal response" },
    } });
    fixture.call(fixture.lead, "accept", approval("api", submission.submission));

    const events = readConversationActivity(fixture.db, fixture.id).filter(event => event.taskId === worker.taskId);
    expect(events.filter(event => event.actor).map(({ status, actor }) => [status, actor])).toEqual([
      ["assign", fixture.lead.name], ["claim", "Mira"], ["submit", "Mira"], ["accept", fixture.lead.name],
    ]);
    expect(events.some(event => event.status === "done")).toBe(false);
  } finally {
    fixture.close();
  }
});

test("manual progress survives lead assignment and a later approval with no count change", () => {
  const f = openFixture();
  try {
    const worker = f.worker("docs");
    f.call(worker, "claim");
    const { submission } = f.call(worker, "submit", { input: { criteriaRevision: 1, summary: "Checked the guide",
      artifact: "guide-v1", evidence: { guide: "note: Both outcomes" } } });
    f.call(f.lead, "verify", approval("docs", submission));
    const pilot = loadPilot(f.db, f.id)!;
    const { history } = pilot.state;
    const manual = { actor: "board user", task: worker.taskId, action: "manual status", detail: "accepted" };
    history.splice(-1, 0, { ...manual, previousStatus: "review", at: history.at(-1)!.at });
    const approvalProgress = () => pilotActivity(pilot).find(event => event.status === "accept")?.progress;
    expect(approvalProgress()).toEqual({ before: 1, after: 1, total: 3 });
    history.unshift({ ...manual, previousStatus: "ready", at: 1 });
    expect(pilotActivity(pilot)[0]?.progress).toEqual({ before: 0, after: 1, total: 3 });
    expect(approvalProgress()).toEqual({ before: 1, after: 1, total: 3 });
    history.splice(1, 1); // Truncated history still cannot establish the initial count.
    expect(approvalProgress()).toBeUndefined();
  } finally { f.close(); }
});

test("reopening links only the last recorded acceptance of that task in tracker order", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("recovered");
    f.call(f.lead, "reopen", { task: "export", text: "Check the footer." });
    const pilot = loadPilot(f.db, f.id)!;
    for (const event of pilot.state.history) event.at = 1000;
    const links = () => pilotActivity(pilot).filter(e => e.status === "reopen").map(e => e.submissionNumber);
    expect(links()).toEqual([2, 3]);
    const [first, second] = pilot.state.history.filter(e => e.task === f.ids.export && e.action === "accept");
    first!.action = "return";
    second!.action = "criteria";
    expect(links()).toEqual([undefined, undefined]);
    first!.action = "accept";
    first!.detail = pilot.state.tasks[f.ids.source]!.submissions[0]!.id;
    expect(links()[0]).toBeUndefined();
  } finally { f.close(); }
});

test("a return with no matching findings keeps its reason and omits checks", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("returned");
    const pilot = loadPilot(f.db, f.id)!;
    const verdict = pilot.state.tasks[f.ids.export]!.verdicts[0]!;
    for (const checks of [{}, { result: { pass: "Visible" } }]) {
      verdict.checks = checks;
      const event = pilotActivity(pilot).find(e => e.status === "return")!;
      expect(event.reason).toBe("Move the last exercise onto a new page.");
      expect(event).not.toHaveProperty("checks");
    }
  } finally { f.close(); }
});
