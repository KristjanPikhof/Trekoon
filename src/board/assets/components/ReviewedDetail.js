import { copyTextToClipboard } from "../runtime/clipboard.js";
import { rememberControl } from "../runtime/control-focus.js";
import { escapeHtml } from "./helpers.js";
import { renderPilotTask } from "./PilotReview.js";

export async function copyProof(button) {
  const feedback = button.nextElementSibling;
  try {
    await copyTextToClipboard(button.dataset.copyProof);
    feedback.textContent = "Copied.";
  } catch {
    feedback.textContent = "Could not copy. Select the text to copy it.";
  }
  if (button.isConnected) button.focus({preventScroll: true});
}

// Keep editing state local to each task while siblings share the reading pane.
export function createReviewedDetail(container) {
  const drafts = new Map();
  let currentId;
  let markup;
  return {
    update(review, epicId, origin, options) {
      const field = container.querySelector("textarea");
      if (currentId && field) {
        drafts.set(currentId, {
          instruction: field?.value || "",
          revision: field?.value.trim() ? Number(field.form.dataset.draftRevision) : undefined,
          start: field?.selectionStart, end: field?.selectionEnd,
          open: [...container.querySelectorAll("details[open]")].map(el => el.dataset.pilotSection),
        });
      }
      container.hidden = !review;
      if (!review) { currentId = null; markup = ""; container.replaceChildren(); return; }
      const draft = drafts.get(review.id);
      const next = `<div class="reader-review-nav"><button type="button" data-return-review class="reader-link">‹ Back to ${origin}</button>
        ${origin !== "epic conversation" ? '<button type="button" class="reader-link" data-scope-task="">Epic conversation</button>' : ""}
        <button type="button" data-pane="plan" class="reader-phone reader-link">Plan ›</button></div>
        <h2 tabindex="-1" id="reader-review-title">${escapeHtml(review.title)}</h2>
        ${renderPilotTask(review, epicId, options.notice, draft?.revision, options)}`;
      if (next === markup && currentId === review.id) return;
      const active = document.activeElement;
      const restoreFocus = currentId === review.id && container.contains(active) ? rememberControl(active) : null;
      const href = currentId === review.id && container.contains(active) ? active.getAttribute("href") : null;
      container.innerHTML = next;
      currentId = review.id;
      markup = next;
      const input = container.querySelector("textarea");
      if (input && draft) {
        input.value = draft.instruction;
        input.setSelectionRange(draft.start ?? 0, draft.end ?? 0);
      }
      for (const details of container.querySelectorAll("details")) {
        details.open = draft?.open.includes(details.dataset.pilotSection) || false;
      }
      const target = restoreFocus?.() || (href && [...container.querySelectorAll("a[href]")].find(a => a.getAttribute("href") === href));
      target?.focus?.({preventScroll: true});
    },
    focus(subtaskId, section) {
      const target = subtaskId ? container.querySelector(`[data-review-subtask="${CSS.escape(subtaskId)}"]`)
        : container.querySelector(section ? "#reader-subtasks" : "h2");
      target?.focus({preventScroll: true});
      target?.scrollIntoView({block: "nearest", behavior: "instant"});
    },
  };
}

export function createReviewNavigation({ model, slots, actions, reader }) {
  function reviewing() {
    return model.getBoardState().taskModalOpen && !slots.reader.querySelector("[data-reviewed-detail]").hidden;
  }

  function openReview(id, opener, section = false, child = null, focusChild = child) {
    let origin = window.history.state?.reviewOrigin;
    if (!reviewing()) {
      origin = {
        id, pane: model.store.pane, kind: opener?.dataset.pilotOpener || (section ? "subtasks" : "detail"),
        scroll: window.scrollY, rail: slots.reader.querySelector(".reader-plan-inner").scrollTop,
      };
      window.history.replaceState({ ...window.history.state, reviewOrigin: origin }, "");
    }
    actions.selectTask(id, child, origin?.pane || (model.store.pane === "plan" ? "conversation" : model.store.pane));
    window.history.replaceState({ ...window.history.state, reviewOrigin: origin }, "");
    reader.detail.focus(focusChild, section);
  }

  function restoreReviewOrigin(origin) {
    const id = origin && CSS.escape(origin.id);
    const opener = id && (origin.kind === "subtasks"
      ? slots.reader.querySelector(`[data-review-subtasks="${id}"]`)
      : origin.kind === "detail" ? slots.reader.querySelector(`[data-task-id="${id}"]`)
      : slots.workspace.querySelector(`[data-task-id="${id}"][data-pilot-opener="${CSS.escape(origin.kind)}"]`));
    if (opener && opener.getClientRects().length) {
      opener.focus({preventScroll: true});
      window.scrollTo({top: origin.scroll, behavior: "instant"});
      slots.reader.querySelector(".reader-plan-inner").scrollTop = origin.rail;
    } else if (model.store.pane === "tools") {
      slots.workspace.querySelector("h1")?.focus();
    } else {
      reader.focus(model.store.pane, model.store.focusTaskId, model.store.selectedEpicId);
    }
  }

  return {
    active: reviewing,
    open: openReview,
    close: () => {
      const origin = window.history.state?.reviewOrigin;
      actions.closeTask();
      window.history.replaceState({ ...window.history.state, reviewOrigin: origin }, "");
      restoreReviewOrigin(origin);
    },
    selectChild(id) {
      const next = model.store.selectedSubtaskId === id ? null : id;
      openReview(model.store.selectedTaskId, null, true, next, id);
    },
    setPane(pane) {
      if (reviewing() && pane === "plan") {
        const origin = window.history.state?.reviewOrigin;
        actions.setPane(pane, { search: model.store.search });
        window.history.replaceState({ ...window.history.state, reviewOrigin: origin }, "");
        reader.focus(pane, model.store.selectedTaskId, model.store.selectedEpicId);
        return true;
      }
      const selection = reviewing() ? {
        focusTaskId: model.store.selectedTaskId, selectedTaskId: null, selectedSubtaskId: null,
        taskModalOpen: false, subtaskModalOpen: false,
      } : {};
      actions.setPane(pane, selection);
      return false;
    },
    restore(state) {
      if (reviewing()) {
        if (state.pane === "plan") reader.focus("plan", state.selectedTaskId, state.selectedEpicId);
        else reader.detail.focus(state.selectedSubtaskId);
        return true;
      }
      if (state.taskModalOpen || !window.history.state?.reviewOrigin) return false;
      restoreReviewOrigin(window.history.state.reviewOrigin);
      return true;
    },
  };
}
