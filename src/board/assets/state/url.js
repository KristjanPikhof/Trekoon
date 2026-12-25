/**
 * URL hash synchronization for board state.
 *
 * Serializes epic, task, search, and view into the URL hash so that
 * browser back/forward and refresh preserve board navigation.
 * The theme stays in localStorage. The server authenticates the board with a cookie.
 */

const DEFAULT_VIEW = "kanban";

function toHistoryState(state) {
  // The list has one history entry, independent of any previous epic still in memory.
  if (state.screen === "ideas") return { screen: "ideas", idea: state.selectedIdeaId };
  return {
    task: state.selectedTaskId || null,
    subtask: state.selectedSubtaskId || null,
    revision: state.selectedRevision || null,
    screen: state.screen || "epics",
    selectedEpicId: state.selectedEpicId || null,
    view: state.view || DEFAULT_VIEW,
    pane: state.pane || "conversation",
    focusTaskId: state.focusTaskId || null,
  };
}

function shouldPushHistoryEntry(previousState, nextState) {
  if (!previousState) {
    return false;
  }

  return previousState.selectedEpicId !== nextState.selectedEpicId
    || previousState.idea !== nextState.idea
    || previousState.task !== nextState.task
    || previousState.subtask !== nextState.subtask
    || previousState.revision !== nextState.revision
    || previousState.screen !== nextState.screen
    || previousState.view !== nextState.view
    || previousState.pane !== nextState.pane
    || previousState.focusTaskId !== nextState.focusTaskId;
}

/**
 * Serialize board-relevant state fields into a URL hash string.
 * Omits default values to keep the URL clean.
 *
 * @param {object} state
 * @param {string|null} state.selectedEpicId
 * @param {string|null} state.selectedTaskId
 * @param {string} state.screen
 * @param {string} state.search
 * @param {string} state.view
 * @returns {string} Hash string without leading '#'
 */
export function stateToHash(state) {
  const params = new URLSearchParams();

  if (state.screen === "ideas") {
    params.set("screen", "ideas");
    if (state.ideaModalOpen && state.selectedIdeaId) params.set("idea", state.selectedIdeaId);
    if (state.ideaStatus && state.ideaStatus !== "open") params.set("status", state.ideaStatus);
    if (state.search?.trim()) params.set("search", state.search);
    return params.toString();
  }

  if (state.selectedEpicId) {
    params.set("epic", state.selectedEpicId);
  }
  if (state.focusTaskId) params.set("focus", state.focusTaskId);
  if (state.pane === "tools" && state.focusTaskId) params.set("pane", "tools");
  if (state.pane === "archive") params.set("pane", "archive");
  if (state.pane === "plan") params.set("pane", "overview");
  if (state.pane === "conversation" && state.screen === "tasks") params.set("pane", "activity");
  if (state.selectedTaskId) {
    params.set("task", state.selectedTaskId);
    if (state.selectedRevision) params.set("revision", String(state.selectedRevision));
  }
  if (state.selectedSubtaskId) {
    params.set("subtask", state.selectedSubtaskId);
  }
  if (state.screen === "epics" && state.pane !== "archive") {
    params.set("screen", "epics");
  }
  if (state.search && state.search.trim().length > 0) {
    params.set("search", state.search);
  }
  if (state.activitySearch?.trim()) params.set("activitySearch", state.activitySearch);
  if (state.screen !== "epics" && state.view && state.view !== DEFAULT_VIEW) {
    params.set("view", state.view);
  }

  return params.toString();
}

/**
 * Parse a URL hash string back into state fields.
 *
 * @param {string} hash - Hash string (with or without leading '#')
 * @returns {{ selectedEpicId: string|null, selectedTaskId: string|null, search: string, view: string, screen: string }}
 */
export function hashToState(hash) {
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);

  const epicId = params.get("epic") || null;
  const taskId = params.get("task") || null;
  const subtaskId = params.get("subtask") || null;
  const screenParam = params.get("screen");
  const search = params.get("search") || "";
  const ideaId = params.get("idea") || null;
  if (screenParam === "ideas" || (ideaId && !screenParam && !epicId && !taskId && !subtaskId)) {
    return {
      screen: "ideas", ideaStatus: params.get("status") || "open", search,
      selectedTaskId: null, selectedSubtaskId: null, focusTaskId: null, selectedRevision: null,
      selectedIdeaId: ideaId, ideaModalOpen: Boolean(ideaId),
    };
  }
  const view = params.get("view") || DEFAULT_VIEW;
  const focusTaskId = params.get("focus") || null;
  const requestedPane = params.get("pane");
  const screen = requestedPane === "archive" || screenParam === "epics"
    ? "epics"
    : epicId || taskId || subtaskId || focusTaskId || screenParam === "tasks" ? "tasks" : "epics";
  let pane = screen === "tasks" ? "tools" : "conversation";
  if (requestedPane === "archive") pane = "archive";
  else if (requestedPane === "overview" || requestedPane === "plan") pane = "plan";
  else if (requestedPane === "activity" || requestedPane === "conversation" || (!requestedPane && focusTaskId)) pane = "conversation";

  // Deep-linking with task=/subtask= must open the corresponding modals so the
  // booted page actually renders the deep-linked dialog instead of just
  // selecting a row in the workspace.
  return {
    selectedEpicId: epicId,
    pane,
    focusTaskId,
    selectedRevision: params.has("revision") ? Number(params.get("revision")) : null,
    selectedTaskId: taskId,
    selectedSubtaskId: subtaskId,
    taskModalOpen: Boolean(taskId || subtaskId),
    subtaskModalOpen: Boolean(subtaskId),
    search,
    activitySearch: params.get("activitySearch") || "",
    view,
    screen,
  };
}

/**
 * Set up bidirectional URL hash synchronization with a store.
 *
 * - On store changes, pushes history for major navigation changes and replaces
 *   the current entry for search edits.
 * - On popstate (browser back/forward), reads the hash and updates store state.
 *
 * @param {object} store - Observable store from createStore
 * @param {object} [options]
 * @param {() => void} [options.onRestore] - Callback after URL-driven state restore
 * @returns {() => void} Cleanup function that removes event listeners and unsubscribes
 */
export function syncUrlHash(store, options = {}) {
  const { beforeRestore, onRestore } = options;
  let isApplyingLocation = false;
  let lastSerializedState = "";
  let lastHistoryState = toHistoryState(store.store);

  function serializeCurrentState() {
    return stateToHash(store.store);
  }

  function buildUrl(hash) {
    const { pathname, search } = window.location;
    return `${pathname}${search}${hash.length > 0 ? `#${hash}` : ""}`;
  }

  function applyLocation(hash, mode) {
    const nextUrl = buildUrl(hash);
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    lastSerializedState = hash;
    if (nextUrl === currentUrl) {
      return;
    }

    if (mode === "push") {
      window.history.pushState({ boardHash: hash }, "", nextUrl);
      return;
    }

    window.history.replaceState({ ...window.history.state, boardHash: hash }, "", nextUrl);
  }

  function restoreFromLocation() {
    beforeRestore?.();
    isApplyingLocation = true;
    const urlState = hashToState(window.location.hash);
    if (urlState.selectedIdeaId && urlState.ideaStatus === "open") {
      urlState.ideaStatus = store.getIdeaById?.(urlState.selectedIdeaId)?.status || "open";
    }
    const restoredState = store.syncState(urlState);
    store.persist();
    const restoredHash = stateToHash({ ...store.store, ...restoredState });
    applyLocation(restoredHash, "replace");
    lastSerializedState = restoredHash;
    lastHistoryState = toHistoryState(store.store);
    isApplyingLocation = false;
    onRestore?.();
  }

  // Restore state from current URL hash on init
  if (window.location.hash.length > 1) {
    restoreFromLocation();
  } else {
    applyLocation(serializeCurrentState(), "replace");
    store.persist();
  }

  // Store → URL: update hash when state changes
  const unsubscribe = store.subscribe(() => {
    if (isApplyingLocation) {
      return;
    }

    const hash = serializeCurrentState();
    if (hash !== lastSerializedState) {
      const nextHistoryState = toHistoryState(store.store);
      const mode = shouldPushHistoryEntry(lastHistoryState, nextHistoryState) ? "push" : "replace";
      applyLocation(hash, mode);
      lastHistoryState = nextHistoryState;
    }
  });

  // URL → Store: respond to browser back/forward
  function onPopState() {
    restoreFromLocation();
  }

  window.addEventListener("popstate", onPopState);

  return () => {
    unsubscribe();
    window.removeEventListener("popstate", onPopState);
  };
}
