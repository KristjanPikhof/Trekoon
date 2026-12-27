import { reopenedPrerequisite, STATUS } from "../state/task-groups.js";
import { escapeHtml, prose } from "./helpers.js";

const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const TASK_UNAVAILABLE = "Task unavailable";
const NO_INSTRUCTION = "No return instruction was recorded.";
const ROUTINE = new Set(["assign", "self", "claim", "reviewer", "inherited assignment", "verified subtask", "delivered"]);
const ACTIONS = {
  assign: "Assigned", self: "Self-assigned", claim: "Started work", reviewer: "Assigned reviewer",
  "inherited assignment": "Kept assignment", "verified subtask": "Verified subtask", delivered: "Delivered",
  submit: "Submitted", review: "Reviewed", approve: "Approved", "request-changes": "Changes requested",
  accept: "Accepted", return: "Returned", reopen: "Reopened", paused: "Paused", continue: "Resumed",
  criteria: "Requirements changed", "plan changed": "Plan changed", removed: "Removed",
  amend: "Plan amended", resolve: "Question resolved", close: "Closed the epic",
  todo: STATUS.todo, in_progress: STATUS.in_progress, blocked: STATUS.blocked, done: STATUS.done,
  question: "Question", instruction: "Paused", reply: "Reply", comment: "Comment",
};

function time(at) {
  return `<time datetime="${new Date(at).toISOString()}">${escapeHtml(clock.format(at))}</time>`;
}

function dateSeparator(date) {
  return `<h3 class="thread-date"><span>${escapeHtml(date)}</span></h3>`;
}

function threadEntry({ id, action, name, createdAt, message, link = "", byline, content }) {
  return `<article class="thread-entry" data-${message ? "message" : "event"}-id="${escapeHtml(id)}" data-kind="${escapeHtml(action)}" tabindex="-1">
    <span aria-hidden="true" class="thread-avatar">${escapeHtml(Array.from(name || "")[0]?.toUpperCase() || "•")}</span>
    <div class="thread-words">
      ${link}
      <div class="thread-by">
        ${name ? `<strong>${escapeHtml(name)}</strong>` : ""}
        ${byline}
        ${time(createdAt)}</div>
      ${content}
    </div></article>`;
}

export function renderIdeaComments(comments) {
  if (!comments.length) return '<p class="thread-empty">No comments yet.</p>';
  let previousDate = "";
  let html = "";
  for (const { id, author, createdAt, text } of comments) {
    const date = day.format(createdAt);
    if (date !== previousDate) html += dateSeparator(date);
    previousDate = date;
    html += threadEntry({
      id, action: "comment", name: author, createdAt, message: true,
      byline: `<span class="thread-tag">${ACTIONS.comment}</span>`,
      content: `<p class="thread-text">${escapeHtml(text)}</p>`,
    });
  }
  return html;
}

function taskLink(task, key, label = task?.title) {
  if (!task) return `<span class="thread-note">${TASK_UNAVAILABLE}</span>`;
  return `<button type="button" class="thread-link" data-task-id="${escapeHtml(task.id)}" data-thread-link="${escapeHtml(key)}">${escapeHtml(label)} <span aria-hidden="true">↗</span></button>`;
}

function revisionLink(task, key, revision) {
  return `<button type="button" class="board-inline-action" data-task-id="${escapeHtml(task.id)}" data-revision="${revision}" data-thread-link="${escapeHtml(key)}-revision"
    aria-label="Revision ${revision} of ${escapeHtml(task.title)}">Revision ${revision} <span aria-hidden="true">↗</span></button>`;
}

function entryText(entry, body, checks, result) {
  if (result) {
    return `<dl class="thread-checks">${checks.map(([id, text]) =>
      `<dt>${escapeHtml(id)} <span class="thread-note">${result}</span></dt><dd class="thread-text" data-reading-key="${escapeHtml(entry.id)}:${escapeHtml(id)}">${prose(text)}</dd>`).join("")}</dl>`;
  }
  if (body) return `<p class="thread-text">${entry.kind ? escapeHtml(body) : prose(body)}</p>`;
  return entry.status === "return" ? `<p class="thread-note">${NO_INSTRUCTION}</p>` : "";
}

function address(message, reply, scope) {
  const lead = message.recipientKind === "lead";
  const recipient = lead ? "the epic lead" : message.recipient;
  const current = scope.epic.progress?.tasks[message.taskId]?.questionRecipient;
  const fallback = !lead && (reply ? reply.author !== message.recipient :
    current?.kind !== "owner" || current.name !== message.recipient);
  const state = reply ? (fallback ? "Answered by the epic lead" : "Answered")
    : fallback ? "Awaiting the epic lead at check-in" : "Awaiting check-in";
  return `${message.kind === "question" ? "Question" : "Pause instruction"} to ${recipient} · ${state}`;
}

function messageContext(message, messages, replies, scope) {
  if (message.kind === "question" || message.kind === "instruction") return address(message, replies.get(message.id), scope);
  if (message.kind !== "reply") return "";
  const original = messages.get(message.replyTo);
  if (!original) return "Original message unavailable";
  return `Reply to ${original.author} · ${day.format(original.createdAt)} ${clock.format(original.createdAt)}`;
}

function entryHtml(entry, context) {
  const { scope, tasks, revisions, messages, replies, superseded } = context;
  const { taskId, status, kind, createdAt, submissionNumber, progress } = entry;
  const action = kind || entry.decision || status;
  const actor = entry.author || entry.actor;
  const role = entry.manual ? "Manual change" : status === "review" ? "Reviewer" :
    ["accept", "return", "reopen", "continue", "paused", "close", "amend", "resolve"].includes(status) ? "Lead" :
    status === "submit" ? "Worker" : "";
  const name = role && actor?.toLowerCase() === role.toLowerCase() ? role : actor;
  const note = kind ? messageContext(entry, messages, replies, scope) : entry.criterion && `Requirement · ${entry.criterion}`;
  const closure = scope.epic.pilot?.closure;
  const closed = status === "close" && closure?.at === createdAt;
  const task = tasks.get(taskId);
  const related = tasks.get(entry.relatedTaskId);
  const pause = status === "paused" && related ? reopenedPrerequisite(related.title) : undefined;
  const body = entry.text || pause || entry.reason || (closed && closure.observed);
  const label = entry.manual ? `${STATUS[entry.previousStatus] ?? entry.previousStatus} → ${STATUS[status]}` : ACTIONS[action] || action;
  const checks = entry.checks && Object.entries(entry.checks);
  const result = checks?.length && (status === "accept" ? "Passed" : "Needs correction");
  const hasRevision = task && Number.isSafeInteger(submissionNumber) && submissionNumber > 0;
  const count = progress && `${progress.before}/${progress.previousTotal ?? progress.total} → ${progress.after}/${progress.total} accepted`;
  const earlier = submissionNumber && (submissionNumber < revisions.get(taskId) ||
    (superseded.has(taskId) && ["submit", "review", "accept", "return"].includes(status)));
  if (context.query) {
    // Match the visible check rows or pause link instead of the underlying event reason.
    const fields = [name, role, label, entry.assignee, note, count, earlier && "Earlier revision",
      hasRevision && `Revision ${submissionNumber}`, closed && "View closure evidence",
      taskId ? task?.title ?? TASK_UNAVAILABLE : kind && "Epic"];
    if (entry.relatedTaskId) fields.push("Prerequisite", pause ?? related?.title ?? TASK_UNAVAILABLE);
    if (!pause && result) {
      for (const [id, text] of checks) fields.push(`${id} ${result}`, text);
    } else if (!pause) {
      fields.push(body || (status === "return" && NO_INSTRUCTION));
    }
    if (!fields.some(field => field && field.toLowerCase().includes(context.query))) return "";
  }
  return threadEntry({
    id: entry.id, action, name, createdAt, message: Boolean(kind),
    link: taskId && !scope.task ? taskLink(task, entry.id) : "",
    byline: `
      ${role && name !== role ? `<span class="thread-note">${role}</span>` : ""}
      <span class="thread-tag">${escapeHtml(label)}</span>
      ${hasRevision ? revisionLink(task, entry.id, submissionNumber) : ""}
      ${!taskId && kind ? '<span class="thread-note">Epic</span>' : ""}
      ${entry.assignee ? escapeHtml(entry.assignee) : ""}
      ${count ? `<span class="thread-count">${count}</span>` : ""}
      ${earlier ? '<span class="thread-note">Earlier revision</span>' : ""}`,
    content: `
      ${note ? `<p class="thread-note">${escapeHtml(note)}</p>` : ""}
      ${pause ? "" : entryText(entry, body, checks, result)}
      ${entry.relatedTaskId ? `<div class="thread-links"><span class="thread-note">Prerequisite</span> ${taskLink(related, entry.id + "-related", pause)}</div>` : ""}
      ${closed ? '<button class="thread-link" type="button" data-pane="plan" data-thread-link="closure">View closure evidence ↗</button>' : ""}`,
  });
}

function recap(visit, timeline, tasks, progress) {
  const { visitSince, firstVisit, visitCompleted, visitTotal, changedTaskIds } = visit;
  if (visitSince == null || visitTotal == null || visitCompleted == null) return "";
  const recent = timeline.filter(entry => entry.createdAt > visitSince);
  const changed = [...(changedTaskIds || [])].filter(id => tasks.has(id));
  const labels = new Map();
  for (const entry of recent) {
    if (!entry.taskId || ROUTINE.has(entry.status) || entry.status === "submit" || entry.status === "review") continue;
    const label = entry.manual ? STATUS[entry.status] : ACTIONS[entry.kind || entry.status];
    if (!label) continue;
    const previous = labels.get(entry.taskId);
    labels.set(entry.taskId, previous && previous !== label ? previous + " → " + label : label);
  }
  if (!recent.length && !changed.length && visitTotal === progress.total && visitCompleted === progress.completed) {
    return firstVisit ? "" : '<p class="thread-note">No changes since your last visit.</p>';
  }
  const counts = [`${visitCompleted}/${visitTotal}`];
  for (const { progress: change } of recent) {
    if (change) counts.push(`${change.after}/${change.total}`);
  }
  const current = `${progress.completed}/${progress.total}`;
  if (counts.at(-1) !== current) counts.push(current);
  const rows = changed.map(id => `<div class="thread-change">${taskLink(tasks.get(id), "visit-" + id)}
    <span class="thread-note">Changed</span><span>${labels.get(id) || ""}</span></div>`).join("");
  return `<section class="thread-recap"><div class="thread-by">
    <h3>${firstVisit ? "This visit" : "Since your last visit"}</h3>
    <span class="thread-count">${counts.join(" → ")} ${progress.unit}</span></div>
    ${changed.length > 3 ? `<details data-pilot-section="changed"><summary>${changed.length} changed tasks</summary>${rows}</details>` : rows}</section>`;
}

function routineGroup(entries, context) {
  const [first, last] = context.scope.task ? [entries[0], entries.at(-1)] : [entries.at(-1), entries[0]];
  return `<details class="thread-history" data-pilot-section="${escapeHtml(first.id)}">
    <summary>${entries.length} routine update${entries.length === 1 ? "" : "s"}
      <span>${time(first.createdAt)}${first === last || first.createdAt === last.createdAt ? "" : "–" + time(last.createdAt)}</span></summary>
    ${entries.map(entry => entryHtml(entry, context)).join("")}</details>`;
}

export function activityQuery(scope, state) {
  return scope.task ? "" : state.activitySearch?.trim().toLowerCase() || "";
}

export function renderConversationFeed(scope, data, visit = {}) {
  const tasks = new Map();
  const outside = new Set();
  for (const task of scope.snapshot.tasks) {
    if (task.epicId === scope.epic.id) tasks.set(task.id, task);
    else outside.add(task.id);
  }
  // An unavailable task can still have history. Exclude only known mismatches.
  const inScope = entry => (!entry.epicId || entry.epicId === scope.epic.id) && !outside.has(entry.taskId)
    && (!scope.task || entry.taskId === scope.task.id);
  const messages = new Map(data.messages.filter(inScope).map(message => [message.id, message]));
  const replies = new Map();
  const seen = new Set();
  for (const message of messages.values()) {
    if (message.kind === "reply") replies.set(message.replyTo, message);
    seen.add(message.sourceId || message.id);
  }
  const timeline = [...messages.values()];
  const pilotTasks = scope.epic.pilot?.tasks || [];
  const revisions = new Map(pilotTasks.map(work => [work.id, work.submissionNumber]));
  const superseded = new Set(pilotTasks.filter(work => work.previousSubmission).map(work => work.id));
  const submissions = new Map();
  let incomplete = false;
  for (const change of data.activity) {
    if (!inScope(change) || seen.has(change.id)) continue;
    seen.add(change.id);
    timeline.push(change);
    if (change.status === "submit") submissions.set(change.taskId, (submissions.get(change.taskId) || 0) + 1);
    if (change.submissionNumber) revisions.set(change.taskId, Math.max(revisions.get(change.taskId) || 0, change.submissionNumber));
    if (change.manual) continue;
    if ((change.status === "accept" && !change.progress) ||
      (["submit", "review", "accept", "return"].includes(change.status) && !change.submissionNumber)) incomplete = true;
  }
  // The API keeps tracker order for simultaneous decisions. Never sort these by a generated ID.
  timeline.sort((a, b) => a.createdAt - b.createdAt);
  const query = activityQuery(scope, visit);
  const context = { scope, tasks, revisions, messages, replies, superseded, query };
  let html = scope.task || query ? "" : recap(visit, timeline, tasks, scope.epic.progress);
  if (!scope.task) timeline.reverse();
  for (const [id, count] of revisions) {
    if ((!scope.task || scope.task.id === id) && count > (submissions.get(id) || 0)) incomplete = true;
  }
  if (incomplete) html += '<p class="thread-note">Some earlier history is unavailable. Only recorded counts and revisions are shown.</p>';
  if (!query && !timeline.length) html += `<p class="thread-empty">No public activity is available for this ${scope.task ? "task" : "epic"}.</p>`;
  let previousDate = "";
  let pending = [];
  let matches = 0;
  for (const entry of timeline) {
    // Surface matching routine updates directly, even if their original group was collapsed.
    const routine = !query && !entry.progress && ROUTINE.has(entry.status);
    const rendered = routine ? "" : entryHtml(entry, context);
    if (query && !rendered) continue;
    matches++;
    const date = day.format(entry.createdAt);
    if (pending.length && (!routine || date !== previousDate)) {
      html += routineGroup(pending, context);
      pending = [];
    }
    if (date !== previousDate) html += dateSeparator(date);
    previousDate = date;
    if (routine) pending.push(entry);
    else html += rendered;
  }
  if (pending.length) html += routineGroup(pending, context);
  if (query) {
    const count = matches ? `${matches} matching update${matches === 1 ? "" : "s"}` : "No matching activity";
    return `<div class="thread-by"><span class="thread-note" role="status">${count}</span>
      <button type="button" class="thread-link" data-thread-link="clear-search" data-clear-activity-search>Clear search</button></div>` + html;
  }
  if (!messages.size && timeline.length && scope.epic.progress?.phase === "completed") {
    html += '<p class="thread-note">No board messages are available alongside this history.</p>';
  }
  return html;
}
