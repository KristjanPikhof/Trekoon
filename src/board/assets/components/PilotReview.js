import { buttonClasses, escapeHtml, fieldClasses, panelClasses, sectionLabelClasses } from "./helpers.js";
import { orderEpicsNewestFirst } from "../state/store.js";

const STATE_LABELS = {
  ready: "Available", assigned: "Assigned", active: "In progress",
  review: "Awaiting review", accepted: "Accepted", returned: "Changes requested",
  draft: "Draft", paused: "Paused", blocked: "Blocked",
};

function textList(values) {
  return `<ul class="board-pilot-list">${values.map(value => `<li>${escapeHtml(value)}</li>`).join("")}</ul>`;
}

function taskButton(task) {
  return `<button type="button" class="${buttonClasses()}" data-task-id="${escapeHtml(task.id)}">${escapeHtml(task.title)}</button>`;
}

export function renderPilotWorkspace(epic, epics, search) {
  const { pilot } = epic;
  const accepted = pilot.tasks.filter(task => task.state === "accepted").length;
  const pending = pilot.tasks.filter(task => task.state === "review");
  const query = (search || "").trim().toLowerCase();
  const tasks = pilot.tasks.filter(task =>
    [task.id, task.title, task.state, ...task.blockers, ...task.criteria.map(criterion => criterion.outcome)]
      .some(text => text.toLowerCase().includes(query)));

  return `<section class="board-pilot board-pilot-workspace ${panelClasses("p-5 sm:p-6")}" aria-label="Workspace">
    <header class="board-pilot-heading">
      <h2 class="board-wh__title">${escapeHtml(epic.title)}</h2>
      <label>Epic <select id="board-epic-select" class="${fieldClasses()}">
        ${orderEpicsNewestFirst(epics).map(item => `<option value="${escapeHtml(item.id)}" ${item.id === epic.id ? "selected" : ""}>${escapeHtml(item.title)}</option>`).join("")}
      </select></label>
    </header>
    <div><h3 class="${sectionLabelClasses()}">Feature goal</h3><p>${escapeHtml(pilot.goal)}</p></div>
    ${pilot.presentBehavior ? `<section><h3>Current behavior</h3><p>${escapeHtml(pilot.presentBehavior)}</p></section>` : ""}
    ${pilot.constraints?.length ? `<section><h3>Constraints</h3>${textList(pilot.constraints)}</section>` : ""}
    <section><h3>Acceptance</h3><p>${accepted} of ${pilot.tasks.length} tasks accepted.</p>
      ${textList(pilot.criteria.map(criterion => criterion.outcome))}
    </section>
    <section><h3>Needs a decision</h3>
      ${pending.length ? pending.map(task => `<div class="board-pilot-row">${taskButton(task)}<span>Review submission</span></div>`).join("") : "<p>No submissions awaiting review.</p>"}
    </section>
    ${pilot.decisions.length ? `<details><summary>Agreed decisions</summary>${textList(pilot.decisions)}</details>` : ""}
    <section><h3>Tasks</h3>
      ${tasks.map(task => `<div class="board-pilot-row">
        ${taskButton(task)}<span>${escapeHtml(STATE_LABELS[task.state] ?? task.state)}</span>
        ${task.dependencies?.length ? textList(task.dependencies.map(dep => `${dep.title} — ${dep.result}`)) : ""}
        ${task.blockers.length ? textList(task.blockers) : ""}
      </div>`).join("") || "<p>No matching tasks.</p>"}
    </section>
  </section>`;
}
