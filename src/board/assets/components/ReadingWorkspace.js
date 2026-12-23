import { createOverview } from "./Overview.js";
import { escapeHtml, renderReadingBrief } from "./helpers.js";
import { createReviewedDetail } from "./ReviewedDetail.js";
import { preserveDetailsState } from "./Component.js";

const STATES = [
  ["in_progress", "In progress", "◐"], ["review", "In review", "◐"], ["returned", "Returned", "↩"],
  ["reopened", "Reopened", "↩"], ["paused", "Paused", "Ⅱ"],
  ["blocked", "Waiting", "◷"], ["assigned", "Assigned", "○"], ["ready", "Ready", "○"],
  ["done", "Completed", "✓"], ["accepted", "Accepted", "✓"],
];

function waitingOn(progress, nodes) {
  const edges = progress.unfinishedPrerequisiteIds.map(id => nodes.get(id)?.title ?? id);
  return edges.length ? `Waiting on ${edges.join(", ")}` : progress.holds.join(" · ");
}

function ownerLabel(owner) {
  return owner ? `Owned by ${escapeHtml(owner)}` : "Unassigned";
}

export function renderTaskReadingSummary(epic, task, nodes) {
  if (!task) return "";
  const progress = epic.progress?.tasks[task.id];
  const label = STATES.find(([state]) => state === progress?.state)?.[1] || task.status;
  const reason = progress && waitingOn(progress, nodes);
  const pilot = epic.pilot?.tasks.find(item => item.id === task.id);
  return `<button class="reader-phone reader-link" data-pane="plan">‹ Back to plan</button>
    <button class="reader-desktop reader-link" data-scope-task="">‹ Epic conversation</button>
    <section class="reader-detail"><h2 tabindex="-1" id="reader-task-heading">${escapeHtml(task.title)}</h2>
    <small>${escapeHtml(label)} · ${ownerLabel(progress?.owner)}</small>
    ${renderReadingBrief(pilot?.outcome || task.description, "Full task brief")}
    ${reason ? `<p class="reader-reason">${escapeHtml(reason)}</p>` : ""}
    <button class="reader-link" data-task-id="${escapeHtml(task.id)}">Task details${!pilot && task.subtasks.length ? ` · ${task.subtasks.length} subtask${task.subtasks.length === 1 ? "" : "s"}` : ""}</button>
    ${pilot ? `<button class="reader-link" data-review-subtasks="${escapeHtml(task.id)}">${task.subtasks.length} subtask${task.subtasks.length === 1 ? "" : "s"}</button>` : ""}</section>`;
}

function replaceMarkup(el, html) {
  if (el._renderedMarkup === html) return;
  const focusedTask = el.contains(document.activeElement) ? document.activeElement.dataset.scopeTask : undefined;
  preserveDetailsState(el, () => { el.innerHTML = html; });
  if (focusedTask !== undefined) el.querySelector(`[data-scope-task="${CSS.escape(focusedTask)}"]`)?.focus({preventScroll: true});
  el._renderedMarkup = html;
}

export function createReadingWorkspace(container, api) {
  container.innerHTML = `<div class="reader-layout">
    <section class="reader-reading" aria-label="Reading pane"><div class="reader-inner"><div data-reader-conversation>
      <div class="reader-sectionhead"><h2 id="reader-conversation" tabindex="-1">Activity</h2></div>
      <div class="reader-scope"></div><div data-conversation-thread></div></div><article data-reviewed-detail hidden aria-labelledby="reader-review-title"></article></div></section>
    <section data-reader-overview class="reader-plan" aria-label="Epic details"><div class="reader-plan-inner">
</div></section></div>`;
  const get = selector => container.querySelector(selector);
  const layout = get(".reader-layout");
  const overview = createOverview(get(".reader-plan-inner"), api);
  const scope = get(".reader-scope");

  const detail = createReviewedDetail(get("[data-reviewed-detail]"));
  const planPositions = new Map();
  return {
    threadHost: get("[data-conversation-thread]"),
    detail,
    update(epic, task, snapshot, pane, review, options) {
      const nodes = new Map([...snapshot.tasks, ...snapshot.subtasks].map(node => [node.id, node]));
      overview(pane === "plan" ? epic : null, snapshot);
      replaceMarkup(scope, renderTaskReadingSummary(epic, task, nodes));

      get("[data-reader-conversation]").hidden = Boolean(review);
      get(".reader-reading").hidden = pane === "plan";
      get("[data-reader-overview]").hidden = pane !== "plan";
      detail.update(review, epic.id, pane === "tools" ? "board tools" : pane === "plan" ? "plan" :
        task ? "task conversation" : "epic conversation", options);
      layout.dataset.pane = review && pane !== "plan" ? "review" : pane;
      layout.dataset.task = String(Boolean(task));
    },
    rememberPlanPosition(epicId) {
      planPositions.set(epicId, window.scrollY);
    },
    focus(pane, taskId, epicId) {
      if (pane === "plan" && planPositions.has(epicId)) {
        window.scrollTo({ top: planPositions.get(epicId), behavior: "instant" });
      }
      const target = pane === "plan"
        ? get(".reader-plan h2")
        : get("#reader-task-heading") || get("#reader-conversation");
      target?.focus({preventScroll: true});
      target?.scrollIntoView({block: "nearest", behavior: "instant"});
    },
  };
}
