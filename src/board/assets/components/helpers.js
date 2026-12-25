import { STATUS } from "../state/task-groups.js";
import { escapeHtml, formatDate, getSelectableStatuses, normalizeStatus } from "../state/utils.js";

export { escapeHtml, formatDate };

// Match from the start of a path so slashes and hyphens cannot trigger repeated scans.
const token = /(^[ \t]*(?:\$ |(?:bunx?|npm|npx|git|trekoon|pnpm|yarn|cargo|go|python3?|node|curl|make) )[^\n]*|`[^`\n]+`|https?:\/\/[^\s<>`]+|(?<![\w./:-])[\w./-]+\.(?:mjs|[jt]sx?|md|sql|css|html|log|json|txt|png|jpg|webp|pdf|csv|sh|py|yml|yaml)\b|\b[a-f\d]{7,64}\b)/gmu;
// Single-letter initials also cover the last period in e.g. and i.e.
const SENTENCE_GAP = /(?<=[.!?])(?<![^\p{L}](?:\p{L}|Dr|Mrs?|Ms|Prof|Sr|Jr|St|vs|etc)\.) +(?=\p{Lu})/gu;

export function prose(value) {
  return String(value).split("\n").map(proseParagraph).join("\n");
}

function proseParagraph(text) {
  const dense = text.length > 340;
  let offset = 0;
  let lastBreak = 0;
  return text.split(token).map((part, i) => {
    const start = offset;
    offset += part.length;
    if (i % 2) {
      if (/^https?:\/\//u.test(part)) return escapeHtml(part);
      return `<code>${escapeHtml(part.replace(/^`|`$/gu, ""))}</code>`;
    }
    if (!dense) return escapeHtml(part);
    // Keep the original spaces for copying and never break up code or commands.
    let html = "";
    let from = 0;
    for (const match of part.matchAll(SENTENCE_GAP)) {
      const position = start + match.index;
      if (position - lastBreak < 180 || text.length - position < 80) continue;
      html += escapeHtml(part.slice(from, match.index)) + `<span class="prose-break">${match[0]}</span>`;
      from = match.index + match[0].length;
      lastBreak = position;
    }
    return html + escapeHtml(part.slice(from));
  }).join("");
}

const clock = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function timestamp(at) {
  return at ? `<time datetime="${new Date(at).toISOString()}">${escapeHtml(clock.format(at))}</time>` : "";
}

export function detailNavigation(item, visible, label) {
  const index = visible.findIndex(entry => entry.id === item.id);
  if (index < 0) return { position: "Outside current results" };
  return {
    position: `${label} ${index + 1} of ${visible.length}`,
    previous: visible[index - 1]?.id,
    next: visible[index + 1]?.id,
  };
}

// ---------------------------------------------------------------------------
// Status labels & styles
// ---------------------------------------------------------------------------

const STATUS_BADGE_STYLES = {
  todo: "board-status-badge--todo",
  blocked: "board-status-badge--blocked",
  in_progress: "board-status-badge--in-progress",
  done: "board-status-badge--done",
};

// ---------------------------------------------------------------------------
// Class-name helpers
// ---------------------------------------------------------------------------

function cx(...classNames) {
  return classNames.filter(Boolean).join(" ");
}

export function panelClasses(extra = "") {
  return cx(
    "rounded-2xl border border-[var(--board-border)] bg-[var(--board-surface)] shadow-panel",
    extra,
  );
}

export function secondaryPanelClasses(extra = "") {
  return cx(
    "rounded-xl border border-[var(--board-border)] bg-[var(--board-surface-2)]",
    extra,
  );
}

export function sectionLabelClasses() {
  return "board-section-label";
}

export function neutralChipClasses() {
  return "inline-flex items-center rounded-full border border-white/10 px-2.5 text-[11px] font-medium text-[var(--board-text-muted)]";
}

export function buttonClasses(options = {}) {
  return cx("board-button", options.kind === "primary" && "board-button--primary");
}

export function fieldClasses() {
  return "board-field";
}

function statusBadgeClasses(status) {
  return cx(
    "board-status-badge inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em]",
    STATUS_BADGE_STYLES[normalizeStatus(status)],
  );
}

// ---------------------------------------------------------------------------
// Render helpers
// ---------------------------------------------------------------------------

export function renderCopyIcon() {
  return `
    <svg class="board-inline-icon" aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <rect x="5" y="2.75" width="7" height="9" rx="1.5" stroke="currentColor" stroke-width="1.35"></rect>
      <path d="M4 5.75H3.5C2.67157 5.75 2 6.42157 2 7.25V12C2 12.8284 2.67157 13.5 3.5 13.5H8.25C9.07843 13.5 9.75 12.8284 9.75 12V11.5" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"></path>
    </svg>
  `;
}

export function renderCheckIcon() {
  return `
    <svg class="board-inline-icon" aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <path d="M3.5 8.4L6.4 11.1L12.5 4.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path>
    </svg>
  `;
}

export function readStatusLabel(rawStatus) {
  if (typeof rawStatus !== "string" || rawStatus.trim().length === 0) {
    return "Unknown";
  }

  return STATUS[normalizeStatus(rawStatus)];
}

export function renderStatusBadge(rawStatus, label = readStatusLabel(rawStatus)) {
  return `<span class="${statusBadgeClasses(rawStatus)}">${escapeHtml(label)}</span>`;
}

export function renderStatusSelect(name, selectedStatus, disabled = false) {
  const statuses = getSelectableStatuses(selectedStatus);
  return `
    <select class="${fieldClasses()}" name="${escapeHtml(name)}" ${disabled ? "disabled" : ""}>
      ${statuses.map((status) => `
        <option value="${escapeHtml(status)}" ${selectedStatus === status ? "selected" : ""}>${escapeHtml(STATUS[status] ?? status)}</option>
      `).join("")}
    </select>
  `;
}

// ---------------------------------------------------------------------------
// Description rendering helpers
// ---------------------------------------------------------------------------

export function renderDescriptionPreview(description) {
  if (!description || description.trim().length === 0) return "";
  return `<p class="board-related-item__description mt-2 text-sm leading-6 text-[var(--board-text-muted)]">${escapeHtml(description)}</p>`;
}

export const BRIEF_HEADING = /^(\p{Lu}[\p{L}\p{N} &()-]{0,32}):(?:[ \t]+|$)/u;

export function renderReadingBrief(text, heading) {
  const full = (text || "").trim();
  if (!full) return "";
  const lines = full.split(/\r?\n/u);
  const end = lines.findIndex((line, i) => i > 0 && (!line.trim() || BRIEF_HEADING.test(line)));
  const first = end < 0 ? full : lines.slice(0, end).join("\n").trim();
  if (first === full && full.length <= 320) return `<p class="reader-summary">${escapeHtml(full)}</p>`;
  const summary = first.length <= 320 ? first : first.slice(0, 316).replace(/\s+\S*$/, "") + "…";
  return `<div class="reader-expandable-brief"><p class="reader-summary">${escapeHtml(summary)}</p>
    <details><summary>${escapeHtml(heading)}</summary><p class="reader-brief">${escapeHtml(full)}</p></details></div>`;
}

// ---------------------------------------------------------------------------
// Misc shared helpers
// ---------------------------------------------------------------------------

export function readNodeLabel(kind, title) {
  if (kind === "task") return `Task: ${title}`;
  if (kind === "subtask") return `Subtask: ${title}`;
  return title;
}

export function shouldUseTaskModal(boardState) {
  return Boolean(boardState?.taskModalOpen && boardState?.selectedTask);
}

export function shouldUseSubtaskModal(boardState) {
  return Boolean(boardState?.subtaskModalOpen && boardState?.selectedSubtask);
}

export function lookupNode(snapshot, id) {
  return snapshot.tasks.find((task) => task.id === id)
    ?? snapshot.subtasks.find((subtask) => subtask.id === id)
    ?? null;
}
