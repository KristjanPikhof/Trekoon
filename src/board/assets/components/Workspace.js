import { preserveDetailsState } from "./Component.js";
import { renderTaskCard } from "./TaskCard.js";
import {
  cx,
  escapeHtml,
  fieldClasses,
  formatDate,
  hasLongTaskTitle,
  neutralChipClasses,
  panelClasses,
  readStatusLabel,
  renderCheckIcon,
  renderCopyIcon,
  renderEpicCountSummary,
  renderEmptyState,
  renderIcon,
  renderStatusBadge,
  renderTaskMeta,
  secondaryPanelClasses,
  sectionLabelClasses,
  STATUS_LABELS,
  STATUS_ORDER,
} from "./helpers.js";
import { DEFAULT_STATUS_FILTER, orderEpicsNewestFirst } from "../state/store.js";
import { getSelectableStatuses, VIEW_MODES } from "../state/utils.js";

const ACTIVE_LANE_ORDER = ["todo", "in_progress", "blocked"];

function compactId(id) {
  const value = typeof id === "string" ? id.trim() : "";
  if (value.length <= 12) {
    return value;
  }

  return `${value.slice(0, 8)}...${value.slice(-4)}`;
}

function normalizeTaskGroups(groups, fallbackTasks = []) {
  const groupsByStatus = new Map((Array.isArray(groups) ? groups : []).map((group) => [group.status, group]));

  return ACTIVE_LANE_ORDER.map((status) => {
    const group = groupsByStatus.get(status);
    const items = Array.isArray(group?.items)
      ? group.items
      : fallbackTasks.filter((task) => task.status === status);
    return {
      status,
      items,
      count: typeof group?.count === "number" ? group.count : items.length,
    };
  });
}

function normalizeDoneTasks(doneTasks, fallbackTasks = []) {
  if (doneTasks && Array.isArray(doneTasks.items)) {
    return doneTasks;
  }

  const items = fallbackTasks.filter((task) => task.status === "done").slice(0, 4);
  return {
    items,
    totalCount: items.length,
    visibleCount: items.length,
    hiddenCount: 0,
    limit: 4,
    hasMore: false,
  };
}

// ---------------------------------------------------------------------------
// Workspace header
// ---------------------------------------------------------------------------

function renderViewModeIcon(viewId) {
  if (viewId === "kanban") {
    return `
      <svg class="board-view-switch__icon" aria-hidden="true" viewBox="0 0 16 16" fill="none">
        <rect x="2.25" y="3" width="3" height="10" rx="1.1" fill="currentColor"></rect>
        <rect x="6.5" y="5" width="3" height="8" rx="1.1" fill="currentColor" opacity="0.92"></rect>
        <rect x="10.75" y="4" width="3" height="9" rx="1.1" fill="currentColor" opacity="0.8"></rect>
      </svg>
    `;
  }

  return `
    <svg class="board-view-switch__icon" aria-hidden="true" viewBox="0 0 16 16" fill="none">
      <circle cx="3" cy="4" r="1" fill="currentColor"></circle>
      <circle cx="3" cy="8" r="1" fill="currentColor"></circle>
      <circle cx="3" cy="12" r="1" fill="currentColor"></circle>
      <path d="M6 4H13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>
      <path d="M6 8H13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>
      <path d="M6 12H13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>
    </svg>
  `;
}

function renderWorkspaceHeader(props) {
  const {
    selectedEpic,
    snapshotEpics,
    store,
    activeTaskCount,
    recentlyDoneTasks,
  } = props;

  const taskStatusFilter = store.taskStatusFilter || { ...DEFAULT_STATUS_FILTER };
  const isTaskFilterNonDefault = ACTIVE_LANE_ORDER.some(s => taskStatusFilter[s] !== DEFAULT_STATUS_FILTER[s]);

  const description = selectedEpic.description?.trim() || "";
  const inlineSelect = `${fieldClasses()} !py-1 !px-2 !text-xs !min-h-0 !rounded-xl`;
  const epicStatusTooltip = "Change this epic's overall status.";
  const epicSelectTooltip = "Switch the workspace to a different epic.";
  const bulkStatusTooltip = "Set every task in this epic to the same status after confirmation.";
  const notesTooltip = "Show or hide this epic's description.";
  const copyTooltip = "Copy this epic's UUID.";
  const copyLabel = `Copy epic UUID for ${selectedEpic.title}`;
  const isCopied = store.copyFeedback?.epicId === selectedEpic.id;
  const notesPanelId = `board-notes-panel-${selectedEpic.id}`;
  const orderedEpics = orderEpicsNewestFirst(snapshotEpics);

  return `
    <header class="board-workspace-header">
      <div class="board-wh__row-1">
        <h2 class="board-wh__title">${escapeHtml(selectedEpic.title)}</h2>
        <div class="board-wh__controls">
          <form class="inline-flex" data-epic-status-form="${escapeHtml(selectedEpic.id)}">
            <label class="board-wh__control-label">
              <span class="board-wh__control-text">Epic status</span>
              <select class="${inlineSelect}" name="status" aria-label="Epic status" title="${escapeHtml(epicStatusTooltip)}" ${store.isMutating ? "disabled" : ""}>
                ${getSelectableStatuses(selectedEpic.status).map(s => `<option value="${escapeHtml(s)}" ${selectedEpic.status === s ? 'selected' : ''}>${escapeHtml(STATUS_LABELS[s] ?? s)}</option>`).join('')}
              </select>
            </label>
          </form>
          <span class="board-wh__sep" aria-hidden="true"></span>
          <label class="board-wh__control-label board-wh__inline-label" for="board-epic-select">
            <span class="board-wh__control-text">Epic</span>
            <select class="${inlineSelect}" id="board-epic-select" title="${escapeHtml(epicSelectTooltip)}" aria-label="Choose epic" ${store.isMutating ? "disabled" : ""}>
              ${orderedEpics.map((epic) => `
                <option value="${escapeHtml(epic.id)}" ${store.selectedEpicId === epic.id ? "selected" : ""}>
                  ${escapeHtml(epic.title)}
                </option>
              `).join("")}
            </select>
          </label>
        </div>
      </div>

      <div class="board-wh__row-2">
        <div class="board-wh__meta">
          <span class="${neutralChipClasses()}">ID ${escapeHtml(compactId(selectedEpic.id))}</span>
          ${renderEpicCountSummary(selectedEpic)}
          <span class="${neutralChipClasses()}">${activeTaskCount} active</span>
          <span class="${neutralChipClasses()}">${recentlyDoneTasks.totalCount} recently done</span>
          ${store.isMutating ? `<span class="${neutralChipClasses()}">Saving\u2026</span>` : ""}
        </div>
        <div class="board-filter-bar">
          ${ACTIVE_LANE_ORDER.map(status => {
            const active = taskStatusFilter[status] !== false;
            const count = selectedEpic.counts?.[status] ?? 0;
            return `<button type="button" class="board-filter-pill ${active ? 'board-filter-pill--active' : 'board-filter-pill--inactive'} board-filter-pill--${status}" data-toggle-task-status-filter="${status}" aria-pressed="${active}" title="${active ? 'Hide' : 'Show'} ${STATUS_LABELS[status]} tasks">${STATUS_LABELS[status]} (${count})</button>`;
          }).join('')}
          ${isTaskFilterNonDefault ? `<button type="button" class="board-filter-pill board-filter-pill--reset" data-reset-task-filter title="Reset filters to defaults">Reset</button>` : ''}
        </div>
        <div class="board-wh__actions">
          <div class="board-wh__action-group">
            <button type="button" class="board-copy-btn ${isCopied ? "board-copy-btn--active" : ""}" data-copy-epic-id="${escapeHtml(selectedEpic.id)}" aria-label="${escapeHtml(isCopied ? `Copied epic UUID for ${selectedEpic.title}` : copyLabel)}" title="${escapeHtml(isCopied ? "Epic UUID copied." : copyTooltip)}">
              ${isCopied ? renderCheckIcon() : renderCopyIcon()}
              <span class="board-copy-btn__label">${isCopied ? "Copied" : "Copy ID"}</span>
            </button>
            ${description ? `
              <button type="button" class="board-wh__notes-btn ${store.notesPanelOpen ? "board-wh__notes-btn--active" : ""}" data-toggle-notes aria-label="Toggle epic notes" aria-expanded="${store.notesPanelOpen}" aria-controls="${escapeHtml(notesPanelId)}" title="${escapeHtml(notesTooltip)}">
                ${renderIcon("subject", "text-[16px]")}
                <span>Description</span>
              </button>
            ` : ""}
            <details class="board-wh__notes-btn board-wh__actions-menu">
              <summary title="Open epic actions">${renderIcon("more_horiz", "text-[16px]")}<span>Actions</span></summary>
              <form class="mt-3 grid gap-3" data-form-id="bulk-status:${escapeHtml(selectedEpic.id)}" data-bulk-status-form="${escapeHtml(selectedEpic.id)}">
                <label class="grid gap-2">
                  <span class="${sectionLabelClasses()}">Bulk status</span>
                  <select class="${inlineSelect}" name="status" aria-label="Set every task to status" title="${escapeHtml(bulkStatusTooltip)}" required ${store.isMutating ? "disabled" : ""}>
                    <option value="">Choose status...</option>
                    ${STATUS_ORDER.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(STATUS_LABELS[s] ?? s)}</option>`).join('')}
                  </select>
                </label>
                <label class="flex items-start gap-2 text-xs leading-5 text-[var(--board-text-muted)]">
                  <input type="checkbox" name="confirmBulkStatus" value="yes" ${store.isMutating ? "disabled" : ""} required />
                  <span>Confirm changing every task in this epic.</span>
                </label>
                <button type="submit" class="board-filter-pill board-filter-pill--reset justify-center" ${store.isMutating ? "disabled" : ""}>Apply to every task</button>
              </form>
            </details>
            <div class="board-view-switch" role="group" aria-label="Board views">
              ${store.viewModes.map((view) => {
                const icon = renderViewModeIcon(view.id);
                return `<button class="${cx(
                   "board-view-switch__tab",
                   view.active
                     ? "board-view-switch__tab--active"
                     : "",
                  )}" type="button" aria-label="${escapeHtml(view.label)} view" aria-pressed="${view.active}" data-view="${view.id}" title="${escapeHtml(`Switch to the ${view.label.toLowerCase()} view.`)}" ${store.isMutating ? "disabled" : ""}>${icon}<span class="board-view-switch__label">${escapeHtml(view.label)}</span></button>`;
              }).join("")}
            </div>
          </div>
        </div>
      </div>

      ${description ? `
        <div class="board-wh__notes-panel" id="${escapeHtml(notesPanelId)}" data-notes-panel ${store.notesPanelOpen ? "" : "hidden"}>
          <div class="board-wh__notes-body">${escapeHtml(description)}</div>
        </div>
      ` : ""}
    </header>
  `;
}

// ---------------------------------------------------------------------------
// Kanban columns
// ---------------------------------------------------------------------------

function renderKanbanColumns(props) {
  const { activeTaskGroups, visibleTasks, selectedTaskId, isMutating, taskStatusFilter, dragFeedback } = props;
  const filter = taskStatusFilter || { ...DEFAULT_STATUS_FILTER };
  const groups = normalizeTaskGroups(activeTaskGroups, visibleTasks);

  const columnsMarkup = groups
    .filter((group) => filter[group.status] !== false)
    .map((group) => {
    const status = group.status;
    const columnTasks = group.items;
    const columnTitle = readStatusLabel(status);
    const content = columnTasks.length === 0
      ? `<div class="board-column-empty">${renderEmptyState(`No ${columnTitle.toLowerCase()} work`, "This lane is clear for the current search.")}</div>`
      : columnTasks.map((task) => renderTaskCard({ task, selected: selectedTaskId === task.id, isMutating })).join("");

    // Re-apply drag-feedback class from store so a rerender during drag does
    // not silently wipe the visual feedback that was set by handleDragover.
    const feedbackClass = dragFeedback?.targetStatus === status
      ? (dragFeedback.kind === "valid" ? " board-drop-valid" : " board-drop-invalid")
      : "";

    return `
      <section class="board-column board-column--dense ${secondaryPanelClasses("flex min-h-[20rem] min-w-0 flex-col p-3")}" aria-labelledby="column-${status}">
        <header class="board-column__header flex items-start justify-between gap-3 border-b border-[var(--board-border)] pb-3">
          <div class="min-w-0">
            <p class="${sectionLabelClasses()}">${escapeHtml(columnTitle)}</p>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              ${renderStatusBadge(status)}
              <span class="${neutralChipClasses()}">${columnTasks.length} item${columnTasks.length === 1 ? "" : "s"}</span>
            </div>
          </div>
          ${columnTasks.length > 0 ? `<span class="board-column__count text-xs font-medium text-[var(--board-text-soft)]">${columnTasks.length === 1 ? "1 task" : `${columnTasks.length} tasks`}</span>` : ""}
        </header>
        <div class="board-column__tasks mt-3 grid min-h-0 flex-1 content-start gap-2.5 overflow-auto pr-1 overscroll-contain${feedbackClass}" id="column-${status}" data-drop-status="${escapeHtml(status)}">${content}</div>
      </section>
    `;
  }).join("");

  return `<div class="board-kanban board-kanban--dense min-h-0 min-w-0 overflow-y-auto pr-1">${columnsMarkup}</div>`;
}

function renderRecentlyDoneTasks(props) {
  const { recentlyDoneTasks, selectedTaskId, isMutating } = props;
  const doneState = normalizeDoneTasks(recentlyDoneTasks);

  if (doneState.totalCount === 0) {
    return "";
  }

  const cards = doneState.items.map((task) => renderTaskCard({
    task,
    selected: selectedTaskId === task.id,
    isMutating,
  })).join("");

  return `
    <section class="board-recent-done" aria-labelledby="board-recent-done-title">
      <header class="board-recent-done__header">
        <div>
          <p class="${sectionLabelClasses()}" id="board-recent-done-title">Recently Done</p>
          <p class="board-recent-done__summary">${doneState.visibleCount} of ${doneState.totalCount} completed task${doneState.totalCount === 1 ? "" : "s"} shown</p>
        </div>
        ${doneState.hasMore ? `
          <button type="button" class="board-recent-done__load" data-load-more-done-tasks ${isMutating ? "disabled" : ""}>
            Load more
            <span class="board-recent-done__hidden">${doneState.hiddenCount} more</span>
          </button>
        ` : ""}
      </header>
      <div class="board-recent-done__tasks">${cards}</div>
    </section>
  `;
}

// ---------------------------------------------------------------------------
// List rows
// ---------------------------------------------------------------------------

function renderListRow(task, selected) {
  const longTitle = hasLongTaskTitle(task.title);
  const taskTooltip = `Open task details for ${task.title}.`;

  return `
    <button
      type="button"
      class="board-list-row ${cx(
        "w-full text-left grid gap-3 rounded-[22px] border px-4 py-3 transition duration-200 lg:grid-cols-[minmax(0,2fr)_150px_minmax(0,210px)_150px] lg:items-start",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--board-border-strong)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--board-surface)]",
        selected
          ? "border-[var(--board-border-strong)] bg-[var(--board-accent-soft)] shadow-focus"
          : "border-[var(--board-border)] bg-white/[0.02] hover:border-[var(--board-border-strong)] hover:bg-white/[0.04]",
      )}"
      data-task-id="${escapeHtml(task.id)}"
      aria-pressed="${selected}"
      aria-label="${escapeHtml(task.title)}"
      title="${escapeHtml(taskTooltip)}"
    >
      <div class="board-list-row__summary min-w-0">
        <div class="board-list-row__summary-head flex min-w-0 flex-wrap items-start justify-between gap-2">
          <strong class="board-list-row__title block min-w-0 text-sm font-semibold text-[var(--board-text)] sm:text-[0.98rem]">${escapeHtml(task.title)}</strong>
          ${longTitle ? `<span class="board-list-row__cue ${neutralChipClasses()}">Open</span>` : ""}
        </div>
        ${task.description?.trim() ? `<p class="board-list-row__description mt-2 text-sm leading-5 text-[var(--board-text-muted)] board-clamped-text__preview board-clamped-text__preview--2">${escapeHtml(task.description.trim())}</p>` : ""}
      </div>
      <div class="board-list-row__status">${renderStatusBadge(task.status)}</div>
      <div class="board-list-row__meta flex min-w-0 flex-wrap gap-2">${renderTaskMeta(task)}</div>
      <span class="board-list-row__updated text-sm text-[var(--board-text-muted)]">${escapeHtml(formatDate(task.updatedAt))}</span>
    </button>
  `;
}

function renderListView(props) {
  const { activeTasks, recentlyDoneTasks, visibleTasks, selectedTaskId, isMutating } = props;
  const activeRows = Array.isArray(activeTasks) ? activeTasks : visibleTasks.filter((task) => task.status !== "done");
  const doneState = normalizeDoneTasks(recentlyDoneTasks, visibleTasks);

  const rows = activeRows.length === 0
    ? renderEmptyState("No active tasks", "No active lane matches the current search.", "/")
    : activeRows.map((task) => renderListRow(task, selectedTaskId === task.id)).join("");
  const recentlyDoneMarkup = renderRecentlyDoneTasks({
    recentlyDoneTasks: doneState,
    selectedTaskId,
    isMutating,
  });

  return `
    <div class="board-list board-list--dense grid min-h-0 gap-4 grid-rows-[auto_1fr]">
      <div class="board-list__header hidden gap-3 px-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--board-text-soft)] lg:grid lg:grid-cols-[minmax(0,2fr)_150px_minmax(0,210px)_150px]">
        <span>Task</span>
        <span>Status</span>
        <span>Workflow</span>
        <span>Updated</span>
      </div>
      <div class="board-list__rows min-h-0 space-y-3 overflow-auto pr-1 overscroll-contain">${rows}</div>
      ${recentlyDoneMarkup}
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Workspace component
// ---------------------------------------------------------------------------

function render(props) {
  const {
    selectedEpic,
    selectedTask,
    snapshotEpics,
    store,
    activeTaskGroups,
    activeTasks,
    recentlyDoneTasks,
    visibleTasks,
  } = props;

  const selectedTaskId = selectedTask?.id ?? null;
  const taskGroups = normalizeTaskGroups(activeTaskGroups, visibleTasks);
  const doneTasks = normalizeDoneTasks(recentlyDoneTasks, visibleTasks);
  const activeTaskCount = taskGroups.reduce((total, group) => total + group.count, 0);

  const viewModes = VIEW_MODES.map((view) => ({
    active: store.view === view,
    id: view,
    label: view === "kanban" ? "Kanban" : "Rows",
  }));

  const headerMarkup = renderWorkspaceHeader({
    selectedEpic,
    snapshotEpics,
    store: {
      copyFeedback: store.copyFeedback,
      notesPanelOpen: store.notesPanelOpen,
      isMutating: store.isMutating,
      selectedEpicId: selectedEpic.id,
      view: store.view,
      viewModes,
      taskStatusFilter: store.taskStatusFilter,
    },
    activeTaskCount,
    recentlyDoneTasks: doneTasks,
  });

  const mainMarkup = store.view === "kanban"
    ? renderKanbanColumns({ activeTaskGroups: taskGroups, visibleTasks, selectedTaskId, isMutating: store.isMutating, taskStatusFilter: store.taskStatusFilter, dragFeedback: store.dragFeedback ?? null })
    : renderListView({ activeTasks, recentlyDoneTasks: doneTasks, visibleTasks, selectedTaskId, isMutating: store.isMutating });
  const contentMarkup = store.view === "kanban"
    ? `<div class="board-workspace-stack">${mainMarkup}${renderRecentlyDoneTasks({ recentlyDoneTasks: doneTasks, selectedTaskId, isMutating: store.isMutating })}</div>`
    : mainMarkup;

  return `
    <section class="board-workspace ${panelClasses("grid min-h-0 min-w-0 grid-rows-[auto_1fr] overflow-hidden p-5 sm:p-6")}" aria-label="Workspace">
      ${headerMarkup}
      <div class="board-content mt-4 min-h-0 min-w-0 overflow-hidden">
        ${contentMarkup}
      </div>
    </section>
  `;
}

/**
 * Workspace component — workspace header + content (kanban or list view).
 */
export function createWorkspace() {
  let container = null;
  let lastHtml = null;

  return {
    mount(el) {
      container = el;
      return this;
    },
    update(props) {
      if (!container) return;
      const html = render(props);
      if (html !== lastHtml) {
        preserveDetailsState(container, () => {
          container.innerHTML = html;
        });
        lastHtml = html;
      }
    },
    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastHtml = null;
    },
  };
}
