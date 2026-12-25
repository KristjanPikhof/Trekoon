import { expect, test } from "bun:test";

// @ts-expect-error The browser component is plain JavaScript.
import { renderOverview } from "../../src/board/assets/components/Overview.js";
import { buildBoardSnapshot } from "../../src/board/snapshot";
import { TrackerDomain } from "../../src/domain/tracker-domain";
import { openWorksheetFixture, worksheetPlan } from "./worksheet-fixture";

test("Overview names the next actor and keeps each prerequisite addressable", () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("returned");
    const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
    const epic = snapshot.epics.find(row => row.id === f.id)!;
    const question = { kind: "question", recipient: "Luna", recipientKind: "owner", id: "q",
      text: "Which <paper> size?", taskId: f.ids.export };
    const pending = renderOverview(epic, snapshot, { messages: [question] });
    expect(pending).toContain("Luna · Which &lt;paper&gt; size?");
    expect(pending).toContain("Rae awaiting submission");
    expect(pending).toContain("Move the last exercise onto a new page.");
    expect(pending).toContain("Ready to assign");
    const blocked = pending.split("Publish the teacher guide")[1].split("</li>")[0];
    for (const id of [f.ids.preview, f.ids.save]) expect(blocked).toContain(`data-task-id="${id}"`);

    f.advanceTo("corrected");
    const next = buildBoardSnapshot(new TrackerDomain(f.db));
    const html = renderOverview(next.epics.find(e => e.id === f.id), next,
      { messages: [question, { kind: "reply", replyTo: "q" }] });
    expect(html).not.toContain("Which");
    expect(html).toContain("Approved by Rae · Awaiting lead acceptance");
    expect(html).not.toContain("Rae awaiting submission");
    expect(html).not.toContain("Move the last exercise");
  } finally { f.close(); }
});

test("Overview links each reopened task once, including names with commas", () => {
  const plan = structuredClone(worksheetPlan);
  const names = { preview: "Preview, landscape", save: "Save, offline" };
  for (const task of plan.tasks) {
    if (task.key === "preview" || task.key === "save") Object.assign(task, { title: names[task.key] });
  }
  const f = openWorksheetFixture({ plan });
  try {
    const row = (id: string) => {
      const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
      const epic = snapshot.epics.find(row => row.id === f.id)!;
      return renderOverview(epic, snapshot, { messages: [] }).split(`data-task-id="${id}"`)[1].split("</li>")[0];
    };
    f.advanceTo("reopened");
    expect(row(f.ids.preview)).toContain(`Paused · “<button class="overview-link" data-task-id="${f.ids.export}">Export a printable worksheet</button>” was reopened.`);
    f.advanceTo("accepted");
    for (const task of Object.keys(names)) f.call(f.lead, "reopen", { task, text: "Check the print order." });
    const paused = row(f.ids.publish);
    for (const key of ["preview", "save"] as const) {
      expect(paused).toContain(`data-task-id="${f.ids[key]}">${names[key]}</button>” was reopened.`);
      expect(paused.split(names[key])).toHaveLength(2);
    }
  } finally { f.close(); }
});

test("only the lead closes the worksheet and task proof stays separate from integrated proof", () => {
  const f = openWorksheetFixture({ discussion: false });
  try {
    const read = () => {
      const snapshot = buildBoardSnapshot(new TrackerDomain(f.db));
      const epic = snapshot.epics.find(e => e.id === f.id)!;
      return { snapshot, epic };
    };
    f.advanceTo("accepted");
    const before = read();
    const waiting = renderOverview(before.epic, before.snapshot, { messages: [] });
    expect(waiting).toContain("Awaiting lead closure");
    expect(waiting).toContain("2026-12-23T16:41:49.000Z");
    expect(waiting).not.toContain("Closed by");

    f.advanceTo("closed");
    const { epic, snapshot } = read();
    const closure = { ...epic.pilot?.closure,
      proof: { print: { status: "available", href: "/api/epics/one/closure/1/files/0", label: "print.txt" } } };
    const html = renderOverview(epic, snapshot, { messages: [], closure });
    for (const text of ["Closed by lead", "2026-12-23T16:48:18.000Z", "Physical printers were not tested.",
      "Worksheet build 3", "Integrated checks", "Download print.txt", "Last acceptance", f.ids.publish, "View full activity"]) {
      expect(html).toContain(text);
    }
    const legacy = { ...epic, pilot: { ...epic.pilot, closure: null } };
    expect(renderOverview(legacy, snapshot, { messages: [] })).toContain("Lead closure evidence unavailable");
    const plain = snapshot.epics.find(e => e.id === f.ordinary.id)!;
    const ordinary = renderOverview(plain, snapshot, { messages: [] });
    expect(ordinary).not.toContain("lead closure");
    expect(ordinary).toContain("Save reading position");
  } finally { f.close(); }
});

test("unavailable integrated checks give a safe reference even in an older archive", () => {
  const snapshot = { tasks: [], subtasks: [] };
  const closure = { revision: "Worksheet build 3", observed: "Both copies match.", verifiedBy: "lead" };
  const pilot = { closure, tasks: [], constraints: [], criteria: worksheetPlan.pilot.criteria };
  const epic = { title: worksheetPlan.title, progress: { phase: "completed" }, pilot };
  const legacy = { ...epic, pilot: { ...pilot, closure: null } };
  const hidden = { status: "local-only", label: "PRIVATE-MARKER" };
  const unavailable = (ref: object | null) => renderOverview(epic, snapshot,
    { messages: [], closure: { ...closure, proof: { print: ref } } });
  for (const ref of [hidden, { status: "missing", label: "PRIVATE-MARKER" }, null,
    { status: "available", href: "/api/epics/one/closure/1/files/0?PRIVATE-MARKER", label: "PRIVATE-MARKER" }]) {
    const row = unavailable(ref);
    expect(row).toContain("Ask the lead for a shareable copy.");
    expect(row).toContain('data-copy-proof="Printable worksheets · Check print · Revision Worksheet build 3"');
    expect(row).not.toMatch(/PRIVATE-MARKER| download/u);
  }
  const localRevision = renderOverview(epic, snapshot,
    { messages: [], closure: { ...closure, revisionEvidence: hidden, revision: hidden.label, proof: { print: hidden } } });
  expect(localRevision).toContain("Printable worksheets · Tested revision");
  expect(localRevision).not.toContain("PRIVATE-MARKER");
  const redacted = { status: "reference", label: "[private URL]" };
  const privateRevision = renderOverview(epic, snapshot,
    { messages: [], closure: { ...closure, revisionEvidence: redacted, revision: redacted.label, proof: { print: redacted } } });
  expect(privateRevision).toContain('data-copy-proof="Printable worksheets · Tested revision"');
  expect(privateRevision).toContain('data-copy-proof="Printable worksheets · Check print"');
  expect(privateRevision).not.toContain(redacted.label);
  for (const revision of ["https://example.test/?token=PRIVATE-MARKER", "https:example.test/?token=PRIVATE-MARKER"]) {
    const html = renderOverview(epic, snapshot, { messages: [], closure: { ...closure, revision, proof: { print: hidden } } });
    expect(html).not.toContain("PRIVATE-MARKER");
    expect(html).toContain('data-copy-proof="Printable worksheets · Check print"');
  }
  for (const prefix of ["./", "../", ".trekoon/", "/", "file:///"]) {
    const html = renderOverview(epic, snapshot,
      { messages: [], closure: { ...closure, revision: prefix + "PRIVATE-MARKER", proof: { print: hidden } } });
    expect(html).toContain("Tested revision · Local file · unavailable");
    expect(html).toContain('data-copy-proof="Printable worksheets · Check print"');
    expect(html).not.toContain("PRIVATE-MARKER");
  }
  for (const label of ["git:" + "abcd".repeat(10), "https://example.test/guide", "note: Worksheet build 3"]) {
    const html = renderOverview(epic, snapshot, { messages: [], closure: { ...closure, revision: label } });
    expect(html).toContain("Tested revision · <code>" + label.replace("note: ", "") + "</code>");
  }
  const archive = renderOverview(legacy, snapshot, { messages: [] });
  expect(archive).toContain("Compare the complete class set.");
  expect(archive).toContain("Evidence unavailable in this record. Ask the lead for a shareable copy.");
  expect(archive).toContain('data-copy-proof="Printable worksheets · Check print"');
});
