import { rememberControl } from "../runtime/control-focus.js";
import { createSimpleComponent } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { renderTime } from "./TaskCard.js";
import { escapeHtml, renderCopyIcon } from "./helpers.js";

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
      <span><span class="task-title">${title}</span>${preview}</span>
      <span class="idea-comments">${count ? `${frameIcon("chat")}${escapeHtml(count)}<span class="sr-only"> comment${count === 1 ? "" : "s"}</span>` : ""}</span>
      ${renderTime(idea.updatedAt)}
    </button>
  </li>`;
}

function renderSelection({ count, hidden, removed }) {
  if (!count && !removed) return "";
  const warning = removed ? `<span class="task-warning">${removed} selected idea${removed === 1 ? " is" : "s are"} no longer open.</span> ` : "";
  const action = removed
    ? `<button type="button" class="task-tool task-tool--primary" data-confirm-idea-selection>${frameIcon("checked")}Confirm selection (${count})</button>`
    : `<button type="button" class="task-tool task-tool--primary" data-copy-idea-prompt="selection">${renderCopyIcon()}Copy epic prompt (${count})</button>`;
  return `<div tabindex="-1">${warning}${count} selected${hidden ? ` · ${hidden} hidden` : ""}
      <span data-idea-copy-feedback></span></div>
    <button type="button" class="task-tool" data-clear-idea-selection aria-label="Clear selection">${frameIcon("close")}Clear</button>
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
  }

  return {
    mount(element) {
      host = element;
      host.innerHTML = `<section class="board-workspace idea-list" aria-label="Ideas">
        <form class="task-toolbar" data-create-idea novalidate>
          <input class="board-field" type="text" name="title" data-idea-title aria-label="Idea title" placeholder="Idea title" aria-describedby="idea-feedback" required autocomplete="off">
          <button type="submit" class="task-tool task-tool--primary">${frameIcon("plus")}Add idea</button>
          <p id="idea-feedback" role="status"></p>
        </form>
        <div class="task-list"></div>
        <div class="idea-selection task-toolbar" aria-live="polite"></div>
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
      // Keep this draft in the input until acknowledged. A second capture
      // cannot hide a failure or displace its retry key.
      requestId ??= crypto.randomUUID();
      const submitted = requestId;
      input.focus();
      input.readOnly = send.disabled = true;
      feedback.textContent = "Saving…";
      actions.createIdea({ title }, {
        requestId,
        onSuccess() {
          if (submitted !== requestId) return;
          input.readOnly = send.disabled = false;
          input.form.reset();
          edit();
          if (lastQuery || lastStatus !== "open") feedback.textContent = "Idea saved to Open.";
          else results.scrollTop = 0;
        },
        onError() {
          if (submitted !== requestId) return;
          input.readOnly = send.disabled = false;
          feedback.textContent = "Couldn’t confirm the save. Check the title and try again.";
        },
      });
    },
    update({ visibleIdeas: ideas, ideaStatus, searchQuery, selectedIdeaIds, removedIdeaCount, ideaModalOpen }) {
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
      if (ideaModalOpen && count) footer.querySelector("[data-idea-copy-feedback]").textContent = "";
      const target = restore?.();
      if (target) target.focus({ preventScroll: true });
      else if (removedIdeaCount && inList) footer.firstElementChild.focus();
      else if (inFooter) {
        (footer.querySelector("[data-copy-idea-prompt]") || results.querySelector("[data-select-idea]") || input).focus();
      } else if (inList) (results.querySelector("[data-open-idea]") || input).focus();
    },
    unmount() {
      rows.unmount();
      selection.unmount();
      host?.replaceChildren();
      host = results = footer = input = send = feedback = lastStatus = lastQuery = requestId = null;
    },
  };
}
