import { rememberControl } from "../runtime/control-focus.js";
import { ORDINARY, REVIEWED_FILTERS, STATUS } from "../state/task-groups.js";
import { getSelectableStatuses } from "../state/utils.js";
import { preserveDetailsState } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { renderTaskCard, taskSymbol } from "./TaskCard.js";
import { escapeHtml, renderCheckIcon, renderCopyIcon } from "./helpers.js";

function selector(key, label, icon, options, labels) {
  const value = options[key];
  const active = key === "group" || (key === "filter" && value !== "all");
  return `<label class="task-tool${active ? " is-active" : ""}" title="${label}">
    ${frameIcon(icon)}<span>${key === "group" ? "Group: " : ""}${labels[value]}</span>${key === "group" ? frameIcon("chevron") : ""}
    <select aria-label="${label}" data-board-option="${key}">
      ${Object.entries(labels).map(([id, title]) =>
        `<option value="${id}" ${value === id ? "selected" : ""}>${id === "all" ? "All tasks" : title}</option>`).join("")}
    </select>
  </label>`;
}

function toolbar(epic, store) {
  const options = store.boardOptions;
  const copied = store.copyFeedback?.epicId === epic.id;
  const statuses = epic.pilot ? REVIEWED_FILTERS : ORDINARY;
  const filters = { all: "Filter", changed: "Changed", ...Object.fromEntries(statuses.map(key => [key, STATUS[key]])) };
  const finished = epic.pilot ? "Accepted" : "Done";
  const toggleLabel = (options.hideAccepted ? "Show " : "Hide ") + finished + " tasks";
  return `<div class="task-toolbar">
    ${selector("group", "Group tasks", "layers", options, { status: "Status", detailed: "Detailed", assignee: "Assignee" })}
    ${selector("sort", "Sort tasks", "sort", options, { updated: "Updated", title: "Title", plan: "Plan order" })}
    ${selector("filter", "Filter tasks", "filter", options, filters)}
    <button class="task-tool${options.hideAccepted ? " is-active" : ""}" type="button" data-toggle-accepted aria-label="${toggleLabel}" title="${toggleLabel}" aria-pressed="${!options.hideAccepted}">
      ${frameIcon(options.hideAccepted ? "hidden" : "checked")}<span>${options.hideAccepted ? "Hidden" : finished}</span>
    </button>
    <details data-customize>
      <summary class="task-tool" id="customize-view" aria-label="Customize" title="Customize view">${frameIcon("settings")}<span>Customize</span></summary>
      <div class="task-options">
        <label><input type="checkbox" data-board-option="descriptions" ${options.descriptions ? "checked" : ""}>Task descriptions</label>
        ${!epic.pilot ? `
        <form data-epic-status-form="${escapeHtml(epic.id)}">
          <label>Epic status <select name="status" ${store.isMutating ? "disabled" : ""}>
            ${getSelectableStatuses(epic.status).map(status => `<option value="${status}" ${epic.status === status ? "selected" : ""}>${escapeHtml(STATUS[status] ?? status)}</option>`).join("")}
          </select></label>
        </form>` : ""}
        <button type="button" data-copy-epic-id="${escapeHtml(epic.id)}">
          ${copied ? renderCheckIcon() : renderCopyIcon()}${copied ? "Copied" : "Copy epic ID"}
        </button>
        ${epic.description?.trim() ? `
          <button type="button" data-toggle-notes aria-expanded="${store.notesPanelOpen}" aria-controls="board-notes-panel">${frameIcon("file")}Epic description</button>
          <div id="board-notes-panel" ${store.notesPanelOpen ? "" : "hidden"}>${escapeHtml(epic.description)}</div>` : ""}
      </div>
    </details>
    <button class="task-tool" type="button" data-pane="plan" title="Epic details" aria-label="Epic details">${frameIcon("file")}<span>Epic details</span></button>
  </div>`;
}

function renderGroup(group, { selectedEpic, selectedTask, store }) {
  const { key, label, items, status, collapsed } = group;
  const list = store.view === "list";
  const dropStatus = !list && group.dropStatus;
  const feedback = dropStatus && store.dragFeedback?.targetStatus === dropStatus
    ? (store.dragFeedback.kind === "valid" ? " board-drop-valid" : " board-drop-invalid") : "";
  const heading = `<button type="button" class="task-heading" data-board-toggle-group="${escapeHtml(key)}" aria-expanded="${!collapsed}"
      title="${collapsed ? "Expand" : "Collapse"} ${escapeHtml(label)}">
    <span class="task-badge">${taskSymbol(status)}${escapeHtml(label)}</span>
    <span class="task-count">${items.length}</span>${frameIcon(collapsed || !list ? "hide" : "chevron")}
  </button>`;
  const cards = collapsed ? "" : items.map(item => renderTaskCard({
    ...item, list, selected: selectedTask?.id === item.task.id,
    tagged: item.status !== status, descriptions: store.boardOptions.descriptions,
    reviewed: Boolean(selectedEpic.pilot), canDrag: store.boardOptions.group !== "assignee", isMutating: store.isMutating,
  })).join("");
  return `<section class="task-group${collapsed ? " is-collapsed" : ""}" data-status="${escapeHtml(status ?? "person")}" aria-label="${escapeHtml(label)}">
    ${heading}
    ${collapsed ? "" : `<div class="task-items${feedback}" ${dropStatus ? `data-drop-status="${dropStatus}"` : ""} ${!list ? `data-board-scroll="${escapeHtml(key)}"` : ""}>
      ${list ? '<div class="task-labels"><span>Task name</span><span>Assignee</span><span>Details</span><span>Updated</span></div>' : ""}
      ${cards || '<span class="task-empty-group">No tasks</span>'}
    </div>`}
  </section>`;
}

function emptyMessage({ selectedEpic, hiddenFinished, store }) {
  if (!selectedEpic.taskIds.length) return "No tasks in this epic.";
  if (hiddenFinished) {
    const label = selectedEpic.pilot ? "Accepted" : "Done";
    const all = hiddenFinished > 1 && hiddenFinished === selectedEpic.taskIds.length;
    return `${all ? "All " : ""}${hiddenFinished} ${selectedEpic.pilot ? "accepted" : "completed"} ${hiddenFinished === 1 ? "task is" : "tasks are"} hidden.
      <button type="button" data-toggle-accepted>Show ${label} tasks</button>`;
  }
  const reason = store.searchQuery ? "No tasks match your search." : "No tasks match this filter.";
  return `${reason}<button type="button" data-reset-task-filter>Show all tasks</button>`;
}

function render(props) {
  const { selectedEpic, taskGroups, store } = props;
  const list = store.view === "list";
  const count = taskGroups.reduce((total, group) => total + group.items.length, 0);
  const attention = list ? 0 : taskGroups.reduce((total, group) =>
    total + group.items.filter(item => item.needsAttention).length, 0);
  const jump = attention ? `<button type="button" data-jump-attention>
    ${frameIcon("alert")}Needs attention (${attention})${frameIcon("next")}</button>` : "";
  const groups = taskGroups.map(group => renderGroup(group, props)).join("");
  // Ordinary boards can have empty columns that still accept drops.
  const content = !count && (!groups || !selectedEpic.taskIds.length || props.hiddenFinished)
    ? `<div class="task-empty">${emptyMessage(props)}</div>`
    : list ? `<div class="task-list" data-board-scroll="list"><div>
      <div class="task-list-title">${frameIcon("list")} ${count} task${count === 1 ? "" : "s"}</div>${groups}</div></div>`
    : `<div class="task-board" data-board-scroll="kanban">${groups}</div>`;
  return `<section class="board-workspace" aria-label="Workspace">${toolbar(selectedEpic, store)}${jump}${content}</section>`;
}

export function createWorkspace() {
  let container = null;
  let lastHtml = null;
  let lastEpicId = null;
  let pendingFocus = null;

  return {
    mount(el) {
      container = el;
      return this;
    },
    jumpToAttention(model, actions) {
      actions.flushSearch();
      const needs = item => item.needsAttention;
      const affected = model.getBoardState().taskGroups.filter(group => group.items.some(needs));
      const first = affected[0]?.items.find(needs);
      if (!first) return;
      if (affected.some(group => group.collapsed)) {
        const keys = new Set(affected.map(group => group.key));
        actions.setBoardOption("collapsed", model.store.boardOptions.collapsed.filter(key => !keys.has(key)));
      }
      const card = container.querySelector(`[data-task-id="${CSS.escape(first.task.id)}"]`);
      if (!card) return;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
    },
    update(props) {
      if (!container) return;
      const html = render(props);
      if (html !== lastHtml) {
        const active = globalThis.document?.activeElement;
        if (active && container.contains(active)) pendingFocus = rememberControl(active);
        else if (active && active !== document.body) pendingFocus = null;
        const write = () => { container.innerHTML = html; };
        if (props.selectedEpic.id === lastEpicId) preserveDetailsState(container, write);
        else write();
        const control = pendingFocus?.();
        if (control && !control.disabled) control.focus({ preventScroll: true });
        if (!control?.disabled) pendingFocus = null;
        lastHtml = html;
        lastEpicId = props.selectedEpic.id;
      }
    },
    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastHtml = null;
      lastEpicId = null;
      pendingFocus = null;
    },
  };
}
