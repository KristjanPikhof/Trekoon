import { escapeHtml, renderReadingBrief } from "./helpers.js";
import { createReviewedDetail } from "./ReviewedDetail.js";
import { preserveDetailsState } from "./Component.js";

const STATES = [
  ["in_progress", "In progress", "◐"], ["review", "In review", "◐"], ["returned", "Changes requested", "↩"],
  ["blocked", "Waiting", "◷"], ["assigned", "Assigned", "○"], ["ready", "Ready", "○"],
  ["done", "Completed", "✓"], ["accepted", "Accepted", "✓"],
];

export function progressLabel(progress) {
  if (!progress) return "";
  if (progress.total === 0) return "No tasks in this plan";
  return `${progress.completed} of ${progress.total} ${progress.unit === "accepted" ? "accepted" : "completed"}`;
}

function hero(epic) {
  const progress = epic.progress;
  const count = Math.min(progress?.total ?? 0, 12);
  const filled = count ? Math.round(count * progress.completed / progress.total) : 0;
  const bars = Array.from({length: count}, (_, i) => `<i${i < filled ? ' class="filled"' : ""}></i>`).join("");
  return `<h1 tabindex="-1">${escapeHtml(epic.title)}</h1>${renderReadingBrief(epic.pilot?.goal || epic.description, "Full epic brief")}
    <p class="reader-progress"><span aria-hidden="true" class="reader-bars">${bars}</span>${progressLabel(progress)}</p>`;
}

function waitingOn(progress, nodes) {
  const edges = progress.unfinishedPrerequisiteIds.map(id => nodes.get(id)?.title ?? id);
  return edges.length ? `Waiting on ${edges.join(", ")}` : progress.holds.join(" · ");
}

function ownerLabel(owner) {
  return owner ? `Owned by ${escapeHtml(owner)}` : "Unassigned";
}

function row(task, progress, symbol, focused, nodes) {
  const reason = waitingOn(progress, nodes);
  return `<button class="reader-row" data-scope-task="${escapeHtml(task.id)}" aria-current="${focused}">
    <span aria-hidden="true">${symbol}</span><span>${escapeHtml(task.title)}
    <small>${ownerLabel(progress.owner)}</small>${reason ? `<small>${escapeHtml(reason)}</small>` : ""}</span></button>`;
}

export function renderPlan(epic, focus, nodes) {
  const groups = new Map();
  for (const id of epic.taskIds) {
    const task = nodes.get(id);
    const progress = epic.progress?.tasks[id];
    if (!task || !progress) continue;
    if (!groups.has(progress.state)) groups.set(progress.state, []);
    groups.get(progress.state).push(task);
  }
  return `<button class="reader-row reader-whole" data-scope-task="" aria-current="${!focus}">
    <span aria-hidden="true">≡</span>Epic conversation</button>` + STATES.map(([state, label, symbol]) => {
    const tasks = groups.get(state);
    return tasks?.length ? `<h3>${label} (${tasks.length})</h3>` + tasks.map(task =>
      row(task, epic.progress.tasks[task.id], symbol, task.id === focus?.id, nodes)).join("") : "";
  }).join("") + '<button class="reader-tools-link" data-pane="tools">Board tools</button>';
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

export function createReadingWorkspace(container) {
  container.innerHTML = `<section class="reader-hero"></section><div class="reader-layout">
    <section class="reader-reading" aria-label="Reading pane"><div class="reader-inner"><div data-reader-conversation>
      <div class="reader-sectionhead"><h2 id="reader-conversation" tabindex="-1">Conversation</h2><button class="reader-phone reader-link" data-pane="plan">Plan ›</button></div>
      <div class="reader-scope"></div><div data-conversation-thread></div></div><article data-reviewed-detail hidden aria-labelledby="reader-review-title"></article></div></section>
    <aside class="reader-plan" aria-label="Epic plan"><div class="reader-plan-inner"><button class="reader-phone reader-link" data-pane="conversation">‹ Conversation</button>
    <h2 tabindex="-1">Plan</h2><div class="reader-rows"></div></div></aside></div>`;
  const get = selector => container.querySelector(selector);
  const layout = get(".reader-layout");
  const header = get(".reader-hero");
  const scope = get(".reader-scope");
  const rows = get(".reader-rows");
  const detail = createReviewedDetail(get("[data-reviewed-detail]"));
  const planPositions = new Map();
  return {
    threadHost: get("[data-conversation-thread]"),
    detail,
    update(epic, task, snapshot, pane, review, options) {
      const nodes = new Map([...snapshot.tasks, ...snapshot.subtasks].map(node => [node.id, node]));
      replaceMarkup(header, hero(epic));
      replaceMarkup(scope, renderTaskReadingSummary(epic, task, nodes));
      replaceMarkup(rows, renderPlan(epic, review || task, nodes));
      get("[data-reader-conversation]").hidden = Boolean(review);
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
        ? rows.querySelector(`[data-scope-task="${CSS.escape(taskId || "")}"]`)
        : get("#reader-task-heading") || get("#reader-conversation");
      target?.focus({preventScroll: true});
      target?.scrollIntoView({block: "nearest", behavior: "instant"});
    },
  };
}
