import { rememberControl } from "../runtime/control-focus.js";
import { createSimpleComponent } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { renderTime } from "./TaskCard.js";
import { escapeHtml } from "./helpers.js";

const EMPTY = {
  open: "No open ideas. Add a title above to save one.",
  planned: "No planned ideas yet. Ideas appear here when you include them in an epic.",
  archived: "No archived ideas yet.",
};

function renderRow(idea, selected) {
  const id = escapeHtml(idea.id);
  const title = escapeHtml(idea.title);
  const preview = idea.descriptionPreview
    ? `<span class="task-description board-clamped-text__preview board-clamped-text__preview--2">${escapeHtml(idea.descriptionPreview)}</span>` : "";
  const count = idea.commentCount;
  return `<li class="idea-row">
    ${idea.status === "open" ? `<label><input type="checkbox" data-select-idea="${id}" aria-label="Select ${title}" ${selected ? "checked" : ""}></label>` : ""}
    <button type="button" class="board-list-row" data-open-idea="${id}">
      <span class="task-title">${title}${preview}</span>
      <span class="idea-comments">${count ? `${frameIcon("chat")}${escapeHtml(count)}<span class="sr-only"> comment${count === 1 ? "" : "s"}</span>` : ""}</span>
      ${renderTime(idea.updatedAt)}
    </button>
  </li>`;
}

function renderSelection({ count, hidden, removed }) {
  if (!count && !removed) return "";
  const warning = removed ? `<span class="task-warning">${removed} selected idea${removed === 1 ? " is" : "s are"} no longer open.</span> ` : "";
  const action = removed
    ? `<button type="button" class="board-button" data-confirm-idea-selection>Confirm selection (${count})</button>`
    : `<button type="button" class="board-button board-button--primary" data-copy-idea-prompt="selection">Copy epic prompt (${count})</button>`;
  return `<div tabindex="-1">${warning}${count} selected${hidden ? ` · ${hidden} hidden` : ""}
      <span data-idea-copy-feedback></span></div>
    <button type="button" data-clear-idea-selection aria-label="Clear selection">Clear</button>
    ${count ? action : ""}`;
}

function renderRows({ ideas, searchQuery, ideaStatus, selectedIdeaIds }) {
  if (!ideas.length) {
    return `<section class="task-empty" role="status">${searchQuery
      ? 'No ideas match your search.<button type="button" data-clear-idea-search>Clear search</button>' : EMPTY[ideaStatus]}</section>`;
  }
  return `<div>
    <div class="task-list-title" role="status">${frameIcon("list")}${ideas.length} idea${ideas.length === 1 ? "" : "s"}</div>
    <div class="task-labels" aria-hidden="true"><span>Idea</span><span>Comments</span><span>Updated</span></div>
    <ul>${ideas.map(idea => renderRow(idea, selectedIdeaIds.has(idea.id))).join("")}</ul>
  </div>`;
}

export function createIdeasList() {
  const rows = createSimpleComponent(renderRows);
  const selection = createSimpleComponent(renderSelection);
  let host, results, footer, input, send, feedback, lastStatus, lastQuery, requestId;

  function edit() {
    requestId = null;
    input.removeAttribute("aria-invalid");
    feedback.textContent = "";
    send.disabled = false;
  }

  return {
    mount(element) {
      host = element;
      host.innerHTML = `<section class="board-workspace idea-list" aria-label="Ideas">
        <form data-create-idea novalidate>
          <input class="board-field" type="text" name="title" data-idea-title aria-label="Idea title" placeholder="Idea title" aria-describedby="idea-feedback" required autocomplete="off">
          <button type="submit" class="board-button board-button--primary">Add idea</button>
          <p id="idea-feedback" role="status"></p>
        </form>
        <div class="task-list"></div>
        <div class="idea-selection task-row" aria-live="polite"></div>
      </section>`;
      input = host.querySelector("[data-idea-title]");
      send = host.querySelector('[type="submit"]');
      feedback = host.querySelector("#idea-feedback");
      results = host.querySelector(".task-list");
      footer = host.querySelector(".idea-selection");
      rows.mount(results);
      selection.mount(footer);
      return this;
    },
    edit,
    submit(actions) {
      if (send.disabled) return;
      const title = input.value.trim();
      if (!title) {
        input.setAttribute("aria-invalid", "true");
        feedback.textContent = "Enter a title to save the idea.";
        input.focus();
        return;
      }
      // Reuse the key on a manual retry. A later edit owns a different draft,
      // even if its text happens to be identical to the one in flight.
      requestId ??= crypto.randomUUID();
      const submitted = requestId;
      send.disabled = true;
      actions.createIdea({ title }, {
        requestId,
        onSuccess() {
          if (submitted !== requestId) return;
          input.form.reset();
          edit();
          if (lastQuery || lastStatus !== "open") feedback.textContent = "Idea saved to Open.";
          else results.scrollTop = 0;
        },
        onError() { if (submitted === requestId) send.disabled = false; },
      });
    },
    update(store) {
      const { snapshot, ideaStatus, searchQuery, selectedIdeaIds, removedIdeaCount } = store;
      const ideas = snapshot.ideas.filter(idea => idea.status === ideaStatus && (!searchQuery ||
        [idea.title, idea.descriptionPreview, idea.id].some(value => value?.toLowerCase().includes(searchQuery))));
      const count = selectedIdeaIds.size;
      const hidden = count ? count - ideas.filter(idea => selectedIdeaIds.has(idea.id)).length : 0;
      const focused = host.ownerDocument.activeElement;
      const inFooter = footer.contains(focused);
      const inList = inFooter || results.contains(focused);
      const restore = inList ? rememberControl(focused) : null;
      if (lastStatus !== ideaStatus || lastQuery !== searchQuery) results.scrollTop = 0;
      lastStatus = ideaStatus;
      lastQuery = searchQuery;
      rows.update({ ideas, ideaStatus, searchQuery, selectedIdeaIds });
      selection.update({ count, hidden, removed: removedIdeaCount });
      if (store.ideaModalOpen && count) footer.querySelector("[data-idea-copy-feedback]").textContent = "";
      const target = restore?.();
      if (target) target.focus({ preventScroll: true });
      else if (removedIdeaCount && inList) footer.firstElementChild.focus();
      else if (inFooter) {
        (footer.querySelector("[data-copy-idea-prompt]") || results.querySelector("[data-select-idea]") || input).focus();
      }
    },
    unmount() {
      rows.unmount();
      selection.unmount();
      host?.replaceChildren();
      host = results = footer = input = send = feedback = lastStatus = lastQuery = requestId = null;
    },
  };
}
