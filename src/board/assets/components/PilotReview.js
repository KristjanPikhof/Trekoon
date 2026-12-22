import { buttonClasses, escapeHtml, fieldClasses, renderEpicSwitcher, renderReadingBrief } from "./helpers.js";

const STATE_LABELS = {
  ready: "Available", assigned: "Assigned", active: "In progress",
  review: "Awaiting review", accepted: "Accepted", returned: "Changes requested",
  draft: "Draft", paused: "Paused", blocked: "Blocked",
};

function textList(values) {
  return `<ul class="board-pilot-list">${values.map(value => `<li>${escapeHtml(value)}</li>`).join("")}</ul>`;
}

function taskButton(task, location) {
  const dependencies = (task.dependencies || []).map(dep =>
    [`Depends on ${dep.title}`, dep.result, dep.accessIssue].filter(Boolean).join(" · "));
  const notes = [...dependencies, ...(task.holds ?? task.blockers)];
  const status = location === "review" ? "Review submission" : STATE_LABELS[task.state] || task.state;
  return `<button type="button" class="board-pilot-task-row" data-task-id="${escapeHtml(task.id)}" data-pilot-opener="${location}">
    <span><strong>${escapeHtml(task.title)}</strong>${notes.map(note => `<small>${escapeHtml(note)}</small>`).join("")}</span>
    <small>${escapeHtml(status)}</small></button>`;
}

export function renderPilotWorkspace(epic, epics, search) {
  const { pilot } = epic;
  const accepted = pilot.tasks.filter(task => task.state === "accepted").length;
  const pending = pilot.tasks.filter(task => task.state === "review");
  const query = (search || "").trim().toLowerCase();
  const tasks = pilot.tasks.filter(task =>
    [task.id, task.title, task.state, STATE_LABELS[task.state] || "", ...task.blockers,
      ...(task.dependencies || []).map(dep => dep.title), ...task.criteria.map(criterion => criterion.outcome)]
      .some(text => text.toLowerCase().includes(query)));

  return `<section class="board-pilot board-pilot-workspace" aria-label="Workspace">
    <header class="board-pilot-heading"><h1 tabindex="-1">${escapeHtml(epic.title)}</h1>${renderEpicSwitcher(epic.id, epics)}</header>
    <div>${renderReadingBrief(pilot.goal, "Full epic brief")}</div>
    <section><h2>Needs a decision</h2>
      ${pending.length ? pending.map(task => taskButton(task, "review")).join("") : "<p>No submissions awaiting review.</p>"}
    </section>
    <section><h2>Tasks</h2><div data-search-host></div>
      ${tasks.length ? tasks.map(task => taskButton(task, "tasks")).join("") : `<p>${query ? "No matching tasks." : "No tasks in this plan."}</p>`}
    </section>
    <details data-pilot-section="plan"><summary>Plan details</summary>
      <h3>Acceptance</h3><p>${accepted} of ${pilot.tasks.length} tasks accepted.</p>
      ${textList(pilot.criteria.map(criterion => criterion.outcome))}
      ${pilot.presentBehavior ? `<h3>Current behavior</h3><p>${escapeHtml(pilot.presentBehavior)}</p>` : ""}
      ${pilot.constraints?.length ? `<h3>Constraints</h3>${textList(pilot.constraints)}` : ""}
      ${pilot.decisions.length ? `<h3>Agreed decisions</h3>${textList(pilot.decisions)}` : ""}
    </details>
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

function reference(value, label) {
  if (!value) return "";
  const isPath = value.length > 42 && !URL.canParse(value) && value.includes("/") && !/\s/.test(value);
  const display = isPath ? `<span class="reader-path"><strong>${escapeHtml(value.split("/").pop())}</strong><small>${escapeHtml(value)}</small></span>` : proofReference(value);
  return `<span class="reader-proof">${display} <button type="button" class="reader-link" data-copy-proof="${escapeHtml(value)}" aria-label="Copy ${escapeHtml(label)}">Copy</button><small role="status"></small></span>`;
}

function needsIndependentReview(task) {
  return task.state === "review" && task.review?.required && !task.review.decision;
}

function submissionSection(task, submission, historical) {
  const verdict = historical ? null : task.submissionVerdict;
  let review = "";
  if (verdict) review = `${verdict.decision === "accept" ? "Accepted" : "Returned"} by ${verdict.actor} · ${verdict.reason}`;
  else if (!historical && task.state === "review") {
    review = needsIndependentReview(task) ? "Awaiting independent review" : "Awaiting lead review";
  }
  return `<section><h3>${historical ? "Previous submission" : "Latest submission"}</h3>
    <p class="reader-byline">${[task.submissionNumber && "Submission " + task.submissionNumber, submission.author,
      submission.criteriaRevision && "Criteria revision " + submission.criteriaRevision].filter(Boolean).map(escapeHtml).join(" · ")}</p>
    ${historical ? "<p>Earlier evidence. This submission does not verify the current task.</p>" : ""}
    <p>${escapeHtml(submission.summary)}</p>${review ? `<p>${escapeHtml(review)}</p>` : ""}
    <p>Artifact · ${reference(submission.artifact, "artifact")}</p>
    ${historical ? `<dl>${Object.entries(submission.evidence).map(([key,value]) => `<dt>${escapeHtml(key)}</dt><dd>${reference(value, "previous proof")}</dd>`).join("")}</dl>` : ""}
    ${submission.commits.length ? `<details data-pilot-section="commits"><summary data-pilot-focus="commits">Submitted commits (${submission.commits.length})</summary><ul>${submission.commits.map(commit => `<li>${reference(commit, "commit")}</li>`).join("")}</ul></details>` : ""}
    ${submission.gaps.length ? `<h4>Outstanding gaps</h4>${textList(submission.gaps)}` : ""}</section>`;
}

function feedbackSection(task) {
  const rows = task.feedbackHistory?.map(item => {
    const origin = item.submissionNumber ? "Submission " + item.submissionNumber : "Unlinked feedback";
    return `<li><strong>${escapeHtml(origin)}</strong> · ${escapeHtml(item.actor)}<p>${escapeHtml([item.criterion, item.reason].filter(Boolean).join(" · "))}</p></li>`;
  }) ?? task.feedback.map(text => `<li>Unlinked feedback · ${escapeHtml(text)}</li>`);
  if (!rows.length) return "<p>No previous feedback.</p>";
  return `<details data-pilot-section="feedback"><summary data-pilot-focus="feedback">Previous feedback (${rows.length})</summary>
    <ul>${rows.join("")}</ul></details>`;
}

function subtaskSection(task, subtasks, selectedId) {
  return `<section><h3 tabindex="-1" id="reader-subtasks">Subtasks (${subtasks.length})</h3>
    ${subtasks.length ? subtasks.map(sub => {
      const proof = task.subtaskVerifications?.[sub.id];
      const open = selectedId === sub.id;
      return `<div class="reader-subtask"><button type="button" class="reader-link" data-review-subtask="${escapeHtml(sub.id)}" aria-expanded="${open}">
        ${escapeHtml(sub.title)}</button> · ${escapeHtml(sub.status.replaceAll("_", " "))}
        ${open ? `<div>${sub.description ? `<p>${escapeHtml(sub.description)}</p>` : ""}
        <p>${proof ? `Verified by ${escapeHtml(proof.actor)} · ${reference(proof.text, "verification")}` : "No verification recorded."}</p></div>` : ""}</div>`;
    }).join("") : "<p>No subtasks in this task.</p>"}</section>`;
}

export function renderPilotTask(task, epicId, notice, draftRevision = task.revision, options = {}) {
  const stale = draftRevision !== task.revision;
  const submission = task.submission;
  const latest = submission || task.previousSubmission;
  const review = task.review;
  const next = needsIndependentReview(task)
    ? review.reviewer || "Lead assigns a reviewer"
    : ["active", "returned", "assigned"].includes(task.state) ? task.worker : task.state === "accepted" ? null : "Lead";
  return `<div class="board-pilot reader-review-body">
    <p class="reader-byline">${escapeHtml(STATE_LABELS[task.state] ?? task.state)} · ${task.worker ? "Owned by " + escapeHtml(task.worker) : "Unassigned"} · Revision ${escapeHtml(task.revision)}</p>
    ${next ? `<p>Next · ${escapeHtml(next)}</p>` : ""}
    ${review?.required || review?.reviewer || review?.decision ? `<p>Independent review · ${escapeHtml(review.decision === "request-changes" ? "changes requested" : review.decision === "approve" ? "approved" : (review.required ? "required" : "optional"))}
      ${review.actor ? " by " + escapeHtml(review.actor) : ""}
      ${review.reason && !review.criterion ? " · " + escapeHtml(review.reason) : ""}</p>` : ""}
    ${task.outcome ? `<section><h3>Expected result</h3><p>${escapeHtml(task.outcome)}</p></section>` : ""}
    ${latest ? submissionSection(task, latest, !submission) : ""}
    <section><h3>Acceptance criteria</h3>
      <dl class="board-pilot-criteria">${task.criteria.map(criterion => {
        const evidence = submission?.evidence[criterion.id];
        return `<div><dt>${escapeHtml(criterion.id)} · ${escapeHtml(criterion.outcome)}</dt>
          ${review?.criterion === criterion.id ? `<dd>Reviewer · ${escapeHtml(review.reason)}</dd>` : ""}
          <dd>Expected proof · ${escapeHtml(criterion.proof)}</dd>
          <dd>${evidence ? `Submitted proof · ${reference(evidence, "submitted proof")}` : "No evidence submitted"}</dd>
        </div>`;
      }).join("")}</dl>
    </section>
    ${subtaskSection(task, options.subtasks || [], options.selectedSubtaskId)}
    ${task.blockers.length ? `<section><h3>Blocking this task</h3>${textList(task.blockers)}</section>` : ""}
    ${feedbackSection(task)}
    ${notice?.pilotTaskId === task.id ? `<p role="alert">${escapeHtml(notice.message)}</p>` : ""}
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
        <button type="submit" class="${buttonClasses({ kind: "primary" })}" data-pilot-focus="send" ${stale || options.isMutating ? "disabled" : ""}>Pause task and send instruction</button>
      </form>` : ""}
  </div>`;
}
