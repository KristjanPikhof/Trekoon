import { stateToHash } from "../state/url.js";
import { ideaChanges, IDEA_STATUSES, textareaValue } from "../state/utils.js";
import { createSimpleComponent } from "./Component.js";
import { renderIdeaComments } from "./ConversationFeed.js";
import { composerSubmitLabel, readDraft, saveDraft, watchDraftSize } from "./ConversationThread.js";
import { detailToolbar, showDetailPane, updateDetailToolbar } from "./DetailToolbar.js";
import { frameIcon } from "./FrameIcon.js";
import { detailRow, taskBadge, workBrief } from "./Inspector.js";
import { detailNavigation, escapeHtml, renderCopyIcon, timestamp } from "./helpers.js";

export { renderIdeaComments };

export function renderIdeaDetails({ idea, snapshot, position = "Idea", description = idea.description }) {
  const epic = idea.epicId && snapshot.epics.find(item => item.id === idea.epicId);
  const link = (item, task = false) => {
    if (!item) return `${task ? "Task" : "Epic"} unavailable`;
    const hash = stateToHash({ screen: "tasks", selectedEpicId: epic.id, selectedTaskId: task && item.id });
    return `<a href="#${escapeHtml(hash)}">${escapeHtml(item.title)} <span aria-hidden="true">↗</span></a>`;
  };
  const tasks = epic && new Map(snapshot.tasks.filter(task => task.epicId === epic.id).map(task => [task.id, task]));
  return `<div class="task-index">${frameIcon("idea")} ${escapeHtml(position)}</div>
    <h2>${escapeHtml(idea.title)}</h2>
    <dl class="task-meta">
      ${detailRow("status", "Status", taskBadge(idea.status, IDEA_STATUSES[idea.status]))}
      ${detailRow("clock", "Created", timestamp(idea.createdAt))}
      ${detailRow("clock", "Updated", timestamp(idea.updatedAt))}
      ${idea.status === "planned" ? detailRow("layers", "Epic", link(epic)) +
        detailRow("task", "Tasks", idea.taskIds.map(id => `<div>${link(tasks?.get(id), true)}</div>`).join("")) : ""}
    </dl>
    ${description?.trim() ? `<section class="detail-brief" aria-label="Description">${workBrief(description)}</section>` : ""}`;
}

export function renderIdeaShell(platform = navigator.userAgentData?.platform || navigator.platform) {
  const mac = /^mac/i.test(platform);
  return `<div class="board-task-modal-backdrop" data-close-idea>
    <section class="board-task-modal idea-modal" role="dialog" aria-modal="true" aria-labelledby="idea-heading" data-overlay-root tabindex="-1">
      ${detailToolbar("idea")}
      <p class="thread-load" role="status"><span></span> <button type="button" class="board-inline-action" data-refresh-idea hidden>Try again</button></p>
      <span class="sr-only" role="status" data-idea-announcement></span>
      <div class="task-split" data-pane="detail">
        <section class="task-story" aria-label="Idea details"><div class="task-content">
          <form data-idea-form="edit" hidden>
            <label>Title<textarea class="board-field" name="title" rows="1" required></textarea></label>
            <label>Description<textarea class="board-field" name="description" rows="6"></textarea></label>
            <p class="task-warning" role="status" hidden></p>
            <div class="task-row">
              <button type="submit" class="task-tool task-tool--primary">Save changes</button>
              <button type="button" class="task-tool task-tool--primary" data-rebase-idea hidden>Use latest revision</button>
              <button type="button" class="task-tool" data-cancel-idea-edit>Cancel</button>
            </div>
          </form>
          <div data-idea-details></div>
          <div class="task-row" data-idea-tools hidden>
            <button type="button" class="task-tool task-tool--primary" data-copy-idea-prompt="detail">${renderCopyIcon()}Copy epic prompt</button>
            <button type="button" class="task-tool task-tool--secondary" data-edit-idea>${frameIcon("edit")}Edit details</button>
            <button type="button" class="task-tool" data-archive-idea>${frameIcon("archive")}Archive idea</button>
            <span role="status" data-idea-copy-feedback></span>
          </div>
        </div></section>
        <section class="task-conversation" aria-label="Idea discussion">
          <h3>${frameIcon("chat")} Comments <span class="thread-count"></span></h3>
          <div class="thread-panel">
            <section class="thread-feed" aria-label="Comments" tabindex="0"></section>
            <form class="thread-compose" data-idea-form="comment" hidden>
              <div class="thread-mode"><label for="idea-comment">Comment</label></div>
              <textarea id="idea-comment" name="comment" aria-label="Comment on idea" aria-describedby="idea-route" rows="2" placeholder="Write a comment…"></textarea>
              <div class="thread-foot"><p class="thread-route" id="idea-route"></p>
                <span class="idea-post"><kbd id="idea-shortcut">${mac ? "⌘" : "Ctrl"}+Enter</kbd>
                  <button type="submit" class="thread-send" aria-keyshortcuts="${mac ? "Meta" : "Control"}+Enter">Post comment</button>
                </span></div>
              <p class="thread-feedback" role="status"></p>
            </form>
          </div>
        </section>
      </div>
    </section>
  </div>`;
}

// Keep the exact revision the editor started from. Only an explicit review can
// carry changed fields forward; untouched fields follow the new public values.
export function ideaEdit({ id, revision, title, description, maskedFields = [] }, previous) {
  const original = { id, revision, title, description, maskedFields };
  const changes = previous ? ideaChanges(previous.original, previous) : {};
  return { original, title: textareaValue(title), description: textareaValue(description), ...changes };
}

// Comment drafts survive a reload like epic conversations. Edits stay in memory.
export function readIdeaDraft(repositoryId, id, drafts) {
  const key = "trekoon-idea:" + JSON.stringify([repositoryId, id]);
  if (drafts?.has(key)) return drafts.get(key);
  const draft = { key, ...readDraft(key), edit: null };
  drafts?.set(key, draft);
  return draft;
}

// Comments advance the revision too. Follow it while the editable text is unchanged.
export function followCommentRevision(edit, thread) {
  if (!edit || edit.saving || thread.revision <= edit.original.revision) return false;
  if (thread.title !== edit.original.title || thread.description !== edit.original.description) return false;
  edit.original = { ...edit.original, revision: thread.revision };
  return true;
}

const READ_ONLY = "This idea is read-only. You can still copy your draft.";

function editWarning(open, stale, newlyMasked, masked) {
  if (!open) return READ_ONLY;
  if (newlyMasked) return "An edited field now contains hidden text. Copy your draft before cancelling.";
  if (stale) return "The discussion changed. Check the latest details below and any new comments. Using the latest revision keeps your edits.";
  if (masked.length) return `Only the CLI can replace fields with hidden text: ${masked.join(", ")}.`;
  return "";
}

export function sendIdeaComment(actions, id, draft) {
  const submitted = draft.text;
  const text = submitted.trim();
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
        if (draft.text === submitted) draft.text = "";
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
  let host, form, composer, feed, draft, idea, thread, followLatest, draftSize;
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
    const masked = edit.original.maskedFields;
    for (const name of ["title", "description"]) {
      const field = form.elements[name];
      if (field.value !== edit[name]) field.value = edit[name];
      field.readOnly = !open || Boolean(edit.saving) || masked.includes(name);
    }
    const warning = form.querySelector(".task-warning");
    const changes = ideaChanges(edit.original, edit);
    const newlyMasked = stale && thread?.maskedFields?.some(field => field in changes);
    warning.textContent = editWarning(open, stale, newlyMasked, masked);
    warning.hidden = !warning.textContent || edit.saving;
    find("[data-rebase-idea]").hidden = !open || !current || !stale || edit.saving || newlyMasked;
    find("[data-cancel-idea-edit]").disabled = Boolean(edit.saving);
    const save = form.querySelector("[type=submit]");
    save.hidden = !open || Boolean(stale && !edit.saving);
    save.disabled = !current || edit.saving || !edit.title.trim() || !Object.keys(changes).length;
    save.textContent = edit.saving ? "Saving…" : "Save changes";
  }

  function paintComposer() {
    const open = idea.status === "open";
    const editor = composer.elements.comment;
    if (editor.value !== draft.text) editor.value = draft.text;
    composer.hidden = !thread || (!open && !draft.text);
    editor.readOnly = !open;
    editor.setAttribute("aria-describedby", open ? "idea-route idea-shortcut" : "idea-route");
    const send = find(".thread-send");
    find(".idea-post").hidden = !open;
    send.disabled = !open || draft.sending || !draft.text.trim();
    send.textContent = composerSubmitLabel(draft);
    find(".thread-feedback").textContent = open ? draft.feedback : READ_ONLY;
    draftSize?.fit();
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
        draftSize?.disconnect();
        host.replaceChildren();
        idea = thread = draft = form = composer = feed = draftSize = null;
      }
      if (!next) return;
      if (next.id !== idea?.id) {
        host.innerHTML = renderIdeaShell();
        details.mount(find("[data-idea-details]"));
        form = find('[data-idea-form="edit"]');
        composer = find('[data-idea-form="comment"]');
        feed = find(".thread-feed");
        draftSize = watchDraftSize(composer.elements.comment, feed);
        followLatest = true;
        draft = readIdeaDraft(snapshot.repositoryId, next.id, drafts);
      }
      idea = next;
      const focused = host.ownerDocument.activeElement;
      const inside = host.contains(focused);
      const navigation = detailNavigation(idea, state.visibleIdeas, "Idea");
      updateDetailToolbar(host, "idea", navigation, {
        group: "Ideas", title: idea.title, state: idea.status, label: IDEA_STATUSES[idea.status],
      });
      find(".thread-route").textContent = `Comment on idea “${idea.title}”`;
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
        followCommentRevision(draft.edit, thread);
        feed.innerHTML = renderIdeaComments(thread.comments);
        for (const count of host.querySelectorAll(".thread-count")) count.textContent = thread.comments.length;
      }
      details.update({ idea, snapshot, position: navigation.position, description: thread?.description });
      paintEditor();
      paintComposer();
      scrollToLatest();
      if (inside && (focused.disabled || !focused.getClientRects().length)) {
        const link = focused.href && [...host.querySelectorAll("a[href]")].find(item => item.href === focused.href);
        (link || find("[data-overlay-initial-focus]")).focus({ preventScroll: true });
      }
    },
    pane(name) {
      showDetailPane(host, "idea", name);
      scrollToLatest();
    },
    edit() {
      if (!thread || thread.revision !== idea.revision || idea.status !== "open") return;
      draft.edit = ideaEdit(thread, draft.edit);
      paintEditor();
      (form.querySelector("textarea:not([readonly])") || form.elements.title).focus();
    },
    cancel() {
      draft.edit = null;
      paintEditor();
      const edit = find("[data-edit-idea]");
      (idea.status === "open" && !edit.disabled ? edit : find("[data-overlay-initial-focus]")).focus();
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
          if (current.edit === edit && edit.title === title && edit.description === description) {
            current.edit = null;
          }
        },
        onError() { edit.saving = false; },
      });
    },
    unmount() { this.update(null); drafts.clear(); host = null; },
  };
}
