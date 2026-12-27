import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createIdea, getIdea, linkIdeasToEpic } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { readRole } from "../../src/pilot/role";
import { readPilotOverview } from "../../src/pilot/workflow";
import { writeTransaction } from "../../src/storage/database";
import fixture from "../fixtures/pilot/session-renewal.json";
import { approval, openFixture } from "./fixture";

test("review the exact revision, return one criterion, release a usable dependency and close with proof", () => {
  const f = openFixture();
  const payload = (evidence: Record<string, string>, criteriaRevision = 1) => ({
    criteriaRevision,
    artifact: "fixture v2",
    summary: "Verified change",
    evidence,
  });
  try {
    const api = f.worker("api");
    f.call(api, "claim");
    const apiSub = String(f.call(api, "submit", { input: payload({ contract: "note: Verified both responses" }) }).submission);
    f.call(f.lead, "resolve", { ref: "0", text: "Use /sign-in." });
    const accept = (task: string, ref: string) =>
      f.call(f.lead, "accept", approval(task, ref));
    expect(() => f.call(api, "accept", approval("api", apiSub))).toThrow("lead");
    accept("api", apiSub);
    expect(() => f.worker("ui")).toThrow("held");
    expect(() => f.call(f.lead, "deliver", { task: "api", ref: apiSub, target: "fixture-v2.json" })).toThrow(
      "unavailable",
    );
    writeFileSync(join(f.cwd, "fixture-v2.json"), "verified renewal and denial");
    f.call(f.lead, "deliver", { task: "api", ref: apiSub, target: "fixture-v2.json" });
    const ui = f.worker("ui");
    writeFileSync(join(f.cwd, "fixture-v2.json"), "changed");
    expect(readPilotOverview(f.db, f.id)!.tasks.find((t) => t.id === ui.taskId)?.state).toBe("blocked");
    expect(() => f.call(ui, "claim")).toThrow("missing or changed");
    writeFileSync(join(f.cwd, "fixture-v2.json"), "verified renewal and denial");
    expect(f.call(ui, "claim").decisions).toEqual([{
      question: "Which sign-in route handles a denial?",
      answer: "Use /sign-in.",
    }]);
    expect(f.call(api, "resume").decisions).toEqual([]);
    const first = String(f.call(ui, "submit", { input: payload({ resume: "note: One renewal request" }) }).submission);
    expect(f.call(f.lead, "brief", { task: "ui" })).toMatchObject({ acceptanceBlockers: ["Missing proof for denial"], next: "return" });
    expect(() => accept("ui", first)).toThrow("denial");
    f.call(f.lead, "return", { task: "ui", ref: first, criterion: "denial", text: "Show sign-in on denial." });
    const second = String(
      f.call(ui, "submit", { input: payload({ resume: "note: One renewal request", denial: "note: Denial opens sign-in" }) }).submission,
    );
    expect(() => accept("ui", first)).toThrow("stale");
    f.db.exec(
      "CREATE TRIGGER fail_review BEFORE UPDATE ON pilot_epics BEGIN SELECT RAISE(ABORT,'test rollback'); END;",
    );
    expect(() => accept("ui", second)).toThrow("test rollback");
    expect(readPilotOverview(f.db, f.id)!.tasks.find((t) => t.id === ui.taskId)?.state).toBe("review");
    f.db.exec("DROP TRIGGER fail_review");
    accept("ui", second);
    accept("ui", second);
    expect(f.call(f.lead, "history", { task: "ui" }).verdicts).toHaveLength(2);
    expect(() => f.call(f.lead, "close", { input: { journey: "full run" } })).toThrow("every promised");
    f.call(f.lead, "self", { task: "docs" });
    f.call(f.lead, "claim", { task: "docs" });
    const submitted = f.call(f.lead, "submit", { task: "docs", input: payload({ guide: "guide@2" }) });
    expect(submitted.next).toMatch(/^trekoon --toon pilot resume .* --task /);
    const docs = String(submitted.submission);
    accept("docs", docs);
    const ready = f.call(f.lead, "resume");
    expect(ready.featureCriteria).toEqual(fixture.pilot.criteria);
    expect(ready.guidance).toMatchObject({ action: "close", reason: expect.stringContaining("proof type") });
    const input = { version: ready.version, revision: "integrated-v2", observed: "One renewal, denial opens sign-in",
      proof: { journey: "./journey.log" } };
    const close = (data: unknown) => f.call(f.lead, "close", { input: data });
    const events = () => f.db.query("SELECT count(*) AS n FROM events").get();
    const before = events();
    for (const proof of [{}, { ...input.proof, extra: "unsupported" }]) {
      expect(() => close({ ...input, proof })).toThrow();
    }
    expect(() => close({ journey: "./historic.log" })).toThrow(/proof.journey.*--view guided/);
    expect(() => close({ ...input, proof: { journey: "./missing.log" } })).toThrow("proof.journey");
    expect(() => close({ ...input, proof: { journey: "All tasks approved" } })).toThrow("integrated run");
    expect(f.call(f.lead, "resume")).toEqual(ready);
    expect(events()).toEqual(before);
    writeFileSync(join(f.cwd, "journey.log"), input.observed);
    expect(() => close({ ...input, version: 0 })).toThrow("version");
    const done = close(input);
    expect(done).toMatchObject({ state: "accepted", closure: { verifiedBy: "lead", submissions: { ui: second, docs } } });
    const recorded = events();
    expect(close(input)).toEqual(done);
    expect(() => close({ ...input, revision: "different" })).toThrow("Already closed");
    expect(events()).toEqual(recorded);
    expect(f.call(f.lead, "resume").closure).toEqual(done.closure);
    f.call(f.lead, "reopen", { task: "api", text: "Changed response format." });
    expect(readPilotOverview(f.db, f.id)!.tasks.find((t) => t.id === ui.taskId)?.state).toBe("paused");
  } finally {
    f.close();
  }
});

test("revised criteria require fresh evidence and a separate reviewer when planned", () => {
  const data = structuredClone(fixture);
  Object.assign(data.pilot.tasks.api, { independentReview: true });
  const f = openFixture(data);
  try {
    const api = f.worker("api");
    f.call(api, "claim");
    const input = {
      criteriaRevision: 1,
      artifact: "contract v1",
      summary: "Renewal contract",
      evidence: { contract: "fixture" },
    };
    const first = String(f.call(api, "submit", { input }).submission);
    const args = { task: "api", ref: first, text: "Verified" };
    expect(() => f.call(f.lead, "accept", args)).toThrow("independent");
    for (const id of ["--ref", "-v", "-h"]) {
      expect(() => f.call(f.lead, "criteria", { task: "api", text: "Change verification",
        input: [{ ...data.pilot.tasks.api.criteria[0], id }] })).toThrow("criterion ID");
    }
    f.call(f.lead, "criteria", { task: "api", input: data.pilot.tasks.api.criteria, text: "Approved correction" });
    expect(() => f.call(f.lead, "accept", args)).toThrow("stale");
    const revised = f.call(api, "submit", { input: { ...input, criteriaRevision: 2 } });
    expect(revised.next).toBe("await independent review");
    args.ref = String(revised.submission);
    const path = join(f.cwd, "reviewer");
    f.call(f.lead, "reviewer", { task: "api", name: "checker", roleOut: path });
    const reviewer = readRole(path);
    const vote = (decision: string, criterion?: string) =>
      f.call(reviewer, "review", { ...args, decision, ...(criterion ? { criterion } : {}) });
    const brief = () => f.call(f.lead, "brief", { task: "api" });
    expect(brief()).toMatchObject({
      review: { required: true, reviewer: "checker", decision: null },
      submission: { id: args.ref }, next: "await independent review",
    });
    const before = f.call(f.lead, "history");
    expect(() => f.call(reviewer, "review", args)).toThrow("--decision approve");
    expect(() => vote("maybe")).toThrow("--decision");
    expect(() => vote("request-changes", "invalid")).toThrow("--criterion");
    expect(() => f.call(api, "review", { ...args, decision: "approve" })).toThrow("independent");
    expect(f.call(f.lead, "history")).toEqual(before);
    args.text = "Denial case missing";
    vote("request-changes", "contract");
    for (let i = 0; i < 6; i++) {
      f.call(api, "send", { target: "lead", text: "Update", requestId: "update-" + i });
    }
    expect(brief()).toMatchObject({
      review: { criterion: "contract", reason: "Denial case missing", decision: "request-changes" }, next: "return",
    });
    expect(f.call(reviewer, "resume").next).toBe("await lead review");
    const rejected = f.call(f.lead, "history");
    expect(() => vote("approve")).toThrow("already");
    expect(() => f.call(f.lead, "accept", args)).toThrow("requested changes");
    expect(() => f.call(f.lead, "deliver", args)).toThrow("accepted");
    expect(f.call(f.lead, "history")).toEqual(rejected);
    f.call(f.lead, "return", { ...args, criterion: "contract" });
    const prior = args.ref;
    args.ref = String(f.call(api, "submit", { input: { ...input, criteriaRevision: 2 } }).submission);
    expect(() => f.call(reviewer, "review", { ...args, decision: "approve", ref: prior })).toThrow("stale");
    expect(() => f.call(f.lead, "accept", args)).toThrow("independent");
    args.text = "Both cases present";
    const approved = { ...args, decision: "approve", requestId: "review-final" };
    const events = () => f.db.query("SELECT COUNT(*) AS n FROM events").get();
    const recorded = f.call(reviewer, "review", approved);
    const count = events();
    expect(f.call(reviewer, "review", approved)).toEqual(recorded);
    expect(() => f.call(reviewer, "review", { ...approved, text: "Different" })).toThrow("different write");
    expect(events()).toEqual(count);
    expect(brief()).toMatchObject({ acceptanceBlockers: [], next: "verify" });
    expect(f.call(f.lead, "accept", approval(args.task, args.ref)).state).toBe("accepted");
    expect(f.call(reviewer, "resume")).toMatchObject({ next: "complete", guidance: { action: "complete" } });
  } finally {
    f.close();
  }
});

test("a lead cannot accept a local proof file replaced after submission", () => {
  const f = openFixture();
  try {
    const api = f.worker("api");
    f.call(api, "claim");
    writeFileSync(join(f.cwd, "responses.json"), "renewal v1");
    const result = f.call(api, "submit", {
      input: {
        criteriaRevision: 1,
        summary: "Verified contract",
        artifact: "responses.json",
        evidence: { contract: "responses.json" },
      },
    });
    writeFileSync(join(f.cwd, "responses.json"), "unreviewed replacement");
    expect(() => f.call(f.lead, "accept", approval("api", result.submission)))
      .toThrow("evidence changed");
    expect(f.call(api, "resume").state).toBe("review");
    expect(readPilotOverview(f.db, f.id)!.tasks.find((t) => t.id === api.taskId)?.submission).not.toHaveProperty(
      "files",
    );
    writeFileSync(join(f.cwd, "responses.json"), "renewal v1");
    f.call(f.lead, "accept", approval("api", result.submission));
    writeFileSync(join(f.cwd, "other.json"), "unrelated file");
    expect(() => f.call(f.lead, "deliver", { task: "api", ref: String(result.submission), target: "other.json" }))
      .toThrow("exact copy");
    writeFileSync(join(f.cwd, "responses.json"), "unreviewed replacement");
    expect(() =>
      f.call(f.lead, "deliver", { task: "api", ref: String(result.submission), target: "responses.json" })
    ).toThrow("evidence changed");
  } finally {
    f.close();
  }
});

test("closing twice compares the external receipt that was verified, including its revision", () => {
  const f = openFixture({ ...fixture, tasks: [fixture.tasks[2]], deps: [],
    pilot: { ...fixture.pilot, tasks: { docs: fixture.pilot.tasks.docs }, questions: [], deliverables: [] } });
  try {
    const idea = createIdea(f.db, f.cwd, { title: "Guide" });
    const taskIds = [f.graph.pilot!.tasks.docs!.id];
    writeTransaction(f.db, () => linkIdeasToEpic(f.db, f.cwd, f.id, [{ ideaId: idea.id, revision: 1, taskIds }]));
    const worker = f.worker("docs");
    f.call(worker, "claim");
    const result = f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: "guide-v1",
      summary: "Checked", evidence: { guide: "Both responses" } } });
    f.call(f.lead, "accept", approval("docs", result.submission));
    const url = "https://example.test/trace";
    const version = f.call(f.lead, "resume").version;
    const close = (revision: string) => f.call(f.lead, "close", { input: {
      version, revision: "integrated-v1", observed: "Both paths", proof: { journey: url },
      external: { [url]: { revision, accessProof: " Read both traces. " } },
    } });
    expect(getIdea(f.db, idea.id).status).toBe("planned");
    const first = close(" run-1 ");
    expect(close(" run-1 ")).toEqual(first);
    expect(getIdea(f.db, idea.id)).toMatchObject({ status: "archived", revision: 3, epicId: f.id, taskIds });
    expect(f.db.query("SELECT id FROM events WHERE entity_id=? AND operation='idea.archived'").all(idea.id)).toHaveLength(1);
    expect(() => close(" run-2 ")).toThrow("Already closed");

    // Older versions left the source idea planned even after the lead closed the epic.
    const legacy = createIdea(f.db, f.cwd, { title: "Original request" });
    writeTransaction(f.db, () => linkIdeasToEpic(f.db, f.cwd, f.id, [{ ideaId: legacy.id, revision: 1, taskIds }]));
    const writer = new MutationService(f.db, f.cwd);
    const preview = writer.previewEpicArchive(f.id);
    expect(preview.finishedIdeas.map(row => row.id)).toEqual([legacy.id]);
    writer.archiveEpic(f.id, preview.version, preview.fingerprint, [], "archive");
    expect(getIdea(f.db, legacy.id)).toMatchObject({ status: "archived", revision: 3, epicId: f.id, taskIds });
    expect(close(" run-1 ")).toEqual(first);
  } finally { f.close(); }
});
