import { stateToHash } from "../state/url.js";
import { IDEA_STATUSES } from "../state/utils.js";
import { createSimpleComponent } from "./Component.js";
import { composerSubmitLabel, readDraft, saveDraft } from "./ConversationThread.js";
import { frameIcon } from "./FrameIcon.js";
import { escapeHtml, timestamp } from "./helpers.js";

export function renderIdeaDetails({ idea, snapshot }) {
  const epic = idea.epicId && snapshot.epics.find(item => item.id === idea.epicId);
  const link = (item, task = false) => {
    if (!item) return `${task ? "Task" : "Epic"} unavailable`;
    const hash = stateToHash({ screen: "tasks", selectedEpicId: epic.id, selectedTaskId: task && item.id });
    return `<a href="#${escapeHtml(hash)}">${escapeHtml(item.title)} <span aria-hidden="true">↗</span></a>`;
  };
  const tasks = epic && new Map(snapshot.tasks.filter(task => task.epicId === epic.id).map(task => [task.id, task]));
  return `<h2>${escapeHtml(idea.title)}</h2>
    <dl class="task-meta">
      <div><dt>${frameIcon("clock")}Created</dt><dd>${timestamp(idea.createdAt)}</dd></div>
      <div><dt>${frameIcon("activity")}Updated</dt><dd>${timestamp(idea.updatedAt)}</dd></div>
      ${idea.status === "planned" ? `<div><dt>${frameIcon("layers")}Epic</dt><dd>${link(epic)}</dd></div>
        <div><dt>${frameIcon("task")}Tasks</dt><dd>${idea.taskIds.map(id => `<div>${link(tasks?.get(id), true)}</div>`).join("")}</dd></div>` : ""}
    </dl>
    <section class="detail-brief"><div><h3>Description</h3><p>${escapeHtml(idea.description || "No description yet.")}</p></div></section>`;
}

export function renderIdeaComments(comments) {
  if (!comments.length) return '<p class="thread-empty">No comments yet.</p>';
  return comments.map(comment => `<article class="thread-entry" data-message-id="${escapeHtml(comment.id)}">
    <span class="thread-avatar" aria-hidden="true">${escapeHtml(Array.from(comment.author)[0]?.toUpperCase() || "•")}</span>
    <div class="thread-words">
      <div class="thread-by"><strong>${escapeHtml(comment.author)}</strong>${timestamp(comment.createdAt)}</div>
      <p class="thread-text">${escapeHtml(comment.text)}</p>
    </div></article>`).join("");
}

function shell() {
  return `<div class="board-task-modal-backdrop" data-close-idea>
    <section class="board-task-modal idea-modal" role="dialog" aria-modal="true" aria-labelledby="idea-heading" data-overlay-root tabindex="-1">
      <header class="task-modal-toolbar">
        ${frameIcon("idea")}<span class="task-trail"><strong>Ideas</strong><span>/</span><span class="detail-title" id="idea-heading"></span></span>
        <span class="detail-badge" role="status"></span>
        <button type="button" data-close-idea data-overlay-initial-focus aria-label="Close idea">${frameIcon("close")}</button>
      </header>
      <nav class="task-tabs" aria-label="Idea panes">
        <button type="button" data-idea-pane="detail" aria-pressed="true">Details</button>
        <button type="button" data-idea-pane="activity" aria-pressed="false">Comments <span class="thread-count"></span></button>
      </nav>
      <p class="thread-load" role="status"><span></span> <button type="button" data-refresh-idea hidden>Try again</button></p>
      <span class="sr-only" role="status" data-idea-announcement></span>
      <div class="task-split" data-pane="detail">
        <section class="task-story" aria-label="Idea details"><div class="task-content">
          <div class="task-row" data-idea-tools hidden>
            <button type="button" class="board-button" data-copy-idea-prompt="detail">Copy epic prompt</button>
            <button type="button" class="board-button" data-edit-idea>Edit details</button>
            <button type="button" data-archive-idea>${frameIcon("archive")} Archive idea</button>
            <span role="status" data-idea-copy-feedback></span>
          </div>
          <form data-idea-form="edit" hidden>
            <label>Title<textarea class="board-field" name="title" rows="1" required></textarea></label>
            <label>Description<textarea class="board-field" name="description" rows="6"></textarea></label>
            <p class="task-warning" role="status" hidden></p>
            <div class="task-row">
              <button type="submit" class="board-button board-button--primary">Save changes</button>
              <button type="button" class="board-button" data-rebase-idea hidden>Use latest revision</button>
              <button type="button" data-cancel-idea-edit>Cancel</button>
            </div>
          </form>
          <div data-idea-details></div>
        </div></section>
        <section class="task-conversation" aria-label="Idea discussion">
          <h3>${frameIcon("chat")} Comments <span class="thread-count"></span></h3>
          <div class="thread-panel">
            <section class="thread-feed" aria-label="Comments" tabindex="0"></section>
            <form class="thread-compose" data-idea-form="comment" hidden>
              <textarea name="comment" aria-label="Comment on idea" rows="2" placeholder="Write a comment…"></textarea>
              <div class="thread-foot"><p class="thread-feedback" role="status"></p>
                <button type="submit" class="thread-send">Post comment</button></div>
            </form>
          </div>
        </section>
      </div>
    </section>
  </div>`;
}

// Keep the exact revision the editor started from. Only an explicit review can
// carry changed fields forward; untouched fields follow the new public values.
export function ideaEdit({ id, revision, title, description }, previous) {
  const original = { id, revision, title: title.replace(/\r\n?/g, "\n"), description: description.replace(/\r\n?/g, "\n") };
  const field = name => previous && previous[name] !== previous.original[name] ? previous[name] : original[name];
  return { original, title: field("title"), description: field("description") };
}

export function sendIdeaComment(actions, id, draft) {
  const text = draft.text.trim();
  if (!text || draft.sending) return;
  const attempt = draft.attempt ??= { id: crypto.randomUUID(), post: { kind: "comment", text } };
  draft.sending = true;
  draft.feedback = "";
  saveDraft(draft.key, draft);
  function finish(success) {
    draft.sending = false;
    if (draft.attempt === attempt) {
      draft.feedback = success ? "Comment saved." : "Couldn’t confirm delivery. Your draft is here.";
      if (success) {
        draft.text = "";
        draft.attempt = null;
      }
    }
    saveDraft(draft.key, draft);
  }
  actions.postIdeaComment(id, text, {
    requestId: attempt.id, onSuccess: () => finish(true), onError: () => finish(false),
  });
}

export function createIdeaModal(actions) {
  const drafts = new Map();
  const details = createSimpleComponent(renderIdeaDetails);
  let host, form, composer, feed, draft, idea, thread, followLatest;
  const find = selector => host.querySelector(selector);

  function paintEditor() {
    const { edit } = draft;
    const open = idea.status === "open";
    const current = thread?.revision === idea.revision;
    const stale = edit && edit.original.revision !== idea.revision;
    find("[data-idea-tools]").hidden = !thread || !open || Boolean(edit);
    for (const button of host.querySelectorAll("[data-idea-tools] button")) button.disabled = !current;
    if (!current || edit) find("[data-idea-copy-feedback]").textContent = "";
    find("[data-idea-details]").hidden = Boolean(edit && !stale && open);
    form.hidden = !edit;
    if (!edit) return;
    for (const name of ["title", "description"]) {
      const field = form.elements[name];
      if (field.value !== edit[name]) field.value = edit[name];
      field.readOnly = !open || Boolean(edit.saving);
    }
    const warning = form.querySelector(".task-warning");
    warning.hidden = open && (!stale || edit.saving);
    warning.textContent = !open ? "This idea is read-only. You can still copy your draft."
      : "The discussion changed. Check the latest details below and any new comments. Using the latest revision keeps your edits.";
    find("[data-rebase-idea]").hidden = !open || !current || !stale || edit.saving;
    find("[data-cancel-idea-edit]").disabled = Boolean(edit.saving);
    const save = form.querySelector("[type=submit]");
    save.hidden = !open || Boolean(stale && !edit.saving);
    save.disabled = !thread || edit.saving || !edit.title.trim() ||
      (edit.title === edit.original.title && edit.description === edit.original.description);
    save.textContent = edit.saving ? "Saving…" : "Save changes";
  }

  function paintComposer() {
    const open = idea.status === "open";
    const editor = composer.elements.comment;
    if (editor.value !== draft.text) editor.value = draft.text;
    composer.hidden = !thread || (!open && !draft.text);
    editor.readOnly = !open;
    const send = find(".thread-send");
    send.hidden = !open;
    send.disabled = draft.sending || !draft.text.trim();
    send.textContent = composerSubmitLabel(draft);
    find(".thread-feedback").textContent = open ? draft.feedback : "This idea is read-only. You can still copy your draft.";
  }

  function scrollToLatest() {
    if (followLatest && feed.clientHeight) {
      feed.scrollTop = feed.scrollHeight;
      followLatest = false;
    }
  }

  return {
    mount(element) { host = element; return this; },
    update(state, snapshot) {
      const next = state?.ideaModalOpen && state.selectedIdea;
      if (idea && next?.id !== idea.id) {
        if (!draft.edit && !draft.text && !draft.sending) drafts.delete(draft.key);
        details.unmount();
        host.replaceChildren();
        idea = thread = draft = form = composer = feed = null;
      }
      if (!next) return;
      if (next.id !== idea?.id) {
        host.innerHTML = shell();
        details.mount(find("[data-idea-details]"));
        form = find('[data-idea-form="edit"]');
        composer = find('[data-idea-form="comment"]');
        feed = find(".thread-feed");
        followLatest = true;
        const key = "trekoon-idea:" + JSON.stringify([snapshot.repositoryId, next.id]);
        if (!drafts.has(key)) drafts.set(key, { key, ...readDraft(key) });
        draft = drafts.get(key);
      }
      idea = next;
      const focused = host.ownerDocument.activeElement;
      const inside = host.contains(focused);
      find("#idea-heading").textContent = idea.title;
      const badge = find(".detail-badge");
      badge.dataset.state = idea.status;
      if (badge.textContent !== IDEA_STATUSES[idea.status]) badge.textContent = IDEA_STATUSES[idea.status];
      const load = find(".thread-load");
      load.hidden = !state.ideaThreadError && Boolean(state.ideaThread || thread);
      load.querySelector("span").textContent = state.ideaThreadError || "Loading discussion…";
      find("[data-refresh-idea]").hidden = !state.ideaThreadError;
      // The store clears the thread while it refreshes. Leave both forms and the
      // last good discussion mounted until the replacement for this idea arrives.
      if (state.ideaThread && state.ideaThread !== thread) {
        if (thread && state.ideaThread.comments.length > thread.comments.length) {
          const newest = state.ideaThread.comments.at(-1);
          find("[data-idea-announcement]").textContent = `New comment from ${newest.author}.`;
        }
        if (feed.clientHeight) followLatest = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 4;
        thread = state.ideaThread;
        feed.innerHTML = renderIdeaComments(thread.comments);
        for (const count of host.querySelectorAll(".thread-count")) count.textContent = thread.comments.length;
      }
      if (thread) details.update({ idea: thread, snapshot });
      paintEditor();
      paintComposer();
      scrollToLatest();
      if (inside && (focused.disabled || !focused.getClientRects().length)) {
        find("[data-overlay-initial-focus]").focus({ preventScroll: true });
      }
    },
    pane(name) {
      find(".task-split").dataset.pane = name;
      scrollToLatest();
      for (const button of host.querySelectorAll("[data-idea-pane]")) {
        button.setAttribute("aria-pressed", String(button.dataset.ideaPane === name));
      }
    },
    edit() {
      if (!thread || thread.revision !== idea.revision || idea.status !== "open") return;
      draft.edit = ideaEdit(thread, draft.edit);
      paintEditor();
      form.elements.title.focus();
    },
    cancel() {
      draft.edit = null;
      paintEditor();
      find(idea.status === "open" ? "[data-edit-idea]" : "[data-overlay-initial-focus]").focus();
    },
    input(field) {
      if (field.name === "comment") {
        draft.text = field.value;
        if (draft.attempt?.post.text !== draft.text.trim()) draft.attempt = null;
        draft.feedback = "";
        saveDraft(draft.key, draft);
        paintComposer();
      } else {
        draft.edit[field.name] = field.value;
        paintEditor();
      }
    },
    submit(kind) {
      if (idea.status !== "open" || !thread) return;
      if (kind === "comment") {
        composer.elements.comment.focus({ preventScroll: true });
        sendIdeaComment(actions, idea.id, draft);
        paintComposer();
        return;
      }
      const current = draft;
      const { edit } = current;
      if (!edit || edit.original.revision !== idea.revision || form.querySelector("[type=submit]").disabled) return;
      edit.saving = true;
      if (host.ownerDocument.activeElement.type === "submit") form.elements.description.focus({ preventScroll: true });
      paintEditor();
      const { title, description } = edit;
      actions.editIdea(edit.original, { title, description }, {
        onSuccess() {
          // A retry from the board notice may finish after the user kept typing.
          if (current.edit === edit && edit.title === title && edit.description === description) current.edit = null;
        },
        onError() { edit.saving = false; },
      });
    },
    unmount() { this.update(null); drafts.clear(); host = null; },
  };
}
