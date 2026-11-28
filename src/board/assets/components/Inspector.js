import { renderPilotTask } from "./PilotReview.js";
import { preserveFormState, preserveDetailsState } from "./Component.js";
import {
  buttonClasses,
  escapeHtml,
  fieldClasses,
  formatDate,
  lookupNode,
  neutralChipClasses,
  readNodeLabel,
  readStatusLabel,
  renderDescriptionPreview,
  renderReadingBrief,
  renderStatusBadge,
  renderStatusSelect,
  secondaryPanelClasses,
  sectionLabelClasses,
} from "./helpers.js";

// ---------------------------------------------------------------------------
// Sub-render helpers
// ---------------------------------------------------------------------------

function renderDependencyOptions(task, snapshot) {
  const existing = new Set(task.blockedBy);
  return [
    ...snapshot.tasks.map((c) => ({ id: c.id, kind: "task", title: c.title })),
    ...snapshot.subtasks.map((c) => ({ id: c.id, kind: "subtask", title: c.title })),
  ]
    .filter((c) => c.id !== task.id && !existing.has(c.id))
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(readNodeLabel(c.kind, c.title))}</option>`)
    .join("");
}

function renderDependencyItems(task, snapshot, isMutating, dependencyIds) {
  if (dependencyIds.length === 0) {
    return "";
  }

  return dependencyIds.map((depId) => {
    const dep = lookupNode(snapshot, depId);
    return `
      <article class="board-related-item grid gap-3 rounded-3xl border border-[var(--board-border)] bg-white/[0.03] px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
        <div class="min-w-0">
          <strong class="block text-sm font-semibold text-[var(--board-text)]">${escapeHtml(readNodeLabel(dep?.kind ?? "task", dep?.title ?? depId))}</strong>
          ${renderDescriptionPreview(dep?.description ?? "", "board-related-item__description mt-2 text-sm leading-6 text-[var(--board-text-muted)]")}
        </div>
        <div class="board-related-actions">
          <span class="board-related-status">${renderStatusBadge(dep?.status ?? "todo", readStatusLabel(dep?.status ?? "Unknown"))}</span>
          <button type="button" class="${buttonClasses()} board-detail-action board-detail-action--danger" data-remove-dependency-source="${escapeHtml(task.id)}" data-remove-dependency-target="${escapeHtml(depId)}" ${isMutating ? "disabled" : ""} aria-label="Remove dependency ${escapeHtml(dep?.title ?? depId)}">Remove</button>
        </div>
      </article>
    `;
  }).join("");
}

function renderDependencySection(task, snapshot, isMutating) {
  const visible = task.blockedBy.slice(0, 3);
  const hidden = task.blockedBy.slice(3);
  return `
    <details class="board-disclosure ${secondaryPanelClasses("board-detail-card p-4")}" ${task.blockedBy.length > 0 ? "open" : ""}>
      <summary class="board-detail-summary-row cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">
        <span>Prerequisites</span>
        <span class="${neutralChipClasses()}">${task.blockedBy.length}</span>
      </summary>
      <div class="board-inline-list mt-4 space-y-3">
        ${renderDependencyItems(task, snapshot, isMutating, visible)}
      </div>
      ${hidden.length > 0 ? `
        <details class="board-disclosure board-detail-nested mt-4 ${secondaryPanelClasses("p-3")}">
          <summary class="cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">Show ${hidden.length} more ${hidden.length === 1 ? "dependency" : "dependencies"}</summary>
          <div class="board-inline-list mt-3 space-y-3">
            ${renderDependencyItems(task, snapshot, isMutating, hidden)}
          </div>
        </details>
      ` : ""}
      <details class="board-detail-add"><summary>Add prerequisite</summary>
        <form class="mt-4 grid gap-4" data-form-id="task-dependency:${escapeHtml(task.id)}" data-dependency-form="${escapeHtml(task.id)}">
          <label class="grid gap-2">
            <span class="${sectionLabelClasses()}">Add prerequisite</span>
            <select class="${fieldClasses()}" name="dependsOnId" data-control-id="dependency-target" required ${isMutating ? "disabled" : ""}>
              <option value="">Select a task or subtask\u2026</option>
              ${renderDependencyOptions(task, snapshot)}
            </select>
          </label>
          <div class="flex justify-end">
            <button type="submit" class="${buttonClasses({ kind: "primary" })} board-detail-action board-detail-action--primary" ${isMutating ? "disabled" : ""}>Add prerequisite</button>
          </div>
        </form>
      </details>
    </details>
  `;
}

function renderSubtaskItems(subtasks) {
  if (subtasks.length === 0) {
    return "";
  }

  return `
    <div class="space-y-3">
      ${subtasks.map((subtask) => `
        <article class="board-related-item grid gap-3 rounded-3xl border border-[var(--board-border)] bg-white/[0.03] px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
          <div class="min-w-0">
            <strong class="block text-sm font-semibold text-[var(--board-text)]">${escapeHtml(subtask.title)}</strong>
            ${renderDescriptionPreview(subtask.description, "board-related-item__description mt-2 text-sm leading-6 text-[var(--board-text-muted)]")}
          </div>
          <div class="board-related-actions">
            <span class="board-related-status">${renderStatusBadge(subtask.status)}</span>
            <button type="button" class="${buttonClasses()} board-detail-action" data-open-subtask="${escapeHtml(subtask.id)}" aria-label="Open subtask ${escapeHtml(subtask.title)}">Open</button>
            <button type="button" class="${buttonClasses()} board-detail-action board-detail-action--danger" data-delete-subtask="${escapeHtml(subtask.id)}" aria-label="Remove subtask ${escapeHtml(subtask.title)}">Remove</button>
          </div>
        </article>
      `).join("")}
    </div>
  `;
}

function renderCreateSubtaskForm(task, isMutating) {
  return `
    <form class="grid gap-4 rounded-3xl border border-[var(--board-border)] bg-white/[0.03] p-4" data-form-id="task-create-subtask:${escapeHtml(task.id)}" data-create-subtask-form="${escapeHtml(task.id)}">
      <label class="grid gap-2">
        <span class="${sectionLabelClasses()}">Title</span>
        <input class="${fieldClasses()}" name="title" data-control-id="subtask-title" placeholder="Write tests\u2026" required ${isMutating ? "disabled" : ""} />
      </label>
      <label class="grid gap-2">
        <span class="${sectionLabelClasses()}">Description</span>
        <textarea class="${fieldClasses()} min-h-[96px]" name="description" data-control-id="subtask-description" rows="3" placeholder="Optional context for this subtask\u2026" ${isMutating ? "disabled" : ""}></textarea>
      </label>
      <label class="grid gap-2">
        <span class="${sectionLabelClasses()}">Status</span>
        ${renderStatusSelect("status", "todo", isMutating)}
      </label>
      <div class="flex justify-end">
        <button type="submit" class="${buttonClasses({ kind: "primary" })} board-detail-action board-detail-action--primary" ${isMutating ? "disabled" : ""}>Add subtask</button>
      </div>
    </form>
  `;
}

function renderSubtaskSection(task, isMutating) {
  const visible = task.subtasks.slice(0, 4);
  const hidden = task.subtasks.slice(4);
  const shouldOpen = task.subtasks.length > 0;
  return `
    <details class="board-disclosure ${secondaryPanelClasses("board-detail-card p-4")}" ${shouldOpen ? "open" : ""}>
      <summary class="board-detail-summary-row cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">
        <span>Subtasks</span>
        <span class="${neutralChipClasses()}">${task.subtasks.length}</span>
      </summary>
      <div class="mt-4 space-y-4">
        ${renderSubtaskItems(visible)}
        ${hidden.length > 0 ? `
          <details class="board-disclosure board-detail-nested ${secondaryPanelClasses("p-3")}">
            <summary class="cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">Show ${hidden.length} more subtask${hidden.length === 1 ? "" : "s"}</summary>
            <div class="mt-3">
              ${renderSubtaskItems(hidden)}
            </div>
          </details>
        ` : ""}
        <details class="board-detail-add"><summary>Add subtask</summary>
          ${renderCreateSubtaskForm(task, isMutating)}
        </details>
      </div>
    </details>
  `;
}

function renderTaskStatusCorrection(task, isMutating) {
  return `
    <form class="board-status-correction grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end" data-form-id="task-status:${escapeHtml(task.id)}" data-task-form="${escapeHtml(task.id)}">
      <input type="hidden" name="title" value="${escapeHtml(task.title)}" />
      <input type="hidden" name="description" value="${escapeHtml(task.description)}" />
      <label class="grid gap-2">
        <span class="${sectionLabelClasses()}">Status correction</span>
        ${renderStatusSelect("status", task.status, isMutating)}
      </label>
      <button type="submit" class="${buttonClasses({ kind: "primary" })} board-detail-action board-detail-action--primary board-status-correction__submit" ${isMutating ? "disabled" : ""}>Update status</button>
    </form>
  `;
}

function renderIdReference(task) {
  return `
    <details class="board-disclosure board-detail-nested mt-4 border-t border-[var(--board-border)] pt-4">
      <summary class="cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">IDs</summary>
      <dl class="mt-3 grid gap-3 text-sm">
        <div class="grid gap-1">
          <dt class="${sectionLabelClasses()}">Task UUID</dt>
          <dd class="break-all font-mono text-[var(--board-text-muted)]">${escapeHtml(task.id)}</dd>
        </div>
        <div class="grid gap-1">
          <dt class="${sectionLabelClasses()}">Epic UUID</dt>
          <dd class="break-all font-mono text-[var(--board-text-muted)]">${escapeHtml(task.epicId)}</dd>
        </div>
      </dl>
    </details>
  `;
}

// ---------------------------------------------------------------------------
// Task surface (shared between Inspector drawer and TaskModal)
// ---------------------------------------------------------------------------

export function renderTaskSurface(props) {
  const { task, epics, snapshot, isMutating = false, options = {} } = props;
  const epic = epics.find((c) => c.id === task.epicId) ?? null;
  const progress = epic?.progress?.tasks[task.id];
  const waiting = progress?.unfinishedPrerequisiteIds ?? task.blockedBy.filter(id => lookupNode(snapshot, id)?.status !== "done");
  const holds = progress?.holds ?? [];
  const owner = progress ? progress.owner : task.owner;
  const state = progress?.state ?? task.status;
  const stateLabel = { blocked: "Waiting", ready: "Ready", done: "Completed" }[state] ?? readStatusLabel(state);
  const pilotTask = epic?.pilot?.tasks.find(item => item.id === task.id);
  const {
    titleId = "",
    closeLabel = "Close",
    containerClassName = "board-detail-surface",
    scrollSurface = "inspector",
  } = options;

  return `
    <div class="${containerClassName} grid h-full min-h-0 grid-rows-[auto_1fr] overflow-hidden">
      <header class="board-detail-surface__header board-drawer__header border-b border-[var(--board-border)] pb-5">
        <div class="board-detail-surface__hero flex flex-col gap-4">
          <div class="board-detail-surface__title-row flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              ${epic?.title ? `<p class="task-detail-epic">${escapeHtml(epic.title)}</p>` : ""}
              <h3 ${titleId ? `id="${escapeHtml(titleId)}"` : ""} class="mt-2 text-2xl font-semibold tracking-tight text-[var(--board-text)]">${escapeHtml(task.title)}</h3>
            </div>
            <button type="button" class="${buttonClasses()} shrink-0" data-close-task aria-label="${escapeHtml(closeLabel)}">${escapeHtml(closeLabel)}</button>
          </div>
          <div class="board-detail-surface__meta flex flex-wrap gap-2">
            ${pilotTask ? "" : renderStatusBadge(state, stateLabel)}
            <span class="task-detail-owner">${owner ? "Owner · " + escapeHtml(owner) : "Unassigned"}</span>
          </div>
        </div>
      </header>
      <div class="board-detail-surface__body board-drawer__body min-h-0 overflow-y-auto overscroll-contain pt-5 pr-1" data-scroll-surface="${escapeHtml(scrollSurface)}">
        <div class="board-detail-surface__stack space-y-4">
          ${pilotTask ? renderPilotTask(pilotTask, epic.id, props.notice, props.draftRevision) : `
          ${task.description?.trim() ? `<section class="task-detail-brief"><h4>Work brief</h4>${renderReadingBrief(task.description, "Full task brief")}</section>` : ""}
          ${waiting.length || holds.length ? `<section class="task-detail-wait"><h4>Waiting on</h4><ul>${[...waiting.map(id => lookupNode(snapshot, id)?.title ?? id), ...holds].map(reason => `<li>${escapeHtml(reason)}</li>`).join("")}</ul></section>` : ""}
          ${renderDependencySection(task, snapshot, isMutating)}
          ${renderSubtaskSection(task, isMutating)}
          <details class="board-disclosure board-detail-card p-4"><summary>Change status</summary>${renderTaskStatusCorrection(task, isMutating)}</details>
          <details class="board-disclosure board-detail-edit ${secondaryPanelClasses("board-detail-card p-4")}">
            <summary class="board-detail-summary-row cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">
              <span>Edit task</span>
            </summary>
            <form class="mt-4 grid gap-4" data-form-id="task-edit:${escapeHtml(task.id)}" data-task-form="${escapeHtml(task.id)}">
              <label class="grid gap-2">
                <span class="${sectionLabelClasses()}">Title</span>
                <input class="${fieldClasses()}" name="title" data-control-id="task-title" value="${escapeHtml(task.title)}" placeholder="Task title\u2026" required ${isMutating ? "disabled" : ""} />
              </label>
              <label class="grid gap-2">
                <span class="${sectionLabelClasses()}">Description</span>
                <textarea class="${fieldClasses()} min-h-[180px]" name="description" data-control-id="task-description" rows="7" placeholder="Task description\u2026" ${isMutating ? "disabled" : ""}>${escapeHtml(task.description)}</textarea>
              </label>
              <label class="grid gap-2">
                <span class="${sectionLabelClasses()}">Status</span>
                ${renderStatusSelect("status", task.status, isMutating)}
              </label>
              <div class="board-detail-surface__actions flex flex-wrap justify-end gap-3">
                <button type="submit" class="${buttonClasses({ kind: "primary" })}" ${isMutating ? "disabled" : ""}>Save task</button>
              </div>
            </form>
          </details>
          <div class="task-detail-footnote">Updated ${escapeHtml(formatDate(task.updatedAt))}${task.blocks.length ? ` · ${task.blocks.length} dependent ${task.blocks.length === 1 ? "item" : "items"}` : ""}${renderIdReference(task)}</div>`}
        </div>
      </div>
    </div>
  `;
}

/**
 * Inspector component — task detail drawer, preserves form state across updates.
 */
export function createInspector() {
  let container = null;
  let currentTaskId = null;
  let previousTask = null;

  function getResetFormIds(nextTask) {
    if (!previousTask || previousTask.id !== nextTask.id) {
      return [];
    }

    const resetFormIds = [];
    resetFormIds.push(`form:task-status:${nextTask.id}`);
    if (nextTask.subtasks.length > previousTask.subtasks.length) {
      resetFormIds.push(`form:task-create-subtask:${nextTask.id}`);
    }
    if (nextTask.blockedBy.length > previousTask.blockedBy.length) {
      resetFormIds.push(`form:task-dependency:${nextTask.id}`);
    }
    return resetFormIds;
  }

  return {
    mount(el) {
      container = el;
      return this;
    },

    /**
     * @param {{ task: object|null, epics: object[], snapshot: object, isMutating: boolean } | null} props
     */
    update(props) {
      if (!container) return;

      if (!props || !props.task) {
        if (currentTaskId) {
          container.innerHTML = "";
          currentTaskId = null;
          previousTask = null;
        }
        return;
      }

      const { task } = props;
      const surfaceOptions = {
        closeLabel: "Close inspector",
        containerClassName: "board-detail-surface board-detail-surface--inspector",
        scrollSurface: "inspector",
      };

      const resetFormIds = getResetFormIds(task);

      if (currentTaskId === task.id) {
        // Same task — preserve form state and details open/closed state
        preserveDetailsState(container, () => {
          preserveFormState(container, () => {
            container.innerHTML = renderTaskSurface({ ...props, options: surfaceOptions });
          }, { resetFormIds });
        });
      } else {
        // Different task — full re-render
        container.innerHTML = renderTaskSurface({ ...props, options: surfaceOptions });
        currentTaskId = task.id;
      }

      previousTask = task;
    },

    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      currentTaskId = null;
      previousTask = null;
    },
  };
}
