import { escapeHtml } from "./helpers.js";

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const statusNames = { todo: "To do", in_progress: "In progress", blocked: "Waiting", done: "Completed" };

function time(at) {
  return `<time datetime="${new Date(at).toISOString()}">${escapeHtml(clock.format(at))}</time>`;
}

function taskLink(task) {
  return `<button type="button" class="thread-link" data-scope-task="${escapeHtml(task.id)}">${escapeHtml(task.title)} ›</button>`;
}

function byline(message, label) {
  return `<div class="thread-by"><strong>${escapeHtml(message.author)}</strong>
    <small>${label}</small>${time(message.createdAt)}</div>`;
}

function messageEntry(message, replies, scope, tasks) {
  const task = tasks.get(message.taskId);
  const addressed = message.kind === "question" || message.kind === "instruction";
  const lead = message.recipientKind === "lead";
  const recipient = lead ? "the epic lead" : message.recipient;
  const current = scope.epic.progress?.tasks[message.taskId]?.questionRecipient;
  const fallback = !lead && (replies.length ? replies[0].author !== message.recipient :
    current?.kind !== "owner" || current.name !== message.recipient);
  const state = replies.length ? (fallback ? "Answered by the epic lead" : "Answered")
    : fallback ? "Awaiting the epic lead at check-in" : "Awaiting check-in";
  const address = addressed ? `<p class="thread-address">${message.kind === "question" ? "Question" : "Pause instruction"} to ${escapeHtml(recipient)} · ${state}</p>` : "";
  const label = message.kind === "instruction" ? "Pilot instruction" : message.kind === "comment" ? "Comment" : "";
  return `<article class="thread-entry" data-message-id="${escapeHtml(message.id)}" tabindex="-1">
    <span aria-hidden="true" class="thread-avatar">${escapeHtml(Array.from(message.author)[0]?.toUpperCase() || "•")}</span>
    <div class="thread-words${addressed ? " thread-addressed" : ""}">
      ${byline(message, label)}${address}<p class="thread-text">${escapeHtml(message.text)}</p>
      ${!scope.task && task ? taskLink(task) : ""}
      ${replies.map(reply => `<article class="thread-reply" data-message-id="${escapeHtml(reply.id)}" tabindex="-1">
        ${byline(reply, "Reply")}<p class="thread-text">${escapeHtml(reply.text)}</p></article>`).join("")}
    </div></article>`;
}

function archive(scope, tasks) {
  const items = scope.task ? [scope.task] : [...tasks.values()];
  const summaries = new Map(scope.epic.pilot?.tasks.map(work => [work.id, work.submission?.summary]));
  const results = items.filter(task => summaries.get(task.id) || task.status === "done").map(task => {
    const summary = summaries.get(task.id);
    return `<li>${scope.task ? escapeHtml(task.title) : taskLink(task)} · ${summary ? escapeHtml(summary) : "Completed"}</li>`;
  });
  return `<section class="thread-archive"><h3>Results</h3>${results.length
    ? `<ul>${results.join("")}</ul>` : "<p>No task results were recorded.</p>"}
    <p class="thread-secondary">No conversation was recorded.</p></section>`;
}

export function renderConversationFeed(scope, data) {
  const tasks = new Map(scope.snapshot.tasks.filter(task => task.epicId === scope.epic.id).map(task => [task.id, task]));
  const inScope = entry => !scope.task || entry.taskId === scope.task.id;
  const messages = [...new Map(data.messages.filter(inScope).map(message => [message.id, message])).values()];
  const replies = new Map();
  const timeline = [];
  for (const message of messages) {
    if (message.kind === "reply") {
      if (!replies.has(message.replyTo)) replies.set(message.replyTo, []);
      replies.get(message.replyTo).push(message);
    } else {
      timeline.push(message);
    }
  }
  if (!messages.length && scope.epic.progress?.phase === "completed") return archive(scope, tasks);
  const seen = new Set(messages.map(message => message.sourceId || message.id));
  const changes = data.activity.filter(change => {
    if (!inScope(change) || seen.has(change.id)) return false;
    seen.add(change.id);
    return true;
  });
  function activity(change) {
    const task = tasks.get(change.taskId);
    const subject = task && !scope.task ? taskLink(task) : escapeHtml(task?.title || scope.epic.title);
    const actions = { submit: "submitted work for review", return: "requested changes", accept: "accepted the submission" };
    const description = change.actor && actions[change.status]
      ? `${subject} · ${escapeHtml(change.actor)} ${actions[change.status]}`
      : `${subject} moved to ${escapeHtml(statusNames[change.status] || change.status)}`;
    return `<p class="thread-event" data-event-id="${escapeHtml(change.id)}">${time(change.createdAt)} · ${description}.</p>`;
  }
  // Keep the latest status change in context. Older transitions are available on demand.
  if (changes.length) timeline.push(changes.at(-1));
  timeline.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  let previousDate = "";
  const entries = timeline.map(entry => {
    const date = day.format(entry.createdAt);
    const heading = date === previousDate ? "" : `<h3 class="thread-date">${escapeHtml(date)}</h3>`;
    previousDate = date;
    return heading + (entry.kind ? messageEntry(entry, replies.get(entry.id) || [], scope, tasks) : activity(entry));
  }).join("");
  return entries + (changes.length > 1 ? `<details class="thread-history"><summary>Earlier status changes (${changes.length - 1})</summary>${changes.slice(0, -1).map(activity).join("")}</details>` : "")
    + (messages.length ? "" : `<p class="thread-empty">No messages on this ${scope.task ? "task" : "epic"} yet.</p>`);
}
