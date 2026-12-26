import { readFileSync } from "node:fs";

import { expect, test } from "bun:test";

// @ts-expect-error The browser asset modules are plain JavaScript.
import { prose } from "../../src/board/assets/components/helpers.js";
// @ts-expect-error The browser asset modules are plain JavaScript.
import { renderPilotTask } from "../../src/board/assets/components/PilotReview.js";
// @ts-expect-error The browser asset modules are plain JavaScript.
import { copyProofButton, createReviewReader } from "../../src/board/assets/components/ReviewedDetail.js";
// @ts-expect-error The browser asset modules are plain JavaScript.
import { rememberControl } from "../../src/board/assets/runtime/control-focus.js";

const criteria = [
  { id: "success", outcome: "Resume once", proof: "Recording" },
  { id: "failure", outcome: "Show sign-in", proof: "Failed renewal fixture" },
];
const review = { id: "ui", state: "review", revision: 5, submission: { id: "s1" }, submissionNumber: 1, blockers: [], criteria };
const first = {
  criteria, submissionNumber: 1, criteriaRevision: 1, author: "Lee", summary: "Added success path",
  artifact: { status: "reference", label: "https://example.test/recording" },
  evidence: { success: { status: "note", label: "Session restored." } },
  commits: ["abcd1234"], gaps: ["Failure fixture missing <script>"], review: { required: true },
};
function render(rounds: object[], task: object = review, currentSubmissionNumber: number | null = rounds.length): string {
  return renderPilotTask(task, "epic", undefined, undefined, { history: { rounds, currentSubmissionNumber } });
}

test("long non-file tokens stay plain while paths, hashes and commands still render as code", () => {
  const long = "test-ok/".repeat(16_384);
  expect(prose(long + " ./proofs/page-one.pdf <check>")).toBe(long + " <code>./proofs/page-one.pdf</code> &lt;check&gt;");
  expect(prose("abc12345/src/view.ts and deadbeef")).toBe("<code>abc12345/src/view.ts</code> and <code>deadbeef</code>");
  expect(prose("bun test tests/board")).toBe("<code>bun test tests/board</code>");
  const urls = "See https://example.com/docs/guide.html or http://example.com/page.pdf";
  expect(prose(urls + " and guide.html")).toBe(urls + " and <code>guide.html</code>");
  const versioned = "https://example.com/deadbeef/guide%20v1.pdf";
  expect(prose(versioned)).toBe(versioned);
});

test("each dense paragraph gets its own pauses, skipping abbreviations and initials", () => {
  const intro = "Review ".repeat(26) + "Dr. Smith, e.g. Board A. Jones.";
  const rest = "Next " + "check ".repeat(32) + "again.";
  const paragraph = intro + " " + rest;
  const expected = intro + '<span class="prose-break"> </span>' + rest;
  expect(prose(paragraph + "\n\nBrief.\n" + paragraph)).toBe(expected + "\n\nBrief.\n" + expected);
});

test("long notes get visual pauses between sentences without changing text or splitting code", () => {
  const intro = "Review ".repeat(26) + "`First. Second` <ok>.";
  const rest = "Next " + "check ".repeat(32) + "again.";
  const note = intro + "  " + rest;
  const rendered = prose(note);
  expect(rendered).toContain('<code>First. Second</code> &lt;ok&gt;.<span class="prose-break">  </span>Next');
  expect(rendered.replace(/<\/?span[^>]*>/gu, "")).toBe(prose(intro) + "  " + prose(rest));
  expect(prose(intro + "\n" + rest)).not.toContain("prose-break");
  expect(prose("bun test " + note)).not.toContain("prose-break");
});

test("all criteria, expected proof, submitted proof and gaps stay expanded and in order", () => {
  const html = render([first]);
  for (const text of ["Resume once", "Recording", 'href="https://example.test/recording"', "Show sign-in",
    "Evidence unavailable in this record.", "Failed renewal fixture", "abcd1234", "Session restored.",
    "Failure fixture missing &lt;script&gt;", "Awaiting independent review"]) expect(html).toContain(text);
  expect(html.indexOf("Recording")).toBeLessThan(html.indexOf("Session restored."));
  expect(html.indexOf("Session restored.")).toBeLessThan(html.indexOf("Show sign-in"));
  expect(html).not.toMatch(/<details|Edit task|Subtasks|Awaiting lead review/u);
  expect(render([{ ...first, review: { ...first.review, decision: "approve", actor: "Sam", reason: "OK" } }]))
    .toContain("Awaiting lead review");
});

test("the user must acknowledge a changed submission before sending a preserved draft", () => {
  const changed = renderPilotTask(review, "epic", undefined, 4);
  expect(changed).toContain("Your draft refers to revision 4");
  expect(changed).toContain("Use revision 5");
  expect(changed).toContain('data-pilot-focus="send" disabled');
  const current = renderPilotTask(review, "epic", undefined, 5);
  expect(current).not.toContain("Use revision");
  expect(current).not.toContain('data-pilot-focus="send" disabled');
});

test("old evidence is marked after reopening and never substituted for new requirements", () => {
  const task = { ...review, state: "returned", submission: null, previousSubmission: first,
    reopenReason: "Changed after integration.", criteria: [{ id: "guide", outcome: "Revised guide", proof: "Print" }] };
  const html = render([first], task, null);
  expect(html).toContain("Earlier evidence does not verify the current task. Changed after integration.");
  expect(html.indexOf("Revised guide")).toBeLessThan(html.indexOf("No evidence submitted"));
  expect(html.indexOf("No evidence submitted")).toBeLessThan(html.indexOf("Session restored."));
  expect(html).toContain("Criteria revision <code>1</code>");
});

test("loading an earlier reopening keeps the current instruction with the unsent work", () => {
  const reason = "Check the footer.";
  const reopened = { ...first, verdict: { decision: "accept" }, reopenedBy: { actor: "Ari", reason } };
  const task = { ...review, state: "returned", submission: null, previousSubmission: first, reopenReason: reason };
  expect(render([reopened], task, null).split(reason)).toHaveLength(2);
  for (const [index, reopenReason] of ["Recheck both copies.", "New criteria require large print."].entries()) {
    const changed = { ...task, reopenReason, criteriaRevision: index + 1 };
    expect(renderPilotTask(changed, "epic")).toContain(reopenReason);
    const loaded = render([reopened], changed, null);
    const [current, historical] = loaded.split('data-submission="1"');
    expect(current).toContain(reopenReason);
    expect(historical).toContain(reason);
    expect(historical).not.toContain(reopenReason);
  }
});

test("custom proof button actions render as plain text", () => {
  expect(copyProofButton("proof", "result", "Copy <proof> & review")).toContain(">Copy &lt;proof&gt; &amp; review</button>");
});

test("proof links only expose verified downloads and web URLs without user credentials", () => {
  const href = "/api/epics/epic/tasks/ui/reviews/submission/files/0";
  const evidence = { success: { status: "missing" }, failure: { status: "local-only" } };
  const html = render([{ ...first, artifact: { label: "sheet.txt", status: "available", href }, evidence }]);
  expect(html).toContain(`href="${href}" download`);
  expect(html).toContain("File missing or changed");
  expect(html).toContain("Local file · unavailable");
  for (const label of ["javascript:alert(1)", "https://user:pass@example.test/guide", "file:///tmp/guide",
    "[private URL]", "https://example.test/guide?token=private", "https://example.test/guide#private"]) {
    const html = render([{ ...first, artifact: { label, status: "reference" } }]);
    expect(html).not.toContain("href=");
    expect(html).not.toContain(label);
    expect(html).toContain('data-copy-proof="ui · Artifact · Submission 1 · Criteria revision 1"');
    expect(render([{ ...first, artifact: { label: "guide", href: label, status: "available" } }])).not.toContain("href=");
  }
  const git = "git:" + "abcd".repeat(10);
  expect(render([{ ...first, artifact: { label: git, status: "reference" } }])).toContain(`data-copy-proof="${git}"`);
});

test("each unavailable check points to its own submission, author and safe reference", () => {
  const task = { ...review, title: "Print <copies>" };
  const hidden = { status: "local-only", label: "PRIVATE-MARKER" };
  const earlier = { ...first, artifact: hidden, author: "Lee & Sam",
    evidence: { success: hidden, failure: { status: "missing", label: "PRIVATE-MARKER" } } };
  const html = render([earlier, { ...first, submissionNumber: 2, criteriaRevision: 3 }], task);
  for (const check of ["Check success", "Check failure", "Artifact"]) {
    expect(html).toContain(`data-copy-proof="Print &lt;copies&gt; · ${check} · Submission 1 · Criteria revision 1"`);
  }
  expect(html).toContain("File missing or changed. Ask Lee &amp; Sam for a shareable copy.");
  expect(html).toContain("Local file · unavailable on this board. Ask Lee &amp; Sam for a shareable copy.");
  expect(html).toContain("Evidence unavailable in this record. Ask Lee for a shareable copy.");
  expect(html).toContain("Print &lt;copies&gt; · Check failure · Submission 2 · Criteria revision 3");
  expect(html).not.toMatch(/PRIVATE-MARKER| download/u);
});

test("warnings can pass while a separate criterion fails, and each code sample copies independently", () => {
  const hash = "b9ac".repeat(10);
  const label = "Warnings checked in export.ts\nbun test tests/board\ngit status\n<input />";
  const html = render([{ ...first, commits: [hash], evidence: { ...first.evidence, failure: { status: "note", label } },
    verdict: { decision: "return", actor: "Ari", checks: { success: { pass: "Warning expected." }, failure: { fix: "Retry failed." } } },
  }]);
  for (const text of ["Passed", "Warning expected.", "Changes requested", "Retry failed.", "<code>export.ts</code>",
    "<code>bun test tests/board</code>\n<code>git status</code>", "&lt;input /&gt;", `<code>${hash}</code>`,
    `data-copy-proof="${hash}"`, 'data-copy-proof="Warnings checked']) expect(html).toContain(text);
  expect(html).not.toContain("<input");
  expect(html.match(/Retry failed\./gu)).toHaveLength(1);
});

test("independent findings belong to the failed criterion, with two-way links to the accepted correction", () => {
  const returned = { ...first, resolvedBy: 2,
    review: { decision: "request-changes", actor: "Sam", criterion: "failure", reason: "Two requests <observed>" },
    verdict: { actor: "Ari", decision: "return", criterion: "failure", reason: "Send just one request." } };
  const fixed = { ...first, submissionNumber: 2, review: { decision: "approve", actor: "Sam", reason: "One request." },
    verdict: { actor: "Ari", decision: "accept", checks: { failure: { pass: "Confirmed." } } } };
  const html = render([returned, fixed]);
  expect(html).toContain("Independent review · Approved · Sam");
  expect(html).toContain("Lead decision · Accepted · Ari");
  expect(html).toContain("Independent review · Changes requested · Sam");
  expect(html.indexOf("Two requests &lt;observed&gt;")).toBeGreaterThan(html.lastIndexOf("Show sign-in"));
  expect(html.match(/Send just one request\./gu)).toHaveLength(1);
  expect(html).toMatch(/class="board-inline-action"[^>]*data-copy-proof=/);
  expect(html).toMatch(/class="board-inline-action"[^>]*data-revision="2"/);
  expect(html).toContain('data-revision="2">Fixed in submission 2');
  expect(html).toContain('data-revision="1">See finding in submission 1');
});

test("each satisfied dependency carries its own result, timestamp and task link", () => {
  const tasks = ["first", "second"].map((id, i) => ({ id, submission: { id }, submissionNumber: i + 1,
    submissionVerdict: { at: 1000 + i * 1000 } }));
  const dependencies = tasks.map(({ id }) => ({ id, title: id, accepted: true, submissionId: id, result: "Result for " + id }));
  const html = renderPilotTask({ ...review, dependencies }, "epic", undefined, undefined, { tasks });
  expect(html).toContain('data-task-id="first" data-revision="1"');
  expect(html).toContain('data-task-id="second" data-revision="2"');
  expect(html).toContain('datetime="1970-01-01T00:00:01.000Z"');
  expect(html).toContain('datetime="1970-01-01T00:00:02.000Z"');
  expect(html).toContain("Result for first");
  expect(html).toContain("Result for second");
});

test("subtask rows show the status and expand only the selected check", () => {
  const subtasks = [
    { id: "copy", title: "Check & print", status: "done", description: "Print two copies." },
    { id: "send", title: "Send", status: "todo", description: "Share with the class." },
  ];
  const html = renderPilotTask(review, "epic", undefined, undefined, { subtasks, selectedSubtaskId: "copy" });
  expect(html).toContain('data-review-subtask="copy" aria-expanded="true"');
  expect(html).toContain("<span>Check &amp; print</span> <small>Done</small>");
  expect(html).toContain("Print two copies.");
  expect(html).toContain('data-review-subtask="send" aria-expanded="false"');
  expect(html).toContain("<small>To do</small>");
  expect(html).not.toContain("Share with the class.");
});

test("a live completion keeps the same subtask focus target and colors its checkmark", () => {
  const sub = { id: "copy", title: "Check copies", status: "in_progress" };
  const renderRow = () => renderPilotTask(review, "epic", undefined, undefined, { subtasks: [sub] });
  let html = renderRow();
  const slot = {
    querySelector(selector: string) {
      const attributes: { name: string; value: string }[] = [];
      new HTMLRewriter().on(selector, { element(el) {
        for (const [name, value] of el.attributes) attributes.push({ name, value });
      } }).transform(html);
      return attributes.length ? { attributes, dataset: {}, closest: () => slot, hasAttribute: () => false } : null;
    },
  };
  const css = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  const doneIcon = '.task-relative[data-state="done"] > button > svg:first-child';
  try {
    Object.assign(globalThis, { CSS: { escape: String } });
    const restore = rememberControl(slot.querySelector('button[data-review-subtask="copy"]'));
    expect(slot.querySelector(doneIcon)).toBeNull();
    sub.status = "done";
    html = renderRow();
    expect(restore()?.attributes).toContainEqual({ name: "data-review-subtask", value: "copy" });
    expect(slot.querySelector(doneIcon)).not.toBeNull();
    expect(readFileSync("src/board/assets/styles/task-detail.css", "utf8")).toContain(doneIcon + " {color: var(--green)}");
  } finally {
    if (css) Object.defineProperty(globalThis, "CSS", css);
    else Reflect.deleteProperty(globalThis, "CSS");
  }
});

test("an older review response never replaces the selected task's evidence", async () => {
  const pending: ((value: string) => void)[] = [];
  const api = { readTaskReviews: () => new Promise<string>(resolve => pending.push(resolve)) };
  let paints = 0;
  const reader = createReviewReader(() => paints++);
  reader.read(api, "epic", review);
  const next = reader.read(api, "epic", { ...review, id: "other" });
  pending[1]!("current");
  pending[0]!("old");
  await Promise.resolve();
  expect(next.history).toBe("current");
  expect(paints).toBe(1);
});

test("reopened proof shows the original acceptance and reason, with a link only to a lead-accepted correction", () => {
  const approved = { ...first, review: { required: true, decision: "approve", actor: "Rae" } };
  const accepted = { ...approved, verdict: { decision: "accept", actor: "Ari", checks: { success: { pass: "Verified." } } } };
  const reopened = { ...accepted, reopenedBy: { reason: "Print <both> copies.", actor: "Lee", at: 1000 } };
  const pending = render([reopened, { ...approved, submissionNumber: 2 }]);
  for (const text of ["Awaiting lead review", "Accepted → Reopened", "Reopened · Lee", "Passed at the time",
    'datetime="1970-01-01T00:00:01.000Z"', "Print &lt;both&gt; copies.", "Lead decision · Accepted · Ari"]) {
    expect(pending).toContain(text);
  }
  expect(pending).not.toContain("Fixed in submission");
  expect(pending.slice(pending.indexOf('data-submission="1"'))).not.toContain(' pass"');
  const corrected = render([{ ...reopened, resolvedBy: 3 }, { ...first, submissionNumber: 2, verdict: { decision: "return" } },
    { ...accepted, submissionNumber: 3 }]);
  expect(corrected).toContain('data-revision="3">Fixed in submission 3');
  expect(corrected).toContain('data-revision="1">See reopening of submission 1');
  expect(corrected).toContain('detail-badge pass">Accepted');
  const legacy = render([accepted], { ...review, submission: null }, null);
  expect(legacy).toContain("Previously accepted");
  expect(legacy).not.toMatch(/Reopened|Fixed in submission| pass"/u);
});
