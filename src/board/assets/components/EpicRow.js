import {
  escapeHtml,
  formatDate,
  neutralChipClasses,
  renderCheckIcon,
  renderCopyIcon,
  renderIcon,
  renderStatusBadge,
} from "./helpers.js";

/**
 * Render a single epic row for the overview table.
 *
 * @param {object} props
 * @param {object} props.epic
 * @param {boolean} [props.selected]
 * @param {boolean} [props.copied]
 * @returns {string}
 */
export function renderEpicRow(props) {
  const { epic, selected = false, copied = false } = props;

  const totalTasks = Array.isArray(epic.taskIds) ? epic.taskIds.length : 0;
  const counts = epic.counts || { blocked: 0, done: 0, in_progress: 0 };
  const statusLabel = String(epic.status ?? "todo").replace(/_/g, " ");
  const openLabel = `Open epic ${epic.title}`;
  const tooltip = `${openLabel}. ${totalTasks} task${totalTasks === 1 ? "" : "s"}.`;
  const copyLabel = `Copy epic UUID for ${epic.title}`;
  const copyTooltip = `Copy epic UUID ${epic.id}.`;
  const descriptionMarkup = epic.description?.trim()
    ? `<p class="board-epic-row__description text-sm text-[var(--board-text-muted)] board-clamped-text__preview board-clamped-text__preview--2">${escapeHtml(epic.description.trim())}</p>`
    : "";

  return `
    <div
      class="board-epic-row ${selected ? "board-epic-row--selected" : ""}"
      role="button"
      tabindex="0"
      aria-current="${selected}"
      aria-label="${escapeHtml(`${openLabel}. ${totalTasks} tasks. Status ${statusLabel}.`)}"
      title="${escapeHtml(tooltip)}"
      data-open-epic="${escapeHtml(epic.id)}"
    >
      <span class="board-epic-row__summary">
        <span class="board-epic-row__meta-row">
          <button
            type="button"
            class="board-copy-btn board-copy-btn--icon board-copy-btn--epic-row ${copied ? "board-copy-btn--active" : ""}"
            data-copy-epic-id="${escapeHtml(epic.id)}"
            aria-label="${escapeHtml(copied ? `Copied epic UUID for ${epic.title}` : copyLabel)}"
            title="${escapeHtml(copied ? "Epic UUID copied." : copyTooltip)}"
          >
            ${copied ? renderCheckIcon("board-inline-icon--sm") : renderCopyIcon("board-inline-icon--sm")}
          </button>
          <span class="board-epic-row__meta-copy-label">${copied ? "Copied" : "UUID"}</span>
        </span>
        <strong class="board-epic-row__title">${escapeHtml(epic.title)}</strong>
        ${descriptionMarkup}
      </span>
      <span class="board-epic-row__status">${renderStatusBadge(epic.status ?? "todo")}</span>
      <span class="board-epic-row__counts" aria-label="Epic progress counts">
        <span class="${neutralChipClasses()}">${totalTasks} task${totalTasks === 1 ? "" : "s"}</span>
        <span class="${neutralChipClasses()}">${counts.in_progress ?? 0} doing</span>
        <span class="${neutralChipClasses()}">${counts.done ?? 0} done</span>
        ${(counts.blocked ?? 0) > 0 ? `<span class="${neutralChipClasses()}">${counts.blocked} blocked</span>` : ""}
      </span>
      <span class="board-epic-row__updated">
        <span class="board-epic-row__label">Updated</span>
        <span>${escapeHtml(formatDate(epic.updatedAt))}</span>
      </span>
      <span class="board-epic-row__action-wrap" aria-hidden="true">
        <span class="board-epic-row__action">
          <span>View</span>
          ${renderIcon("chevron_right", "text-[16px]")}
        </span>
      </span>
    </div>
  `;
}
