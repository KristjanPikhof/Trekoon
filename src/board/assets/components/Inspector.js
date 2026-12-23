import { STATUS, taskPosition } from "../state/task-groups.js";
import { frameIcon } from "./FrameIcon.js";
import { prose, timestamp } from "./PilotReview.js";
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
        ${task.subtasks.length ? `<span class="${neutralChipClasses()}">${task.subtasks.length}</span>` : ""}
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
    <form class="board-status-correction grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]" data-form-id="task-status:${escapeHtml(task.id)}" data-task-form="${escapeHtml(task.id)}">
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
    <details class="board-disclosure board-detail-nested mt-4 border-[var(--board-border)]">
      <summary class="cursor-pointer list-none text-sm font-semibold text-[var(--board-text)]">IDs</summary>
      <dl class="mt-3 grid gap-3 text-sm">
        <div class="grid">
          <dt class="${sectionLabelClasses()}">Task UUID</dt>
          <dd class="text-[var(--board-text-muted)]">${escapeHtml(task.id)}</dd>
        </div>
        <div class="grid">
          <dt class="${sectionLabelClasses()}">Epic UUID</dt>
          <dd class="text-[var(--board-text-muted)]">${escapeHtml(task.epicId)}</dd>
        </div>
      </dl>
    </details>
  `;
}

// ---------------------------------------------------------------------------
// Task detail shown in the modal
// ---------------------------------------------------------------------------

export function taskBadge(state) {
  return `<span class="detail-badge" data-state="${escapeHtml(state)}">${escapeHtml(STATUS[state] || state)}</span>`;
}

function introduction(task, epic, state, index, review) {
  const progress = epic.progress?.tasks[task.id];
  const owner = progress ? progress.owner : task.owner;
  const row = (icon, label, html) => `<div><dt>${frameIcon(icon)}${label}</dt><dd>${html}</dd></div>`;
  const description = task.description || review?.outcome;
  return `<div class="task-index">${frameIcon("task")} Task ${index + 1} of ${epic.taskIds?.length || 1}</div>
    <h2 id="board-task-modal-title" tabindex="-1">${escapeHtml(task.title)}</h2>
    <dl class="task-meta">
      ${row("status", "Status", taskBadge(state))}
      ${row("person", "Assignee", owner ? escapeHtml(owner) : "Unassigned")}
      ${row("clock", "Updated", timestamp(progress?.updatedAt || task.updatedAt))}
      ${review?.review?.reviewer ? row("person", "Reviewer", escapeHtml(review.review.reviewer)) : ""}
    </dl>
    ${description?.trim() ? `<section class="detail-brief" aria-label="Work brief">${description.trim().split(/\n\s*\n/u)
      .map((paragraph, i) => `<p data-reading-key="brief-${i}">${prose(paragraph)}</p>`).join("")}</section>` : ""}`;
}

export function renderTaskSurface(props) {
  const { task, epics, review, snapshot, isMutating = false } = props;
  const epic = props.epic || epics.find(c => c.id === task.epicId) || {};
  const progress = epic.progress?.tasks[task.id];
  const intro = introduction(task, epic, taskPosition(epic, task, review).status, epic.taskIds?.indexOf(task.id) ?? 0, review);
  if (review) return intro;
  const waiting = progress?.unfinishedPrerequisiteIds ?? task.blockedBy.filter(id => lookupNode(snapshot, id)?.status !== "done");
  const holds = progress?.holds ?? [];

  return intro + `
    <div class="board-detail-surface--modal board-detail-surface__stack">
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
          <div class="task-detail-footnote">Updated ${escapeHtml(formatDate(task.updatedAt))}${task.blocks.length ? ` · ${task.blocks.length} dependent ${task.blocks.length === 1 ? "item" : "items"}` : ""}${renderIdReference(task)}</div>
    </div>
  `;
}
