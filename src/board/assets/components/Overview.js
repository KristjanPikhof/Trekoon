import { rememberControl } from "../runtime/control-focus.js";
import { dependencyCauses, STATUS, taskPosition } from "../state/task-groups.js";
import { preserveDetailsState } from "./Component.js";
import { epicStatus } from "./EpicsOverview.js";
import { readableProof, unavailableProof } from "./ReviewedDetail.js";
import { escapeHtml as esc, renderReadingBrief } from "./helpers.js";

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium" });

function time(at) {
  return Number.isFinite(at)
    ? `<time datetime="${new Date(at).toISOString()}">${esc(date.format(at))}</time>`
    : "Time unavailable";
}

function link(task, label = task.title) {
  return `<button class="overview-link" data-task-id="${esc(task.id)}">${esc(label)}</button>`;
}

function section(title, rows) {
  return rows.length ? `<section><h3>${title}</h3><ul>${rows.map(row => `<li>${row}</li>`).join("")}</ul></section>` : "";
}

function downloadable(ref) {
  return ref?.status === "available" && /^\/api\/epics\/[\w-]+\/closure\/\d+\/files\/\d+$/u.test(ref.href);
}

function file(ref, lead, reference) {
  if (downloadable(ref)) {
    return `<a href="${esc(ref.href)}" download>Download ${esc(ref.label)}</a>`;
  }
  if (readableProof(ref)) return esc(ref.label);
  return unavailableProof(ref?.status, lead, reference);
}

// Older snapshots have only the revision string. Apply the same rules as review-evidence.ts.
function fallbackRevision(label) {
  if (/^(?:file:|\/|\.\.?\/|\.trekoon\/)/u.test(label)) return { status: "local-only" };
  if (/^https?:/iu.test(label) || /^(?:git:)?(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(label)) {
    return { status: "reference", label };
  }
  return { status: "note", label: label?.replace(/^note:\s*/u, "") };
}

function conclusion(epic, tasks, detail) {
  const { pilot } = epic;
  const { phase, label } = epicStatus(epic);
  const { completed, total } = epic.progress;
  if (!pilot || (phase !== "closed" && (!total || completed !== total))) return "";
  const last = pilot.tasks.filter(t => t.state === "accepted" && t.submissionVerdict?.decision === "accept")
    .sort((a, b) => b.submissionVerdict.at - a.submissionVerdict.at)[0];
  const finalTask = last && tasks.has(last.id) ? `<p>Last acceptance · ${time(last.submissionVerdict.at)} · ${link(last)}</p>` : "";
  const record = detail.closure || pilot.closure;
  let result = "";
  if (phase === "closed") {
    const lead = record?.verifiedBy && record.verifiedBy !== "lead" ? record.verifiedBy : "the lead";
    const revision = record?.revisionEvidence ?? fallbackRevision(record?.revision);
    const readable = readableProof(revision);
    const quote = readable || downloadable(revision) ? ` · Revision ${revision.label}` : "";
    const tested = readable ? `<code>${esc(revision.label)}</code>`
      : file(revision, lead, `${epic.title} · Tested revision`);
    result = record ? `<p>${esc(record.observed)}</p><p>Tested revision · ${tested}</p>`
      : "<p>Lead closure evidence unavailable for this archive.</p>";
    if (detail.closure !== undefined || !record) {
      result += section("Integrated checks", pilot.criteria.map(c => {
        const reference = `${epic.title} · Check ${c.id}${quote}`;
        const expected = !record && c.proof ? `<div>${esc(c.proof)}</div>` : "";
        return `<strong>${esc(c.outcome)}</strong>${expected}<div>${file(detail.closure?.proof?.[c.id], lead, reference)}</div>`;
      }));
    }
  }
  return `<section class="overview-result" data-phase="${phase}">
    <h3>${label}${record?.verifiedBy ? ` by ${esc(record.verifiedBy)} · ${time(record.at)}` : ""}</h3>
    ${result}${finalTask}
    <button class="overview-link" data-pane="conversation">View full activity</button>
  </section>`;
}

function pendingQuestions(epic, tasks, messages) {
  const answered = new Set(messages.filter(m => m.kind === "reply").map(m => m.replyTo));
  const pending = (epic.pilot?.questions ?? []).map(q => `Lead · ${esc(q.text)}`);
  for (const q of messages) {
    if (!["question", "instruction"].includes(q.kind) || answered.has(q.id)) continue;
    const task = tasks.get(q.taskId);
    const recipient = task && epic.progress.tasks[task.id]?.questionRecipient;
    const owner = q.recipientKind === "owner" && recipient?.kind === "owner" && recipient.name === q.recipient;
    const target = task ? link(task) : '<button class="overview-link" data-pane="conversation">Epic activity</button>';
    pending.push(`${esc(owner ? q.recipient : "Lead")} · ${esc(q.text)}<div>${target}</div>`);
  }
  return pending;
}

function remaining(epic, tasks, nodes, messages) {
  const pilot = new Map(epic.pilot?.tasks.map(task => [task.id, task]));
  const pending = pendingQuestions(epic, tasks, messages);
  const ready = [], active = [], attention = [], waiting = [], manual = [];
  for (const task of tasks.values()) {
    const p = epic.progress.tasks[task.id];
    if (!p) continue;
    const workflow = pilot.get(task.id)?.workflowState;
    if (workflow) {
      const actual = workflow === "active" ? STATUS.in_progress : STATUS[workflow];
      manual.push(`${link(task)}<div>${STATUS[p.state]} on board · ${actual} in workflow</div>`);
      continue;
    }
    if (["done", "accepted"].includes(p.state)) continue;
    const review = pilot.get(task.id)?.review;
    const owner = esc(p.owner || "Unassigned");
    const reviewer = review?.reviewer;
    const reviewNote = reviewer && p.state !== "review" ? ` · ${esc(reviewer)} awaiting submission` : "";
    const row = `${link(task)}<div>${owner}${reviewNote}</div>`;
    if (p.state === "review") {
      let next = "Awaiting lead acceptance";
      if (review?.decision === "approve") next = `Approved by ${esc(review.actor || reviewer)} · Awaiting lead acceptance`;
      else if (review?.decision === "request-changes") next = `${esc(review.actor)} requested changes · Awaiting lead decision`;
      else if (review?.required || reviewer) next = reviewer ? `Awaiting review by ${esc(reviewer)}` : "Lead to assign a reviewer";
      pending.push(`${link(task)}<div>${next}</div>`);
    } else if (["blocked", "paused", "reopened", "returned"].includes(p.state)) {
      const { status } = taskPosition(epic, task, pilot.get(task.id));
      const reasons = p.holds.length ? p.holds : p.reason && !p.unfinishedPrerequisiteIds.length ? [p.reason] : [];
      const { prerequisites, rechecks } = dependencyCauses(p, id => {
        const node = nodes.get(id);
        const parent = node?.taskId ? nodes.get(node.taskId) : node;
        return parent ? link(parent, node.title) : "Unavailable prerequisite";
      });
      const group = status === "waiting" ? waiting : attention;
      const cause = [...reasons.map(esc), ...rechecks, ...prerequisites];
      group.push(`${row}<div>${STATUS[status]} · ${cause.join(" · ") || "Reason unavailable"}</div>`);
    } else if (p.state === "ready") ready.push(row);
    else active.push(`${row}<div>${{ assigned: "Assigned", draft: "Draft" }[p.state] || "In progress"}</div>`);
  }
  return section("Manual status changes", manual) + section("Needs a decision", pending) + section(epic.pilot ? "Ready to assign" : STATUS.todo, ready) +
    section("Needs attention", attention) + section("Current work", active) + section("Waiting", waiting);
}

export function renderOverview(epic, snapshot, detail) {
  const nodes = new Map([...snapshot.tasks, ...snapshot.subtasks].map(t => [t.id, t]));
  const tasks = new Map(snapshot.tasks.filter(t => t.epicId === epic.id).map(t => [t.id, t]));
  const { pilot } = epic;
  const brief = pilot ? [pilot.presentBehavior, ...pilot.constraints].filter(Boolean) : [];
  return `<h2 tabindex="-1">Epic details</h2>
    ${renderReadingBrief(pilot?.goal || epic.description, "Full epic brief")}
    ${conclusion(epic, tasks, detail)}
    ${detail.error ? `<p role="status">${esc(detail.error)}</p>` : ""}
    ${remaining(epic, tasks, nodes, detail.messages)}
    ${section("Agreed decisions", (pilot?.decisions ?? []).map(esc))}
    ${section("Brief", brief.map(esc))}
    ${!pilot?.closure && epic.progress.phase !== "completed" ? section("Acceptance criteria", (pilot?.criteria ?? []).map(c =>
      `<strong>${esc(c.outcome)}</strong><div>${esc(c.proof)}</div>`)) : ""}
`;
}

export function createOverview(host, api) {
  let key, context, html;
  let detail = { messages: [] };
  function render() {
    const next = renderOverview(context.epic, context.snapshot, detail);
    if (html === next) return;
    const active = document.activeElement;
    const restore = host.contains(active) && rememberControl(active);
    preserveDetailsState(host, () => { host.innerHTML = next; });
    if (restore) restore()?.focus({ preventScroll: true });
    html = next;
  }
  return function update(epic, snapshot) {
    if (!epic) { key = context = null; return; }
    const version = [epic.id, epic.pilot?.version, epic.conversationVersion].join("/");
    context = { epic, snapshot };
    if (key !== version) {
      key = version;
      detail = { messages: [] };
      const request = detail;
      const load = (promise, error) => promise.then(data => {
        if (context && request === detail) { Object.assign(detail, data); render(); }
      }, () => {
        if (context && request === detail) { detail.error = error; render(); }
      });
      load(api.readConversation(epic.id), "Questions unavailable. Reopen Overview to retry.");
      if (epic.pilot && epic.progress.phase === "completed") {
        load(api.readClosure(epic.id), "Integrated evidence unavailable. Reopen Overview to retry.");
      }
    }
    render();
  };
}
