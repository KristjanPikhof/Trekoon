import { copyTextToClipboard } from "../runtime/clipboard.js";
import { escapeHtml } from "./helpers.js";

export function copyProofButton(text, label, action = "Copy") {
  return `<button type="button" class="task-link overview-link" data-copy-proof="${escapeHtml(text)}" aria-label="Copy ${escapeHtml(label)}">${escapeHtml(action)}</button> <small role="status"></small>`;
}

export function unavailableProof(status, contact, reference) {
  const reason = status === "missing" ? "File missing or changed."
    : status === "local-only" ? "Local file · unavailable on this board."
    : "Evidence unavailable in this record.";
  return `${reason} Ask ${escapeHtml(contact)} for a shareable copy.<br><small>${escapeHtml(reference)}</small> `
    + copyProofButton(reference, `reference for ${reference}`, "Copy reference");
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

export async function copyProof(button) {
  const feedback = button.nextElementSibling;
  try {
    await copyTextToClipboard(button.dataset.copyProof);
    feedback.textContent = "Copied.";
  } catch {
    feedback.textContent = "Could not copy. Select the text to copy it.";
  }
  if (button.isConnected) button.focus({ preventScroll: true });
}

// A response for a task we left must never replace another task's proof.
export function createReviewReader(refresh) {
  let request;
  return {
    reset() { request = null; },
    read(api, epicId, task) {
      if (!task?.submissionNumber) {
        request = null;
        return {};
      }
      const key = [epicId, task.id, task.revision].join("/");
      if (request?.key === key) return request;
      // Do not collapse the reading pane during a refresh of this task.
      const prior = request?.taskId === task.id ? request.history : null;
      const pending = { key, taskId: task.id, history: prior && { ...prior, currentSubmissionNumber: null } };
      request = pending;
      api.readTaskReviews(epicId, task.id).then(history => {
        if (request !== pending) return;
        pending.history = history;
        refresh();
      }, () => {
        if (request !== pending) return;
        pending.history = null;
        pending.unavailable = true;
        refresh();
      });
      return pending;
    },
  };
}
