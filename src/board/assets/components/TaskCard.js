import { STATUS } from "../state/task-groups.js";
import { frameIcon } from "./FrameIcon.js";
import { escapeHtml } from "./helpers.js";

const shortTime = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const exactTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" });

export function taskSymbol(status) {
  if (status === "accepted" || status === "done") return frameIcon("checked");
  if (["needs", "paused", "returned", "reopened", "blocked"].includes(status)) return frameIcon("alert");
  if (status === "assigned" || status === null) return frameIcon("person");
  if (status === "review") return frameIcon("activity");
  return frameIcon("circle");
}

function renderTime(timestamp) {
  if (!Number.isFinite(timestamp)) return '<span class="task-time">No updates</span>';
  const full = escapeHtml("Updated " + exactTime.format(timestamp));
  return `<time class="task-time" datetime="${new Date(timestamp).toISOString()}" title="${full}" aria-label="${full}">${frameIcon("clock")}${shortTime.format(timestamp)}</time>`;
}

function renderOwner(owner) {
  const avatar = owner ? `<span aria-hidden="true">${escapeHtml(Array.from(owner)[0].toUpperCase())}</span>` : frameIcon("person");
  return `<span class="task-person">${avatar}${escapeHtml(owner || "Unassigned")}</span>`;
}

export function renderTaskCard({
  task, status = task.status, reason, prerequisites = [], rechecks = [], updatedAt = task.updatedAt, owner = task.owner,
  selected = false, isMutating = false, reviewed = false, list = false, tagged = false,
  changed = false, descriptions = false, canDrag = true,
}) {
  const draggable = !isMutating && !reviewed && !list && canDrag;
  const title = `<span class="task-title">${changed ? '<span class="task-changed">Changed</span>' : ""}${escapeHtml(task.title)}</span>`;
  const preview = descriptions && task.description?.trim()
    ? `<span class="task-description board-clamped-text__preview board-clamped-text__preview--2">${escapeHtml(task.description.trim())}</span>` : "";
  const tag = tagged ? `<span class="task-tag">${escapeHtml(STATUS[status])}</span>` : "";
  const message = reason ? `<span class="task-reason" title="${escapeHtml(reason)}">${escapeHtml(reason)}</span>` : "";
  const waiting = prerequisites.map(title => `<span class="task-dependency">${frameIcon("link")}<span>${escapeHtml(title)}</span></span>`).join("");
  const causes = rechecks.map(text => `<span class="task-reason">${escapeHtml(text)}</span>`).join("");
  const details = message + causes + waiting;
  const person = renderOwner(owner);
  const time = renderTime(updatedAt);

  return `<button type="button" class="${list ? "board-list-row" : "board-task-card"}" data-status="${escapeHtml(status)}"
      data-task-id="${escapeHtml(task.id)}" ${reviewed ? 'data-pilot-opener="tasks"' : ""}
      draggable="${draggable}" ${draggable ? 'data-draggable-task="true"' : ""} aria-pressed="${selected}">
    ${list ? `
      <span class="task-name">${taskSymbol(status)}<span>${title}${preview}</span></span>${person}
      <span class="task-message">${tag}${details || (!tag ? escapeHtml(STATUS[status]) : "")}</span>${time}` : `
      ${title}${preview}
      ${details ? `<span class="task-message">${details}</span>` : ""}
      <span class="task-footer">${person}${tag}${time}</span>
      <span class="task-expand">${frameIcon("expand")}</span>`}
    </button>`;
}
