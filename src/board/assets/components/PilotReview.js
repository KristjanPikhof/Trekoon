import { buttonClasses, escapeHtml, fieldClasses } from "./helpers.js";

// Match from the start of a path so slashes and hyphens cannot trigger repeated scans.
const token = /(^[ \t]*(?:\$ |(?:bunx?|npm|npx|git|trekoon|pnpm|yarn|cargo|go|python3?|node|curl|make) )[^\n]*|`[^`\n]+`|(?<![\w./-])[\w./-]+\.(?:mjs|[jt]sx?|md|sql|css|html|log|json|txt|png|jpg|webp|pdf|csv|sh|py|yml|yaml)\b|\b[a-f\d]{7,64}\b)/gmu;

export function prose(value) {
  return String(value).split(token).map((part, i) => i % 2
    ? `<code>${escapeHtml(part.replace(/^`|`$/gu, ""))}</code>`
    : escapeHtml(part)).join("");
}

const clock = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function timestamp(at) {
  return at ? `<time datetime="${new Date(at).toISOString()}">${escapeHtml(clock.format(at))}</time>` : "";
}

function copy(text, label, action = "Copy") {
  return `<button type="button" class="task-link overview-link" data-copy-proof="${escapeHtml(text)}" aria-label="Copy ${escapeHtml(label)}">${action}</button> <small role="status"></small>`;
}

export function unavailableProof(status, contact, reference) {
  const reason = status === "missing" ? "File missing or changed."
    : status === "local-only" ? "Local file · unavailable on this board."
    : "Evidence unavailable in this record.";
  return `${reason} Ask ${escapeHtml(contact)} for a shareable copy.<br><small>${escapeHtml(reference)}</small> `
    + copy(reference, `reference for ${reference}`, "Copy reference");
}

export function readableProof(value) {
  const { status, label } = value ?? {};
  if (!label || label === "[private URL]" || label === "[local file]" || label === "REDACTED") return null;
  if (status === "note") return "text";
  if (status !== "reference") return null;
  if (/^(?:git:)?(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(label)) return "text";
  const url = URL.canParse(label) && new URL(label);
  return url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
    && !url.search && !url.hash && !label.includes("REDACTED") ? "url" : null;
}

function proof(value, task, round, check) {
  if (!round) return "No evidence submitted";
  const { status, href, label: text } = value ?? {};
  const label = `${check} · Submission ${round.submissionNumber}`;
  if (status === "available" && /^\/api\/epics\/[\w-]+\/tasks\/[\w-]+\/reviews\/[\w-]+\/files\/\d+$/u.test(href)) {
    return `<a href="${escapeHtml(href)}" download>Download <code>${escapeHtml(text)}</code></a>`;
  }
  const kind = readableProof(value);
  if (!kind) {
    const revision = round.criteriaRevision ? ` · Criteria revision ${round.criteriaRevision}` : "";
    return unavailableProof(status, round.author || "the task author", `${task.title || task.id} · ${label}${revision}`);
  }
  const display = kind === "url"
    ? `<a href="${escapeHtml(text)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`
    : prose(text);
  return `${display} ${copy(text, label)}`;
}

function line(label, html, tone = "") {
  return html ? `<div class="proof-line ${tone}"><h5>${label}</h5><p>${html}</p></div>` : "";
}

function jump(taskId, n, label) {
  return `<button type="button" class="task-link" data-task-id="${escapeHtml(taskId)}" data-revision="${escapeHtml(n)}">${label} ${escapeHtml(n)}</button>`;
}

function vote(review, historical, reason = review.reason) {
  const change = review.decision === "request-changes";
  return line(`Independent review · ${change ? "Changes requested" : "Approved"}${byline(review)}`,
    reason ? prose(reason) : "Decision recorded.", change ? "issue" : historical ? "" : "pass");
}

function byline(decision) {
  return `${decision.actor ? " · " + escapeHtml(decision.actor) : ""} ${timestamp(decision.at)}`;
}

function requirement(task, item, index, round, current, unavailable = false) {
  const { id, outcome, proof: expected } = item;
  const verdict = round?.verdict;
  const review = round?.review;
  const check = verdict?.checks?.[id];
  const independent = review?.decision && review.criterion === id;
  const failed = check?.fix || (verdict?.criterion === id && verdict.decision === "return" && verdict.reason);
  const passed = check?.pass;
  const awaiting = unavailable ? "Unavailable" : !round ? "Pending" : !current || verdict ? "Not rated" : "In review";
  const issue = failed || (independent && review.decision === "request-changes");
  const historical = !current && verdict?.decision === "accept";
  const result = issue ? "Changes requested" : !passed ? awaiting : historical ? "Passed at the time" : "Passed";
  const title = id.replaceAll(/[-_]/gu, " ");
  return `<article class="task-criterion" data-reading-key="${round?.submissionNumber || 0}-${escapeHtml(id)}">
    <div class="task-row"><h4>${index + 1}. ${escapeHtml(title.charAt(0).toUpperCase() + title.slice(1))}</h4>
      <span class="detail-badge ${issue ? "issue" : passed && !historical ? "pass" : ""}">${result}</span></div>
    ${outcome ? `<p class="task-requirement">${prose(outcome)}</p>` : ""}
    ${expected ? line("How to verify", prose(expected)) : ""}
    ${line("Worker evidence", unavailable ? "Evidence unavailable" : proof(round?.evidence?.[id], task, round, `Check ${id}`), "worker")}
    ${independent ? vote(review, historical, review.reason === failed ? null : review.reason) : ""}
    ${failed ? line("Reason for return" + byline(verdict), prose(failed), "issue") : ""}
    ${passed ? line("Lead check" + byline(verdict), prose(passed), historical ? "" : "pass") : ""}
  </article>`;
}

function earlierWarning(task) {
  return `<p class="task-warning">Earlier evidence does not verify the current task. ${prose(task.reopenReason || "")}</p>`;
}

function revision(task, round, currentSubmissionNumber, links = []) {
  const { submissionNumber: n, review, verdict, reopenedBy, resolvedBy } = round;
  const current = n === currentSubmissionNumber;
  const accepted = verdict?.decision === "accept";
  const historical = accepted && !current;
  const decision = accepted ? "Accepted" : "Returned";
  const state = reopenedBy ? "Accepted → Reopened" : historical ? "Previously accepted"
    : verdict ? decision : !current ? "Superseded"
    : review.required && !review.decision ? "Awaiting independent review" : "Awaiting lead review";
  const tone = historical ? "" : accepted ? "pass" : verdict ? "issue" : "";
  const criteria = round.criteria ?? Object.keys(round.evidence ?? {}).map(id => ({ id }));
  return `<section class="task-revision" tabindex="-1" data-submission="${n}" data-reading-key="round-${n}">
    <div class="task-row"><strong>${current ? "Submission" : "Earlier submission"} <code>${n}</code></strong>
      <span class="detail-badge ${reopenedBy ? "issue" : tone}">${state}</span>
      ${resolvedBy ? jump(task.id, resolvedBy, "Fixed in submission") : ""}
      ${links.map(item => jump(task.id, item.submissionNumber,
        item.reopenedBy ? "See reopening of submission" : "See finding in submission")).join("")}</div>
    <div class="task-byline">${escapeHtml(round.author)} ${timestamp(round.createdAt)} · Criteria revision <code>${round.criteriaRevision}</code></div>
    ${reopenedBy ? line("Reopened" + byline(reopenedBy), prose(reopenedBy.reason || "Reason unavailable."), "issue") : ""}
    ${!round.criteria ? "<p>The original requirements are unavailable.</p>" : ""}
    ${criteria.map((criterion, index) => requirement(task, criterion, index, round, current)).join("")}
    <div class="task-support" data-reading-key="support-${n}">
      ${line("Submission summary", prose(round.summary))}
      ${review.decision && !review.criterion ? vote(review, historical) : ""}
      ${verdict ? line(`Lead decision · ${decision}${byline(verdict)}`,
        verdict.reason && !verdict.criterion ? prose(verdict.reason) : `Submission <code>${n}</code>`, tone) : ""}
      ${line("Artifact", proof(round.artifact, task, round, "Artifact"))}
      ${line("Commits", round.commits.map(hash => `<span class="task-commit"><code>${escapeHtml(hash)}</code> ${copy(hash, "commit " + hash)}</span>`).join(""))}
      ${line("Outstanding gaps", round.gaps.map(prose).join("<br>"), "issue")}
    </div>
  </section>`;
}

function related(task, tasks) {
  if (!task.dependencies?.length) return "";
  return `<section data-reading-key="dependencies"><h3>Depends on</h3>${task.dependencies.map(dep => {
    const source = tasks.find(item => item.id === dep.id);
    const accepted = dep.accepted && source?.submission && source.submission.id === dep.submissionId;
    return `<div class="task-relative">
      <button type="button" class="task-link" data-task-id="${escapeHtml(dep.id)}" ${accepted ? `data-revision="${source.submissionNumber}"` : ""}>${escapeHtml(dep.title)}</button>
      ${accepted ? `Accepted ${timestamp(source.submissionVerdict?.at)}` : "Waiting"}
      ${dep.result ? `<p>Result · ${prose(dep.result)}</p>` : ""}
      ${dep.accessIssue ? `<p>${prose(dep.accessIssue)}</p>` : ""}
    </div>`;
  }).join("")}</section>`;
}

function subtaskSection(task, subtasks, selectedId) {
  if (!subtasks.length) return "";
  return `<section data-reading-key="children"><h3 id="reader-subtasks" tabindex="-1">Subtasks (${subtasks.length})</h3>
    ${subtasks.map(sub => {
      const verification = task.subtaskVerifications?.[sub.id];
      const open = selectedId === sub.id;
      return `<div class="task-relative"><button type="button" class="task-link" data-review-subtask="${escapeHtml(sub.id)}" aria-expanded="${open}">
        ${escapeHtml(sub.title)}</button> · ${escapeHtml(sub.status.replaceAll("_", " "))}
        ${open ? `<div>${sub.description ? `<p>${prose(sub.description)}</p>` : ""}
        <p>${verification ? `Verified by ${escapeHtml(verification.actor)} · ${prose(verification.text)}` : "No verification recorded."}</p></div>` : ""}</div>`;
    }).join("")}</section>`;
}

export function renderPilotTask(task, epicId, notice, draftRevision = task.revision, options = {}) {
  const { history, unavailable, tasks = [], subtasks = [], selectedSubtaskId } = options;
  const stale = draftRevision !== task.revision;
  const unsent = !task.submission;
  const missing = !history && !unsent;
  const findings = history && Map.groupBy(history.rounds, round => round.resolvedBy);
  const last = history?.rounds.at(-1);
  const reasonShown = last?.submissionNumber === task.submissionNumber && last?.reopenedBy?.reason
    && last.reopenedBy.reason === task.reopenReason;

  return `<div class="task-review">
    <h3>Requirements &amp; evidence <span>${task.criteria.length}</span></h3>
    ${unsent && task.previousSubmission && !reasonShown ? earlierWarning(task) : ""}
    ${unavailable ? '<p role="alert">Could not load submissions. <button type="button" class="task-link" data-retry-review>Retry</button></p>'
      : missing ? '<p role="status">Loading submissions…</p>' : ""}
    ${unsent || unavailable ? task.criteria.map((item, index) => requirement(task, item, index, null, false, unavailable)).join("") : ""}
    ${unavailable && task.submissionVerdict?.decision === "return"
      ? line("Reason for return · Submission " + task.submissionNumber, prose(task.submissionVerdict.reason), "issue") : ""}
    ${history ? history.rounds.toReversed().map(round =>
      revision(task, round, history.currentSubmissionNumber, findings.get(round.submissionNumber))).join("") : ""}
    ${related(task, tasks)}
    ${subtaskSection(task, subtasks, selectedSubtaskId)}
    ${task.blockers.length ? `<section><h3>Blocking this task</h3>${task.blockers.map(prose).join("<br>")}</section>` : ""}
    ${notice?.pilotTaskId === task.id ? `<p role="alert">${escapeHtml(notice.message)}</p>` : ""}
    ${task.state === "paused" ? '<p role="status">This task is paused. The lead can read the instruction.</p>' : ""}
    ${["active", "assigned", "review", "returned"].includes(task.state) ? `
      <form data-form-id="pilot-steer:${escapeHtml(task.id)}"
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
