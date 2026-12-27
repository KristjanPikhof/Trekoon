import { rememberParagraph } from "../runtime/reading.js";
import { BOARD_SESSION_HELP } from "../state/api.js";
import { restoreSelection } from "./Component.js";
import { activityQuery, renderConversationFeed } from "./ConversationFeed.js";
import { statusCommand } from "./TaskStatus.js";

const EPIC_LEAD = { kind: "lead", name: "lead" };

export function threadKey({ snapshot, epic, task }) {
  // A reused local port can serve another checkout with the same imported IDs.
  return "trekoon-thread:" + JSON.stringify([snapshot.repositoryId, epic.id, task?.id]);
}

export function readDraft(key) {
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(key)); } catch { /* Storage may be unavailable. */ }
  const text = typeof saved?.text === "string" ? saved.text : "";
  const mode = saved?.mode === "question" ? "question" : "comment";
  const attempt = saved?.attempt?.post?.text === text.trim() && saved.attempt.post.kind === mode ? saved.attempt : null;
  return {
    text, mode, attempt,
    feedback: attempt ? "Delivery unconfirmed. Retry to check or send this message." : "",
    sending: false,
  };
}

export function saveDraft(key, { text, mode, attempt }) {
  try {
    if (!text && mode === "comment" && !attempt) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ text, mode, attempt }));
  } catch { /* The in-memory draft remains available. */ }
}

function entrySelector(element) {
  const entry = element?.closest("[data-thread-link], [data-message-id], [data-event-id], [data-pilot-section]");
  if (!entry) return "";
  for (const key of ["data-thread-link", "data-message-id", "data-event-id", "data-pilot-section"]) {
    if (entry.hasAttribute(key)) return `[${key}="${CSS.escape(entry.getAttribute(key))}"]`;
  }
}

// Epic activity runs newest first. Task activity runs oldest first.
export function newestUnseenEntry(entries, seen, task) {
  const unseen = entry => !seen.has(entry.dataset.messageId ?? entry.dataset.eventId);
  return task ? entries.findLast(unseen) : entries.find(unseen);
}

function openSections(feed) {
  return new Set([...feed.querySelectorAll("details[open]")].map(el => el.dataset.pilotSection));
}

export function restoreEntryFocus(target) {
  if (!target) return;
  const history = target.closest("details");
  if (history && target.tagName !== "SUMMARY") history.open = true;
  target.focus({ preventScroll: true });
}

export function composerSubmitLabel(draft, person) {
  if (draft.sending) return "Sending…";
  if (draft.attempt) return "Retry";
  return draft.mode === "question" ? `Ask ${person}` : "Post comment";
}

export function watchDraftSize(editor, feed, newestLast = () => true) {
  if (!globalThis.ResizeObserver) return;
  const nativeSizing = globalThis.CSS?.supports?.("field-sizing: content");
  let width, text, previousHeight;
  function fit() {
    if (nativeSizing) return;
    const nextWidth = editor.clientWidth;
    if (!nextWidth || (width === nextWidth && text === editor.value)) return;
    width = nextWidth;
    text = editor.value;
    const top = editor.scrollTop;
    editor.style.height = "auto";
    editor.style.height = editor.scrollHeight + "px";
    editor.scrollTop = top;
  }
  const observer = new ResizeObserver(() => {
    // Keep the latest comment in view without moving readers who scrolled up.
    const height = feed.clientHeight;
    if (height && height < previousHeight && newestLast() && editor.matches(":focus")
        && feed.scrollHeight - previousHeight - feed.scrollTop < 4) {
      feed.scrollTop = feed.scrollHeight;
    }
    previousHeight = height;
    if (!nativeSizing && editor.clientWidth !== width) requestAnimationFrame(fit);
  });
  observer.observe(feed);
  return { fit, disconnect: () => observer.disconnect() };
}

export function createConversationThread({ api, model, status }) {
  let host, feed, form, editor, latest, announcement, loadStatus, connection, route, send, feedback;
  let scope = null;
  let scopeKey = "";
  let version = "";
  let request = 0;
  let data = null;
  let markup = "";
  let query = "";
  let newestSelector = "";
  let positionObserver;
  let draftSize;
  let lastConnection = "";
  const drafts = new Map();

  function address() {
    return scope.task ? scope.epic.progress.tasks[scope.task.id].questionRecipient : EPIC_LEAD;
  }

  function command(draft) {
    return scope.task && (draft.mode === "comment" || scope.epic.progress.phase === "completed") ? statusCommand(draft.text) : null;
  }

  function paintComposer() {
    if (!scope) return;
    const draft = drafts.get(scopeKey);
    const closed = scope.epic.progress?.phase === "completed";
    const question = !closed && draft.mode === "question";
    const recipient = question ? draft.attempt?.post.expectedRecipient || address() : null;
    const person = recipient?.kind === "lead" ? "the epic lead" : recipient?.name;
    const destination = scope.task ? `task “${scope.task.title}”` : `epic “${scope.epic.title}”`;
    for (const button of form.querySelectorAll("[data-conversation-mode]")) {
      button.setAttribute("aria-pressed", String(button.dataset.conversationMode === draft.mode));
    }
    editor.placeholder = closed ? "Type /status to change task status" : question ? `Ask ${person} a question…` : "Write a comment…";
    editor.setAttribute("aria-label", closed ? `Change status of ${destination}`
      : question ? `Question for ${person} on ${destination}` : `Comment on ${destination}`);
    const unassigned = question && scope.task && recipient.kind === "lead" && !scope.epic.progress.tasks[scope.task.id].owner;
    route.textContent = closed ? "Comments closed. Type /status to change task status." : question
      ? `${unassigned ? "No task owner · " : ""}To ${person} at their next check-in · ${destination}`
      : `Comment on ${destination}`;
    route.title = route.textContent;
    send.textContent = composerSubmitLabel(draft, person);
    form.querySelector(".thread-mode").hidden = closed;
    send.hidden = closed;
    send.disabled = closed || draft.sending || !draft.text.trim() || command(draft) !== null;
    feedback.textContent = draft.feedback;
    form.hidden = closed && !scope.task;
    draftSize?.fit();
  }

  function paintFeed() {
    if (!data || !scope) return;
    const html = renderConversationFeed(scope, data, model.store);
    if (html === markup) return;
    const active = document.activeElement;
    const focus = feed.contains(active) && entrySelector(active);
    const first = !markup;
    const draft = drafts.get(scopeKey);
    const previous = first && draft.reading?.query === query && draft.reading;
    const expanded = first ? draft.expanded : openSections(feed);
    const restoreReading = first ? null : rememberParagraph(feed);
    feed.innerHTML = html;
    markup = html;
    for (const group of feed.querySelectorAll("details")) group.open = expanded?.has(group.dataset.pilotSection) ?? false;
    if (focus) {
      const entry = feed.querySelector(focus);
      restoreEntryFocus(active.tagName === "SUMMARY" ? entry?.querySelector("summary") : entry);
    }
    restoreReading?.();
    if (first) {
      feed.style.paddingBottom = "";
      // On phones the conversation can start hidden behind the Details tab.
      const restore = () => {
        if (!feed.clientHeight) return;
        feed.scrollTop = previous ? previous.top : scope.task ? feed.scrollHeight : 0;
        positionObserver?.disconnect();
      };
      if (feed.clientHeight) queueMicrotask(restore);
      else {
        positionObserver = new ResizeObserver(restore);
        positionObserver.observe(feed);
      }
    }
  }

  function showLoadError(error) {
    loadStatus.firstChild.textContent = error?.status === 401 ? BOARD_SESSION_HELP : "Couldn’t load the conversation.";
    loadStatus.querySelector("button").hidden = false;
    loadStatus.hidden = false;
  }

  async function refresh() {
    if (!scope) return;
    const id = ++request;
    try {
      const next = await api.readConversation(scope.epic.id);
      if (id !== request) return;
      const seen = data && new Set([...data.messages, ...data.activity].map(item => item.id));
      data = next;
      loadStatus.hidden = true;
      paintFeed();
      if (!seen) return;
      const entry = newestUnseenEntry([...feed.querySelectorAll(".thread-entry")], seen, scope.task);
      if (!entry) return;
      const message = entry.dataset.messageId && next.messages.find(item => item.id === entry.dataset.messageId);
      announcement.textContent = message ? `New ${message.kind} from ${message.author}.` :
        `New activity. ${entry.querySelector(".thread-tag").textContent}.`;
      const rect = (entry.closest("details:not([open])") || entry).getBoundingClientRect();
      const bounds = feed.getBoundingClientRect();
      newestSelector = entrySelector(entry);
      latest.hidden = rect.top >= bounds.top && rect.bottom <= bounds.bottom;
    } catch (error) {
      if (id === request) showLoadError(error);
    }
  }

  function updateConnection() {
    const state = navigator.onLine === false ? "offline" : model.store.liveConnection || "connected";
    connection.textContent = ({
      offline: "You’re offline. You can keep writing.",
      reconnecting: "Reconnecting. You can keep writing.",
      disabled: "Live updates stopped. Refresh the board to reconnect.",
    })[state] || "";
    connection.hidden = !connection.textContent;
    if (scope && state === "connected" && lastConnection && lastConnection !== state) void refresh();
    lastConnection = state;
  }

  function edit(text, mode) {
    const draft = drafts.get(scopeKey);
    if (!draft) return;
    draft.text = text;
    draft.mode = mode;
    if (!draft.sending) {
      if (draft.attempt && (draft.attempt.post.text !== text.trim() || draft.attempt.post.kind !== mode)) draft.attempt = null;
      draft.feedback = "";
    }
    const key = scopeKey;
    saveDraft(key, draft);
    paintComposer();
    status.command(editor, scope.task, command(draft), () => {
      if (draft.text !== text || draft.mode !== mode) return;
      draft.text = "";
      saveDraft(key, draft);
      if (scopeKey === key) {
        editor.value = "";
        paintComposer();
      }
    });
  }

  function submit() {
    const key = scopeKey;
    const draft = drafts.get(key);
    if (!scope || !draft || send.disabled || draft.sending || !draft.text.trim() || command(draft) !== null) return;
    const epicId = scope.epic.id;
    const attempt = draft.attempt || {
      id: crypto.randomUUID(),
      post: { kind: draft.mode, text: draft.text.trim(), taskId: scope.task?.id || null,
        ...(draft.mode === "question" ? { expectedRecipient: address() } : {}) },
    };
    const submittedText = draft.text;
    draft.attempt = attempt;
    draft.sending = true;
    draft.feedback = "";
    saveDraft(key, draft);
    paintComposer();
    function finish(message, success, retryable) {
      draft.sending = false;
      draft.feedback = message;
      if (success && draft.text === submittedText && draft.mode === attempt.post.kind) draft.text = "";
      if (!retryable || draft.text.trim() !== attempt.post.text || draft.mode !== attempt.post.kind) draft.attempt = null;
      saveDraft(key, draft);
      if (scopeKey !== key) return;
      if (editor.value !== draft.text) editor.value = draft.text;
      paintComposer();
    }
    api.postConversation(epicId, attempt.post, {
      requestId: attempt.id,
      onSuccess() {
        finish(attempt.post.kind === "question" ? "Question saved for the next check-in." : "Comment saved.", true, false);
      },
      onError(error) {
        const changed = error?.code === "precondition_failed";
        const forbidden = error?.status === 401 || error?.status === 403;
        finish(changed ? "The recipient changed. Review the recipient before sending again."
          : error?.status === 401 ? BOARD_SESSION_HELP
          : forbidden ? "Board access denied. Reopen the authenticated board to send."
          : "Send failed. Your draft is here. Retry when you’re ready.", false, !changed && !forbidden);
      },
    });
  }

  return {
    mount(element) {
      host = element;
      host.classList.add("thread-panel");
      host.hidden = true;
      host.innerHTML = `<p class="thread-connection" role="status" hidden></p>
        <span class="sr-only" data-thread-announcement role="status"></span>
        <div class="thread-new"><button type="button" data-thread-latest hidden>New updates</button></div>
        <p class="thread-load" role="status"><span>Loading conversation…</span> <button class="board-inline-action" data-thread-reload hidden type="button">Try again</button></p>
        <section class="thread-feed" aria-label="Conversation and decisions"></section>
        <form class="thread-compose" data-conversation-form aria-label="Compose a message">
          <div class="thread-mode" role="group" aria-label="Message type">
            <button type="button" data-conversation-mode="comment">Comment</button>
            <button type="button" data-conversation-mode="question">Ask a question</button></div>
          <textarea data-conversation-draft aria-label="Message" aria-describedby="thread-route" rows="2"></textarea>
          <div class="thread-foot"><p class="thread-route" id="thread-route"></p>
            <button type="submit" class="thread-send" data-conversation-send>Post comment</button></div>
          <p class="thread-feedback" role="status" aria-live="polite"></p></form>`;
      feed = host.querySelector(".thread-feed");
      form = host.querySelector("form");
      editor = form.querySelector("textarea");
      draftSize = watchDraftSize(editor, feed, () => Boolean(scope?.task));
      latest = host.querySelector("[data-thread-latest]");
      announcement = host.querySelector("[data-thread-announcement]");
      loadStatus = host.querySelector(".thread-load");
      route = form.querySelector(".thread-route");
      feedback = form.querySelector(".thread-feedback");
      send = form.querySelector("[type=submit]");
      connection = host.querySelector(".thread-connection");
      window.addEventListener("online", updateConnection);
      window.addEventListener("offline", updateConnection);
      return this;
    },
    // Measure before the shared thread moves into a potentially hidden phone pane.
    rememberReading(next) {
      if (!scope || !markup || (next?.epic.id === scope.epic.id && next.task?.id === scope.task?.id)) return;
      const draft = drafts.get(scopeKey);
      if (!query) draft.expanded = openSections(feed);
      draft.caret = [editor.selectionStart, editor.selectionEnd, editor.selectionDirection];
      if (feed.clientHeight) draft.reading = { top: feed.scrollTop, query };
    },
    update(next) {
      const key = next ? threadKey(next) : "";
      if (scopeKey !== key) {
        positionObserver?.disconnect();
        if (scope?.epic.id !== next?.epic.id) data = null;
        ++request;
        scopeKey = key;
        markup = "";
        version = "";
        feed.replaceChildren();
        announcement.textContent = "";
        latest.hidden = true;
        loadStatus.firstChild.textContent = "Loading conversation…";
        loadStatus.querySelector("button").hidden = true;
        loadStatus.hidden = false;
        scope = next;
        host.hidden = !next;
        if (!next) return;
        feed.dataset.boardScroll = key;
        if (!drafts.has(key)) drafts.set(key, readDraft(key));
        const { text, caret } = drafts.get(key);
        editor.value = text;
        if (caret) restoreSelection(editor, ...caret);
        if (data) loadStatus.hidden = true;
      }
      scope = next;
      if (!scope) return;
      updateConnection();
      paintComposer();
      const nextQuery = activityQuery(scope, model.store);
      if (query !== nextQuery && markup) {
        // Preserve the unfiltered history while matching routine updates are shown inline.
        if (!query) drafts.get(key).expanded = openSections(feed);
        drafts.get(key).reading = null;
        latest.hidden = true;
        markup = "";
      }
      query = nextQuery;
      if (!markup && data) paintFeed();
      const { epic, snapshot } = scope;
      const taskVersions = snapshot.tasks.filter(task => task.epicId === epic.id).map(task => [task.id, task.version]);
      const nextVersion = JSON.stringify([epic.version, epic.conversationVersion, epic.pilot?.version, taskVersions]);
      if (version === nextVersion) return;
      version = nextVersion;
      return refresh();
    },
    input(value) { edit(value, drafts.get(scopeKey)?.mode); },
    mode(value) { edit(editor.value, value); },
    submit,
    refresh,
    showLatest() {
      const entry = newestSelector && feed.querySelector(newestSelector);
      if (!entry) return;
      feed.style.paddingBottom = "";
      latest.hidden = true;
      restoreEntryFocus(entry);
      entry.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    },
    unmount() {
      ++request;
      draftSize?.disconnect();
      positionObserver?.disconnect();
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
      host.classList.remove("thread-panel");
      host.replaceChildren();
    },
  };
}
