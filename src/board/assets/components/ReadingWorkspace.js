import { dependencyCauses, STATUS, taskPosition } from "../state/task-groups.js";
import { createOverview } from "./Overview.js";
import { escapeHtml, renderReadingBrief } from "./helpers.js";
import { preserveDetailsState } from "./Component.js";

function waitingOn(progress, nodes) {
  const { prerequisites, rechecks } = dependencyCauses(progress, id => nodes.get(id)?.title ?? "Unavailable prerequisite");
  const waiting = prerequisites.map(title => `Waiting on ${title}`);
  return [...progress.holds, ...rechecks, ...waiting].join(" · ");
}

function ownerLabel(owner) {
  return owner ? `Owned by ${escapeHtml(owner)}` : "Unassigned";
}

export function renderTaskReadingSummary(epic, task, nodes) {
  if (!task) return "";
  const progress = epic.progress?.tasks[task.id];
  const reason = progress && waitingOn(progress, nodes);
  const pilot = epic.pilot?.tasks.find(item => item.id === task.id);
  const { status, owner } = taskPosition(epic, task, pilot);
  return `<button class="reader-link" data-epic-activity>‹ Epic activity</button>
    <section class="reader-detail"><h2 tabindex="-1" id="reader-task-heading">${escapeHtml(task.title)}</h2>
    <small>${escapeHtml(STATUS[status])} · ${ownerLabel(owner)}</small>
    ${renderReadingBrief(pilot?.outcome || task.description, "Full task brief")}
    ${reason ? `<p class="reader-reason">${escapeHtml(reason)}</p>` : ""}
    <button class="board-inline-action" data-task-id="${escapeHtml(task.id)}">Task details${!pilot && task.subtasks.length ? ` · ${task.subtasks.length} subtask${task.subtasks.length === 1 ? "" : "s"}` : ""}</button>
    ${pilot && task.subtasks.length ? `<button class="board-inline-action" data-review-subtasks="${escapeHtml(task.id)}">${task.subtasks.length} subtask${task.subtasks.length === 1 ? "" : "s"}</button>` : ""}</section>`;
}

function replaceMarkup(el, html) {
  if (el._renderedMarkup === html) return;
  const returnFocused = el.querySelector("[data-epic-activity]") === document.activeElement;
  preserveDetailsState(el, () => { el.innerHTML = html; });
  if (returnFocused) el.querySelector("[data-epic-activity]")?.focus({ preventScroll: true });
  el._renderedMarkup = html;
}

export function createReadingWorkspace(container, api) {
  container.innerHTML = `<div class="reader-layout">
    <section class="reader-reading" aria-label="Reading pane"><div class="reader-inner"><div data-reader-conversation>
      <div class="reader-sectionhead"><h2 id="reader-conversation" tabindex="-1">Activity</h2></div>
      <div class="reader-scope"></div><div data-conversation-thread></div></div></div></section>
    <section data-reader-overview class="reader-plan" aria-label="Epic details"><div class="reader-plan-inner">
</div></section></div>`;
  const get = selector => container.querySelector(selector);
  const layout = get(".reader-layout");
  const overview = createOverview(get(".reader-plan-inner"), api);
  const scope = get(".reader-scope");

  return {
    threadHost: get("[data-conversation-thread]"),
    update(epic, task, snapshot, pane) {
      const nodes = task && new Map([...snapshot.tasks, ...snapshot.subtasks].map(node => [node.id, node]));
      overview(pane === "plan" ? epic : null, snapshot);
      replaceMarkup(scope, renderTaskReadingSummary(epic, task, nodes));

      get(".reader-reading").hidden = pane === "plan";
      get("[data-reader-overview]").hidden = pane !== "plan";
      layout.dataset.pane = pane;
      layout.dataset.task = String(Boolean(task));
    },
    focus(pane) {
      const target = pane === "plan"
        ? get(".reader-plan h2")
        : get("#reader-task-heading") || get("#reader-conversation");
      target?.focus({preventScroll: true});
      target?.scrollIntoView({block: "nearest", behavior: "instant"});
    },
  };
}
