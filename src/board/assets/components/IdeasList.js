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

function renderRows({ snapshot, searchQuery, ideaStatus, selectedIdeaIds }) {
  const ideas = snapshot.ideas.filter(idea => idea.status === ideaStatus && (!searchQuery ||
    [idea.title, idea.descriptionPreview, idea.id].some(value => value?.toLowerCase().includes(searchQuery))));
  if (!ideas.length) {
    return `<section class="task-empty" role="status">${searchQuery
      ? 'No ideas match your search.<button type="button" data-clear-idea-search>Clear search</button>' : EMPTY[ideaStatus]}</section>`;
  }
  const selected = ideaStatus === "open" && selectedIdeaIds.size ? ` · ${selectedIdeaIds.size} selected` : "";
  return `<div>
    <div class="task-list-title" role="status">${frameIcon("list")}${ideas.length} idea${ideas.length === 1 ? "" : "s"}${selected}</div>
    <div class="task-labels" aria-hidden="true"><span>Idea</span><span>Comments</span><span>Updated</span></div>
    <ul>${ideas.map(idea => renderRow(idea, selectedIdeaIds.has(idea.id))).join("")}</ul>
  </div>`;
}

export function createIdeasList() {
  const rows = createSimpleComponent(renderRows);
  let host, results, input, send, feedback, lastStatus, lastQuery, requestId;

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
      </section>`;
      input = host.querySelector("[data-idea-title]");
      send = host.querySelector('[type="submit"]');
      feedback = host.querySelector("#idea-feedback");
      results = host.querySelector(".task-list");
      rows.mount(results);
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
      const focused = host.ownerDocument.activeElement;
      const restore = results.contains(focused) ? rememberControl(focused) : null;
      if (lastStatus !== store.ideaStatus || lastQuery !== store.searchQuery) results.scrollTop = 0;
      lastStatus = store.ideaStatus;
      lastQuery = store.searchQuery;
      rows.update(store);
      restore?.()?.focus({ preventScroll: true });
    },
    unmount() {
      rows.unmount();
      host?.replaceChildren();
      host = results = input = send = feedback = lastStatus = lastQuery = requestId = null;
    },
  };
}
