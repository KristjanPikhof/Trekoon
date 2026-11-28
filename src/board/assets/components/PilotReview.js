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

function taskButton(task, location) {
  return `<button type="button" class="${buttonClasses()}" data-task-id="${escapeHtml(task.id)}" data-pilot-opener="${location}">${escapeHtml(task.title)}</button>`;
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
    <section><h3>Acceptance</h3><p>${accepted} of ${pilot.tasks.length} tasks accepted.</p>
      ${textList(pilot.criteria.map(criterion => criterion.outcome))}
    </section>
    <section><h3>Needs a decision</h3>
      ${pending.length ? pending.map(task => `<div class="board-pilot-row">${taskButton(task, "review")}<span>Review submission</span></div>`).join("") : "<p>No submissions awaiting review.</p>"}
    </section>
    ${pilot.presentBehavior ? `<section><h3>Current behavior</h3><p>${escapeHtml(pilot.presentBehavior)}</p></section>` : ""}
    ${pilot.constraints?.length ? `<section><h3>Constraints</h3>${textList(pilot.constraints)}</section>` : ""}
    ${pilot.decisions.length ? `<details><summary>Agreed decisions</summary>${textList(pilot.decisions)}</details>` : ""}
    <section><h3>Tasks</h3>
      ${tasks.map(task => `<div class="board-pilot-row">
        ${taskButton(task, "tasks")}<span>${escapeHtml(STATE_LABELS[task.state] ?? task.state)}</span>
        ${task.dependencies?.length ? textList(task.dependencies.map(dep => `${dep.title} — ${dep.result}`)) : ""}
        ${task.blockers.length ? textList(task.blockers) : ""}
      </div>`).join("") || "<p>No matching tasks.</p>"}
    </section>
  </section>`;
}

function proofReference(value) {
  const text = escapeHtml(value);
  if (!URL.canParse(value)) return text;
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
    ? `<a href="${text}" target="_blank" rel="noopener noreferrer">${text}</a>`
    : text;
}

export function renderPilotTask(task, epicId, notice, draftRevision = task.revision) {
  const stale = draftRevision !== task.revision;
  const submission = task.submission;
  return `<div class="board-pilot">
    <p>${escapeHtml(STATE_LABELS[task.state] ?? task.state)} · Revision ${escapeHtml(task.revision)}</p>
    ${task.outcome ? `<section><h3>Expected result</h3><p>${escapeHtml(task.outcome)}</p></section>` : ""}
    ${submission ? `<section><h3>Latest submission</h3><p>${escapeHtml(submission.summary)}</p>
      <p>Artifact · ${proofReference(submission.artifact)}</p>
      ${submission.commits.length ? `<details data-pilot-section="commits"><summary data-pilot-focus="commits">Submitted commits (${submission.commits.length})</summary>${textList(submission.commits)}</details>` : ""}
    </section>` : ""}
    <section><h3>Acceptance criteria</h3>
      <dl class="board-pilot-criteria">${task.criteria.map(criterion => {
        const evidence = submission?.evidence[criterion.id];
        return `<div><dt>${escapeHtml(criterion.outcome)}</dt>
          <dd>Expected proof · ${escapeHtml(criterion.proof)}</dd>
          <dd>${evidence ? `Submitted proof · ${proofReference(evidence)}` : "No evidence submitted"}</dd>
        </div>`;
      }).join("")}</dl>
    </section>
    ${submission?.gaps.length ? `<section><h3>Outstanding gaps</h3>${textList(submission.gaps)}</section>` : ""}
    ${task.blockers.length ? `<section><h3>Blocking this task</h3>${textList(task.blockers)}</section>` : ""}
    <details data-pilot-section="feedback"><summary data-pilot-focus="feedback">Previous feedback (${task.feedback.length})</summary>
      ${task.feedback.length ? textList(task.feedback) : "<p>No feedback yet.</p>"}
    </details>
    ${task.state === "paused" ? '<p role="status">This task is paused. The lead can read the instruction.</p>' : ""}
    ${["active", "assigned", "review", "returned"].includes(task.state) ? `
      <form class="board-pilot" data-form-id="pilot-steer:${escapeHtml(task.id)}"
        data-pilot-steer="${escapeHtml(task.id)}" data-epic-id="${escapeHtml(epicId)}" data-revision="${escapeHtml(task.revision)}" data-draft-revision="${escapeHtml(draftRevision)}">
        <label>Instruction for the lead
          <textarea name="instruction" class="${fieldClasses()}" rows="3" required></textarea>
        </label>
        ${stale ? `<div data-pilot-revision-alert role="status">
          <p>Your draft refers to revision ${escapeHtml(draftRevision)}. Review revision ${escapeHtml(task.revision)} before sending.</p>
          <button type="button" class="${buttonClasses()}" data-use-pilot-revision data-pilot-focus="acknowledge">Use revision ${escapeHtml(task.revision)}</button>
        </div>` : ""}
        <button type="submit" class="${buttonClasses({ kind: "primary" })}" data-pilot-focus="send" ${stale ? "disabled" : ""}>Pause task and send instruction</button>
        ${notice?.pilotTaskId === task.id ? `<p role="alert">${escapeHtml(notice.message)}</p>` : ""}
      </form>` : ""}
  </div>`;
}
