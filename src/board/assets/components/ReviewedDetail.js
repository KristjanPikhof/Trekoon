import { copyTextToClipboard } from "../runtime/clipboard.js";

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

// Preserve the visible paragraph when fresh evidence appears above it.
export function rememberParagraph(story) {
  const top = story.getBoundingClientRect().top;
  const item = [...story.querySelectorAll("[data-reading-key]")].findLast(el => el.getBoundingClientRect().top <= top + 8);
  if (!item || item.getBoundingClientRect().bottom < top) return;
  const before = item.getBoundingClientRect().top;
  const key = item.dataset.readingKey;
  return () => {
    const after = story.querySelector(`[data-reading-key="${CSS.escape(key)}"]`);
    if (after) story.scrollTop += after.getBoundingClientRect().top - before;
  };
}
