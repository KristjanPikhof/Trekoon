import { mkdirSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { renderPilotTask } from "../../src/board/assets/components/PilotReview.js";
import { createBoardEventBus } from "../../src/board/event-bus";
import { publicBoardField } from "../../src/board/public-text";
import { createBoardApiHandler } from "../../src/board/routes";
import { buildBoardSnapshotDelta } from "../../src/board/snapshot";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { readEvidenceFile, snapshotFile } from "../../src/pilot/artifact-file";
import { readRole } from "../../src/pilot/role";
import { loadPilot } from "../../src/pilot/workflow";
import { withPilotWrite } from "../../src/storage/pilot-guards";
import { openFixture } from "../pilot/fixture";
import { openWorksheetFixture, worksheetPlan } from "./worksheet-fixture";

function client(f: ReturnType<typeof openFixture>) {
  const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture" });
  return (path: string, authorized = true) => handle(new Request("http://board.test" + path, {
    headers: authorized ? { authorization: "Bearer fixture" } : {},
  }));
}

async function snapshotResponses(f: ReturnType<typeof openFixture>): Promise<string[]> {
  const eventBus = createBoardEventBus();
  try {
    const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture", eventBus });
    const get = (path: string) => handle(new Request("http://board.test" + path, { headers: { cookie: "trekoon_board_session=fixture" } }));
    const reader = (await get("/api/snapshot/stream")).body!.getReader();
    try {
      const frame = async () => new TextDecoder().decode((await reader.read()).value);
      const initial = await frame();
      eventBus.publishSnapshotDelta(buildBoardSnapshotDelta(new TrackerDomain(f.db), { epicIds: [f.id] }));
      return [initial, await frame(), await (await get("/api/snapshot")).text()];
    } finally { await reader.cancel(); }
  } finally { eventBus.close(); }
}

test("an attachment is bound to the task, submission and verified bytes, including historical downloads", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const get = client(f);
    const base = `/api/epics/${f.id}/tasks/${f.ids.export}/reviews`;
    const closure = `/api/epics/${f.id}/closure`;
    const rounds = async () => (await (await get(base)).json()).data.rounds;
    const [first, second] = await rounds();
    const href = first.artifact.href;
    const proof = (await (await get(closure)).json()).data.closure.proof.print;
    for (const url of [base, href, closure, proof.href]) expect((await get(url, false)).status).toBe(401);
    expect(await (await get(href)).text()).toBe(first.summary);
    expect(await (await get(second.artifact.href)).text()).toBe(second.summary);
    for (const bad of [href.replace(f.ids.export, f.ids.preview), href.replace(f.id, f.ordinary.id),
      href.replace(first.id, "abc"), href.replace("/files/0", "/files/1"), href + "?path=PRIVATE-MARKER",
      href.replace("/files/0", "/files/%2E%2E%2FPRIVATE-MARKER"), proof.href.replace(/closure\/\d+/u, "closure/0")]) {
      const response = await get(bad);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("PRIVATE-MARKER");
    }
    const file = join(f.cwd, ".trekoon/evidence/export-1.txt");
    writeFileSync(file, "PRIVATE-MARKER");
    expect((await get(href)).status).toBe(404);
    expect((await rounds())[0].artifact).toMatchObject({ status: "missing", href: null });
    unlinkSync(file);
    expect((await get(href)).status).toBe(404);
    expect((await rounds())[0].artifact.status).toBe("missing");
    expect(await (await get(second.artifact.href)).text()).toBe(second.summary);
    writeFileSync(join(f.cwd, ".trekoon/evidence/print-check.txt"), "PRIVATE-MARKER");
    expect((await get(proof.href)).status).toBe(404);
    expect((await (await get(closure)).json()).data.closure.proof.print.status).toBe("missing");
  } finally { f.close(); }
});

test("paths in prose, symlinks, traversal and private files never grant access", async () => {
  const f = openFixture();
  try {
    const get = client(f);
    const worker = f.worker("api");
    f.call(worker, "claim");
    f.call(f.lead, "reviewer", { task: "api", name: "Reader", roleOut: join(f.cwd, "reviewer") });
    const base = `/api/epics/${f.id}/tasks/${worker.taskId}/reviews`;
    const dir = join(f.cwd, ".trekoon/evidence");
    mkdirSync(dir);
    const hidden = join(f.cwd, "PRIVATE-MARKER.txt");
    writeFileSync(hidden, "PRIVATE-MARKER");
    symlinkSync(hidden, join(dir, "link.txt"));
    symlinkSync(f.cwd, join(dir, "linked"));
    writeFileSync(join(dir, "role.json"), JSON.stringify({ secret: worker.secret }));
    const html = "<script>document.title='attachment'</script>";
    writeFileSync(join(dir, "report.html"), html);
    const roles = [hidden, ".trekoon/evidence/../../PRIVATE-MARKER.txt", ".trekoon/evidence/link.txt",
      ".trekoon/evidence/linked/PRIVATE-MARKER.txt", ".trekoon/evidence/role.json"];
    for (const ref of [...roles, ".trekoon/evidence/report.html"]) {
      f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: ref, summary: "Review output",
        evidence: { contract: "note: Read .trekoon/evidence/report.html later." } } });
      const snapshot = await (await get("/api/snapshot")).text();
      expect(snapshot).not.toContain("PRIVATE-MARKER");
      expect(snapshot).not.toContain("role.json");
    }
    const response = await get(base);
    const payload = await response.text();
    expect(payload).not.toContain("PRIVATE-MARKER");
    expect(payload).not.toContain(worker.secret);
    expect(payload).not.toContain(f.cwd);
    const { rounds, review } = JSON.parse(payload).data;
    expect(review).toMatchObject({ reviewer: "Reader", decision: null });
    for (const round of rounds.slice(0, -1)) {
      expect(round.artifact).toMatchObject({ status: "local-only", href: null });
      expect(round.evidence.contract).toMatchObject({ status: "note", href: null });
      expect((await get(base + "/" + round.id + "/files/0")).status).toBe(404);
    }
    const download = await get(rounds.at(-1).artifact.href);
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(download.headers.get("content-disposition")).toMatch(/^attachment; filename="evidence-0\.bin"$/u);
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await download.text()).toBe(html);
  } finally { f.close(); }
});

test("the artifact reader rejects a symlink substitution even with identical bytes", () => {
  const f = openFixture();
  try {
    const ref = ".trekoon/evidence/original.txt";
    const path = join(f.cwd, ref);
    mkdirSync(join(f.cwd, ".trekoon/evidence"));
    writeFileSync(path, "Expected");
    const file = { ref, ...snapshotFile(path) };
    expect(readEvidenceFile(f.cwd, file).status).toBe("available");
    unlinkSync(path);
    writeFileSync(join(f.cwd, "outside.txt"), "Expected");
    symlinkSync(join(f.cwd, "outside.txt"), path);
    expect(readEvidenceFile(f.cwd, file).status).toBe("local-only");
    expect(readEvidenceFile(f.cwd, { ...file, ref: "../outside.txt" }).status).toBe("local-only");
  } finally { f.close(); }
});

test("the workspace may use an alias but all evidence components must remain physical", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("six");
    const alias = join(f.cwd, "workspace-alias");
    symlinkSync(f.cwd, alias);
    const ref = ".trekoon/evidence/export-1.txt";
    const path = join(alias, ref);
    const file = { ref, ...snapshotFile(path) };
    expect(readEvidenceFile(realpathSync(f.cwd), file).status).toBe("available");
    expect(readEvidenceFile(f.cwd, { ...file, path: join(alias, ".trekoon/evidence/export-2.txt") }).status).toBe("local-only");
    const get = client({ ...f, cwd: realpathSync(f.cwd) });
    const data = (await (await get(`/api/epics/${f.id}/tasks/${f.ids.export}/reviews`)).json()).data;
    expect(data.rounds[0].artifact.status).toBe("available");
    expect(await (await get(data.rounds[0].artifact.href)).text()).toBe(data.rounds[0].summary);
  } finally { f.close(); }
});

test("a local closure revision never appears in snapshot, conversation or closure evidence", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("accepted");
    const revision = "PRIVATE-MARKER/build.txt";
    mkdirSync(join(f.cwd, "PRIVATE-MARKER"));
    writeFileSync(join(f.cwd, revision), "private build");
    f.call(f.lead, "close", { input: { version: f.call(f.lead, "resume").version,
      revision, observed: "Printed two pages.", proof: { print: "note: Both pages fit." } } });
    const get = client(f);
    for (const url of ["/api/snapshot", `/api/epics/${f.id}/conversation`, `/api/epics/${f.id}/closure`]) {
      const result = await get(url);
      expect(result.status).toBe(200);
      expect(await result.text()).not.toContain("PRIVATE-MARKER");
    }
  } finally { f.close(); }
});

test("a verification return publishes one finding and no duplicate feedback arrays", async () => {
  const f = openFixture();
  try {
    const worker = f.worker("api");
    f.call(worker, "claim");
    const ref = String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Proof files", evidence: { contract: "Latencies" }, summary: "Measured latency",
    } }).submission);
    const fix = "Measure an expired session too.";
    f.call(f.lead, "verify", { task: "api", ref, input: { submissionId: ref, checks: { contract: { fix } } } });
    const get = client(f);
    const result = await (await get(`/api/epics/${f.id}/tasks/${worker.taskId}/reviews`)).json();
    expect(JSON.stringify(result).split(fix)).toHaveLength(2);
    expect(result.data.rounds[0].verdict.checks.contract.fix).toBe(fix);
    const snapshot = (await (await get("/api/snapshot")).json()).data.snapshot;
    const task = snapshot.epics[0].pilot.tasks[0];
    expect(task.feedbackHistory).toEqual([]);
    expect(task.feedback).toEqual([]);
    expect(task.submissionVerdict.decision).toBe("return");
    expect(snapshot.epics[0].progress.tasks[worker.taskId!].reason).toBe("contract: " + fix);
  } finally { f.close(); }
});

test("a verified return masks sensitive multiline fixes in progress and retains ordinary checks", async () => {
  const plan = structuredClone(worksheetPlan);
  for (const id of ["token", "cookie"]) {
    plan.pilot.tasks.source!.criteria.push({ id, outcome: "The session is valid.", proof: "Check renewal." });
  }
  const f = openWorksheetFixture({ plan });
  try {
    const task = "source";
    const worker = f.worker(task);
    f.call(worker, "claim");
    const ref = String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Worksheet", summary: "Chose a set.",
      evidence: { result: "note: Compared sets.", token: "note: Checked renewal.", cookie: "note: Checked expiry." },
    } }).submission);
    const fix = "Retry with a larger set.";
    const checks = { result: { fix }, token: { fix: "note: PRIVATE secret body" }, cookie: { fix: "note:PRIVATE\nPRIVATE next line" } };
    f.call(f.lead, "verify", { task, ref, input: { submissionId: ref, checks } });
    const get = client(f);
    const base = "/api/epics/" + f.id;
    const snapshots = await snapshotResponses(f);
    for (const text of [...snapshots, await (await get(base + "/conversation")).text(),
      await (await get(base + "/tasks/" + worker.taskId + "/reviews")).text()]) {
      expect(text).not.toContain("PRIVATE");
      expect(text).toContain(fix);
    }
    const epic = JSON.parse(snapshots[2]!).data.snapshot.epics.find((e: { id: string }) => e.id === f.id);
    expect(epic.progress.tasks[f.ids.source]).toMatchObject({ state: "returned", reason: "REDACTED" });
    expect(loadPilot(f.db, f.id)!.state.tasks[f.ids.source]!.verdicts[0]!.checks).toEqual(checks);
  } finally { f.close(); }
});

test("a sensitive pass leaves an ordinary return instruction visible when review details are unavailable", async () => {
  const plan = structuredClone(worksheetPlan);
  plan.pilot.tasks.source!.criteria.push({ id: "session_id", outcome: "The session is valid.", proof: "Check renewal." });
  const f = openWorksheetFixture({ plan });
  try {
    const task = "source";
    const worker = f.worker(task);
    f.call(worker, "claim");
    const ref = String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Worksheet", summary: "Chose a set.",
      evidence: { result: "note: Compared sets.", session_id: "note: Checked renewal." },
    } }).submission);
    const fix = "Retry the page after printing.";
    const checks = { result: { fix }, session_id: { pass: "note: PRIVATE session details" } };
    f.call(f.lead, "verify", { task, ref, input: { submissionId: ref, checks } });
    const snapshots = await snapshotResponses(f);
    for (const text of snapshots) {
      expect(text).not.toContain("PRIVATE");
      expect(text).toContain('"session_id":{"pass":"note: REDACTED"}');
    }
    const epic = JSON.parse(snapshots[2]!).data.snapshot.epics.find((e: { id: string }) => e.id === f.id);
    const returned = epic.pilot.tasks.find((t: { id: string }) => t.id === f.ids.source);
    expect(epic.progress.tasks[f.ids.source].reason).toBe("result: " + fix);
    expect(returned.submissionVerdict.reason).toBe("result: " + fix);
    expect(renderPilotTask(returned, f.id, undefined, undefined, { unavailable: true })).toContain(fix);
  } finally { f.close(); }
});

test("single-criterion review and return notes stay private without adding an Activity label", async () => {
  const plan = structuredClone(worksheetPlan);
  plan.pilot.tasks.source!.criteria[0]!.id = "token";
  const f = openWorksheetFixture({ plan });
  try {
    const task = "source";
    const worker = f.worker(task);
    f.call(worker, "claim");
    const ref = String(f.call(worker, "submit", { input: {
      criteriaRevision: 1, artifact: "Worksheet", summary: "Chose a set.", evidence: { token: "note: Compared sets." },
    } }).submission);
    const roleOut = join(f.cwd, "reviewer.role");
    f.call(f.lead, "reviewer", { task, name: "Reader", roleOut });
    const text = "note: PRIVATE secret body\nPRIVATE next line";
    f.call(readRole(roleOut), "review", { ref, decision: "request-changes", criterion: "token", text });
    const get = client(f);
    const base = "/api/epics/" + f.id;
    for (const action of ["review", "return"]) {
      if (action === "return") f.call(f.lead, "return", { task, ref, criterion: "token", text });
      const activity = await (await get(base + "/conversation")).text();
      for (const body of [...await snapshotResponses(f), activity, await (await get(base + "/tasks/" + worker.taskId + "/reviews")).text()]) {
        expect(body).not.toContain("PRIVATE");
        expect(body).toContain('"reason":"note: REDACTED"');
      }
      const last = JSON.parse(activity).data.activity.at(-1);
      expect(last.status).toBe(action);
      expect(last.criterion).toBe(action === "review" ? "token" : undefined);
    }
    expect(loadPilot(f.db, f.id)!.state.tasks[f.ids.source]!.verdicts[0]!.reason).toBe(text);
  } finally { f.close(); }
});

test("sensitive proof notes stay private in snapshots, stream frames and review details", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const state = loadPilot(f.db, f.id)!.state;
    const task = state.tasks[f.ids.source]!;
    const evidence = task.submissions[0]!.evidence;
    const verdict = task.verdicts[0]!;
    verdict.checks = { token: { pass: "note: PRIVATE secret body" } };
    verdict.reason = "token: note: PRIVATE secret body";
    state.history.find(e => e.task === f.ids.source && e.action === "accept")!.detail = verdict.submissionId + " " + verdict.reason;
    const notes = { token: "note: PRIVATE", cookie: "note:PRIVATE", password: "note: Named PRIVATE", session_id: "note: PRIVATE value" };
    Object.assign(evidence, notes);
    Object.assign(state.featureProof!, notes);
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));
    for (const text of await snapshotResponses(f)) {
      expect(text).not.toContain("PRIVATE");
      expect(text).toContain('"token":{"pass":"note: REDACTED"}');
      for (const id of Object.keys(notes)) expect(text.split(`"${id}":"note: REDACTED"`)).toHaveLength(3);
    }
    const get = client(f);
    const base = "/api/epics/" + f.id;
    const activity = await (await get(base + "/conversation")).text();
    expect(activity).not.toContain("PRIVATE");
    expect(activity).toContain('"checks":{"token":"note: REDACTED"}');
    for (const path of [base + "/tasks/" + f.ids.source + "/reviews", base + "/closure"]) {
      const text = await (await get(path)).text();
      expect(text).not.toContain("PRIVATE");
      for (const id of Object.keys(notes)) expect(text).toContain(`"${id}":{"label":"REDACTED"`);
    }
    expect(loadPilot(f.db, f.id)!.state).toEqual(state);
  } finally { f.close(); }
});

test("sensitive IDs preserve verified file labels and public proof references", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const get = client(f);
    const base = "/api/epics/" + f.id;
    const state = loadPilot(f.db, f.id)!.state;
    const submission = state.tasks[f.ids.source]!.submissions[0]!;
    const refs = ["[local file]", "a".repeat(40), "git:" + "b".repeat(64), "https://example.com/run/123"];
    for (const ref of refs) {
      const file = ref === "[local file]";
      const item = { evidence: { token: ref }, proof: { token: ref } };
      expect(JSON.parse(JSON.stringify(item, publicBoardField))).toEqual(item);
      submission.evidence.token = file ? submission.artifact : ref;
      state.featureProof!.token = file ? state.featureProof!.print! : ref;
      withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));
      const snapshot = (await (await get("/api/snapshot")).json()).data.snapshot;
      const pilot = snapshot.epics.find((e: { id: string }) => e.id === f.id).pilot;
      expect(pilot.tasks[0].submission.evidence.token).toBe(ref);
      expect(pilot.closure.proof.token).toBe(ref);
      const reviews = (await (await get(base + "/tasks/" + f.ids.source + "/reviews")).json()).data;
      const closure = (await (await get(base + "/closure")).json()).data.closure;
      const status = file ? "available" : "reference";
      expect(reviews.rounds[0].evidence.token).toMatchObject({ label: file ? "source-1.txt" : ref, status });
      expect(closure.proof.token).toMatchObject({ label: file ? "print-check.txt" : ref, status });
    }
  } finally { f.close(); }
});

test("private references and malformed checks cannot bypass redaction", () => {
  for (const token of ["note: PRIVATE and more", "https://example.com/?key=PRIVATE", "git:PRIVATE", "https://example.com/ PRIVATE"]) {
    const evidence = { token };
    const checks = { token: { pass: "PRIVATE", status: "available" } };
    expect(JSON.stringify({ evidence, checks }, publicBoardField)).not.toContain("PRIVATE");
  }
  expect(JSON.stringify({ checks: { "eyJheader.eyJbody.PRIVATE": "OK" } }, publicBoardField)).toBe("{}");
});

test("criterion maps preserve arrays, same-named entries and legacy key boundaries", () => {
  for (const key of ["checks", "proof", "evidence"]) {
    const array = ["Visible", "token=PRIVATE"];
    expect(publicBoardField(key, array)).toBe(array);
    const record = { pass: "Visible" };
    const map = publicBoardField("checks", { [key]: record });
    expect(publicBoardField.call(map as object, key, record)).toBe(record);
  }
  const legacy = { checks: { "<token>": "PRIVATE", "https://example.com:8080": "Visible" } };
  expect(JSON.parse(JSON.stringify(legacy, publicBoardField)).checks)
    .toEqual({ "<token>": "REDACTED", "https://example.com:8080": "Visible" });
  const label = { label: "source-1.txt", status: "available", href: "/files/0" };
  const safe = { evidence: { token: label }, checks: { proof: { pass: "Visible" }, checks: { fix: "Retry" } } };
  expect(JSON.parse(JSON.stringify(safe, publicBoardField))).toEqual(safe);
});

test("board responses redact criterion keys and sensitive check values without changing saved proof", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const state = loadPilot(f.db, f.id)!.state;
    const task = state.tasks[f.ids.source]!;
    const secretId = "eyJheader.eyJbody.PRIVATE";
    const verdict = task.verdicts[0]!;
    verdict.checks = { result: { pass: "Visible" }, token: { pass: "PRIVATE" }, [secretId]: { pass: "OK" } };
    verdict.reason = `result: Visible\ntoken: PRIVATE\n${secretId}: OK`;
    state.history.find(e => e.task === f.ids.source && e.action === "accept")!.detail = verdict.submissionId + " " + verdict.reason;
    task.submissions[0]!.evidence[secretId] = "note: Evidence";
    state.featureProof![secretId] = "note: Closure";
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));

    const get = client(f);
    const epic = "/api/epics/" + f.id;
    for (const url of ["/api/snapshot", epic + "/conversation", epic + "/tasks/" + f.ids.source + "/reviews", epic + "/closure"]) {
      const response = await get(url);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain("PRIVATE");
      if (!url.endsWith("/closure")) {
        expect(text).toContain("Visible");
        expect(text).toContain("REDACTED");
      }
    }
    expect(loadPilot(f.db, f.id)!.state.tasks[f.ids.source]!.verdicts[0]).toEqual(verdict);
  } finally { f.close(); }
});

test("each reopened acceptance retains its own verdict and public reason, even across a second reversal", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("recovered");
    f.call(f.lead, "reopen", { task: "export", text: "Recheck the footer in /tmp/PRIVATE-MARKER/log.txt" });
    const get = client(f);
    const base = "/api/epics/" + f.id;
    const reviews = base + "/tasks/" + f.ids.export + "/reviews";
    for (const url of [reviews, base + "/conversation"]) {
      const result = await (await get(url)).text();
      expect(result).not.toContain("PRIVATE-MARKER");
      expect(result).toContain("Recheck the footer in [local file]");
    }
    const rounds = async () => (await (await get(reviews)).json()).data.rounds;
    const [returned, first, second] = await rounds();
    expect(returned).toMatchObject({ verdict: { decision: "return" }, reopenedBy: null, resolvedBy: 2 });
    expect(first).toMatchObject({ verdict: { decision: "accept" }, resolvedBy: 3,
      reopenedBy: { reason: expect.stringContaining("Landscape printing") } });
    expect(second).toMatchObject({ verdict: { decision: "accept" }, resolvedBy: null,
      reopenedBy: { actor: "lead", reason: "Recheck the footer in [local file]" } });

    // A surviving verdict without the corresponding activity cannot date or explain a reversal.
    const state = loadPilot(f.db, f.id)!.state;
    state.history = state.history.filter(e => e.action !== "accept" || !e.detail.startsWith(first.id));
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));
    const legacy = await rounds();
    expect(legacy[1]).toMatchObject({ verdict: first.verdict, reopenedBy: null, resolvedBy: null });
    expect(legacy[2].reopenedBy).toEqual(second.reopenedBy);
  } finally { f.close(); }
});

test("a gap between acceptances cannot attach the later reversal to an earlier revision", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("recovered");
    f.call(f.lead, "reopen", { task: "export", text: "Check the footer." });
    const state = loadPilot(f.db, f.id)!.state;
    const task = f.ids.export;
    const last = state.tasks[task]!.submissions.at(-1)!;
    const firstReopen = state.history.find(e => e.task === task && e.action === "reopen");
    state.history = state.history.filter(e => e !== firstReopen && !e.detail.startsWith(last.id));
    withPilotWrite(f.db, () => f.db.query("UPDATE pilot_epics SET workflow=? WHERE epic_id=?").run(JSON.stringify(state), f.id));
    const get = client(f);
    const base = "/api/epics/" + f.id;
    const { activity } = (await (await get(base + "/conversation")).json()).data;
    const reversal = activity.find((e: { status: string }) => e.status === "reopen");
    expect(reversal.reason).toBe("Check the footer.");
    expect(reversal.submissionNumber).toBeUndefined();
    const { rounds } = (await (await get(base + "/tasks/" + task + "/reviews")).json()).data;
    expect(rounds[0].resolvedBy).toBe(2);
    expect(rounds[1]).toMatchObject({ reopenedBy: null, resolvedBy: null });
    expect(rounds[2]).toMatchObject({ reopenedBy: null, resolvedBy: null });
  } finally { f.close(); }
});
