import { boardOptions, groupTasks } from "./task-groups.js";
import { applySnapshotDelta, IDEA_STATUSES, mergeRecordsById, normalizeSnapshot, VIEW_MODES } from "./utils.js";
import { createVisits } from "./visits.js";

export const THEME_STORAGE_KEY = "trekoon-board-theme";
export const STATE_STORAGE_KEY = "trekoon-board-state";

function normalizeSearch(value) {
  return typeof value === "string" ? value : "";
}

// --- Persistence helpers ---

export function readStoredState(key = STATE_STORAGE_KEY) {
  try {
    if (typeof localStorage?.getItem !== "function") {
      return {};
    }

    return JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

export function writeStoredState(nextState, key = STATE_STORAGE_KEY) {
  try {
    if (typeof localStorage?.setItem !== "function") {
      return false;
    }

    localStorage.setItem(key, JSON.stringify(nextState));
    return true;
  } catch {
    return false;
  }
}

export function readThemePreference() {
  try {
    if (typeof localStorage?.getItem !== "function") {
      return "dark";
    }

    const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    if (storedTheme === "light" || storedTheme === "dark") return storedTheme;
    return globalThis.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage?.setItem?.(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage failures so board rendering remains usable.
  }

  const themeColor = theme === "light" ? "#f4f6fb" : "#0b0d12";
  const themeColorMeta = document.querySelector('meta[name="theme-color"][data-board-theme-color="active"]');
  if (themeColorMeta instanceof HTMLMetaElement) {
    themeColorMeta.setAttribute("content", themeColor);
  }
}

function compareEpicOverviewOrder(leftEpic, rightEpic) {
  if (leftEpic.createdAt !== rightEpic.createdAt) {
    return rightEpic.createdAt - leftEpic.createdAt;
  }

  return leftEpic.id.localeCompare(rightEpic.id);
}

export function orderEpicsNewestFirst(epics) {
  if (!Array.isArray(epics)) {
    return [];
  }

  return [...epics].sort(compareEpicOverviewOrder);
}

/**
 * @typedef {object} BoardState
 * @property {"epics"|"tasks"|"ideas"} screen
 * @property {string|null} selectedEpicId
 * @property {string|null} lastOpenedEpicId
 * @property {object|null} selectedEpic
 * @property {object|null} selectedIdea
 * @property {string|null} selectedIdeaId
 * @property {Set<string>} selectedIdeaIds
 * @property {object[]} visibleIdeas
 * @property {"open"|"planned"|"archived"} ideaStatus
 * @property {boolean} ideaModalOpen
 * @property {object|null} ideaThread
 * @property {string|null} ideaThreadError
 * @property {Set<string>} changedTaskIds
 * @property {number|null} visitSince
 * @property {boolean} firstVisit
 * @property {string|null} selectedTaskId
 * @property {object|null} selectedTask
 * @property {number|null} selectedRevision
 * @property {string|null} selectedSubtaskId
 * @property {object|null} selectedSubtask
 * @property {boolean} taskModalOpen
 * @property {boolean} subtaskModalOpen
 * @property {string} search
 * @property {string} searchQuery
 * @property {string} activitySearch
 * @property {object[]} visibleTasks
 * @property {object[]} taskGroups
 * @property {number} hiddenFinished
 */

/**
 * Create a memoizer for deriveBoardState that returns the same reference until
 * invalidate() is called.
 * Designed to be invalidated by the store's notify().
 * @param {(state: object) => BoardState} compute
 */
function createBoardStateMemo(compute) {
  let cachedState = null;
  let cachedResult = null;
  let dirty = true;

  function get(state) {
    if (!dirty && cachedState === state) {
      return cachedResult;
    }
    cachedState = state;
    cachedResult = compute(state);
    dirty = false;
    return cachedResult;
  }

  function invalidate() {
    dirty = true;
  }

  return { get, invalidate };
}

function resolveSelection(state) {
  const selectedIdea = state.ideaModalOpen === true && state.selectedIdeaId
    ? state.snapshot.ideas.find(idea => idea.id === state.selectedIdeaId) ?? null : null;
  const linkedSubtask = state.selectedSubtaskId
    ? state.snapshot.subtasks.find(item => item.id === state.selectedSubtaskId) : null;
  const taskId = state.selectedTaskId || linkedSubtask?.taskId;
  const requestedTask = taskId ? state.snapshot.tasks.find(task => task.id === taskId) : null;
  const focused = state.focusTaskId ? state.snapshot.tasks.find(task => task.id === state.focusTaskId) : null;
  // A child-only link can infer its parent. An explicit parent must match.
  const epicId = state.selectedEpicId ?? requestedTask?.epicId ?? focused?.epicId;
  const selectedEpic = state.snapshot.epics.find(epic => epic.id === epicId) ?? null;
  const screen = state.screen === "ideas" ? "ideas"
    : selectedEpic && (state.screen === "tasks" || requestedTask) ? "tasks" : "epics";
  const selectedTask = requestedTask && requestedTask.epicId === selectedEpic?.id
    && (!state.selectedSubtaskId || linkedSubtask?.taskId === taskId) ? requestedTask : null;
  const selectedTaskId = selectedTask?.id ?? null;
  const selectedSubtask = selectedTask ? linkedSubtask : null;
  const taskModalOpen = state.taskModalOpen === true && selectedTask !== null;
  const subtaskModalOpen = taskModalOpen && state.subtaskModalOpen === true && Boolean(selectedSubtask);
  const revision = state.selectedRevision;
  const selectedRevision = selectedTask && Number.isSafeInteger(revision) && revision > 0
    && selectedEpic.pilot?.tasks.find(task => task.id === selectedTask.id)?.submissionNumber >= revision
    ? revision : null;

  return {
    screen,
    selectedIdea,
    selectedIdeaId: selectedIdea?.id ?? null,
    ideaModalOpen: selectedIdea !== null,
    pane: state.pane,
    focusTaskId: focused && focused.epicId === selectedEpic?.id ? focused.id : null,
    selectedRevision,
    selectedEpicId: selectedEpic?.id ?? null,
    selectedEpic,
    selectedTaskId,
    selectedTask,
    selectedSubtaskId: selectedSubtask?.id ?? null,
    selectedSubtask,
    taskModalOpen,
    subtaskModalOpen,
  };
}

function deriveBoardState(state) {
  const selection = resolveSelection(state);
  const { taskGroups, hiddenFinished } = groupTasks(state, selection.screen === "ideas" ? null : selection.selectedEpic);
  const { ideaStatus, searchQuery } = state;
  const visibleIdeas = selection.screen === "ideas" ? state.snapshot.ideas.filter(idea => {
    if (idea.status !== ideaStatus) return false;
    return !searchQuery || [idea.title, idea.descriptionPreview, idea.id].some(value => value?.toLowerCase().includes(searchQuery));
  }) : [];
  return {
    ...selection,
    lastOpenedEpicId: state.lastOpenedEpicId,
    ideaStatus,
    visibleIdeas,
    searchQuery,
    selectedIdeaIds: state.selectedIdeaIds,
    ideaThread: state.ideaThread,
    ideaThreadError: state.ideaThreadError,
    changedTaskIds: state.changedTaskIds,
    visitSince: state.visitSince,
    firstVisit: state.firstVisit,
    visitCompleted: state.visitCompleted,
    visitTotal: state.visitTotal,
    view: state.view,
    search: state.search,
    activitySearch: state.activitySearch,
    taskGroups,
    hiddenFinished,
    visibleTasks: taskGroups.flatMap(group => group.collapsed ? [] : group.items.map(item => item.task)),
  };
}

function selectionProblem(requested, resolved) {
  if (resolved.screen === "ideas") {
    return requested.selectedIdeaId && !resolved.selectedIdeaId ? "This idea is unavailable. Choose another idea." : null;
  }
  if (requested.selectedEpicId && !resolved.selectedEpicId) return "This epic is unavailable. Choose another epic.";
  if (requested.selectedSubtaskId && !resolved.selectedSubtaskId) return "This subtask is missing or belongs to another task or epic.";
  if (requested.selectedTaskId && !resolved.selectedTaskId) return "This task is missing or belongs to another epic.";
  if (requested.focusTaskId && !resolved.focusTaskId) return "The linked task is unavailable in this epic.";
  if (requested.selectedRevision != null && !resolved.selectedRevision && resolved.selectedTaskId) return "This submission is unavailable.";
  return null;
}

function reconcileBoardState(state) {
  const derived = resolveSelection(state);
  const idea = derived.selectedIdea;
  return {
    ideaStatus: derived.screen === "ideas" && Object.hasOwn(IDEA_STATUSES, state.ideaStatus) ? state.ideaStatus : "open",
    selectedIdeaIds: state.selectedIdeaIds,
    selectedIdeaId: derived.selectedIdeaId,
    ideaModalOpen: derived.ideaModalOpen,
    ideaThread: idea && state.ideaThread?.id === idea.id && state.ideaThread.revision === idea.revision ? state.ideaThread : null,
    ideaThreadError: idea ? state.ideaThreadError : null,
    screen: derived.screen,
    pane: derived.screen !== "tasks"
      ? (derived.screen === "epics" && state.pane === "archive" ? "archive" : "conversation")
      : (["plan", "conversation"].includes(state.pane) ? state.pane : "tools"),
    focusTaskId: derived.focusTaskId,
    selectedRevision: derived.selectedRevision,
    selectedEpicId: derived.selectedEpicId,
    search: state.search,
    activitySearch: derived.screen === "tasks" ? state.activitySearch : "",
    view: VIEW_MODES.includes(state.view) ? state.view : "kanban",
    selectedTaskId: derived.selectedTaskId,
    selectedSubtaskId: derived.selectedSubtaskId,
    taskModalOpen: derived.taskModalOpen,
    subtaskModalOpen: derived.subtaskModalOpen,
    boardOptions: state.boardOptions,
    move: state.move,
  };
}

/**
 * Create an observable store with memoized derived state.
 *
 * @param {object} initialSnapshot - Raw board snapshot from server
 * @returns {{
 *   subscribe: (listener: (state: object) => void) => () => void,
 *   getBoardState: () => BoardState,
 *   getTaskById: (id: string) => object|null,
 *   getSubtaskById: (id: string) => object|null,
 *   replaceSnapshot: (rawSnapshot: object) => void,
 *   store: object,
 *   persist: () => void,
 *   syncState: (patch?: object) => BoardState,
 * }}
 */
export function createStore(initialSnapshot) {
  const snapshot = normalizeSnapshot(initialSnapshot);
  const storageKey = snapshot.repositoryId ? STATE_STORAGE_KEY + ":" + snapshot.repositoryId : STATE_STORAGE_KEY;
  const storedState = readStoredState(storageKey);
  const savedSidebar = storedState?.sidebar;
  const sidebar = {
    side: savedSidebar?.side === "right" ? "right" : "left",
    width: Number.isSafeInteger(savedSidebar?.width) && savedSidebar.width > 0 ? savedSidebar.width : null,
  };
  const visits = createVisits(storedState?.visits);
  // syncUrlHash restores explicit links. Do not visit the default epic on the way there.
  const openingEpic = globalThis.window?.location?.hash?.length > 1 ? null
    : orderEpicsNewestFirst(snapshot.epics).find(epic => !epic.archived && epic.progress?.phase === "current");
  const contexts = new Map();
  const preferences = new Map(Object.entries(storedState?.byEpic ?? {}));

  function epicContext(id) {
    return contexts.get(id) ?? {
      search: "",
      activitySearch: "",
      view: "kanban",
      boardOptions: boardOptions(preferences.get(id)?.boardOptions),
    };
  }

  /** @type {object} Internal mutable state */
  const state = {
    snapshot,
    screen: openingEpic ? "tasks" : "epics",
    selectedEpicId: openingEpic?.id ?? null,
    focusTaskId: null,
    pane: openingEpic ? "tools" : "conversation",
    searchQuery: "",
    ...epicContext(openingEpic?.id),
    selectedRevision: null,
    ideaStatus: "open",
    selectedIdeaIds: new Set(),
    selectedIdeaId: null,
    ideaModalOpen: false,
    ideaThread: null,
    ideaThreadError: null,
    selectedTaskId: null,
    selectedSubtaskId: null,
    taskModalOpen: false,
    subtaskModalOpen: false,
    theme: readThemePreference(),
    copyFeedback: null,
    notice: null,
    isMutating: false,
    dragFeedback: null,
    notesPanelOpen: false,
    move: null,
  };

  /** @type {Set<(state: object) => void>} */
  const listeners = new Set();

  const boardStateMemo = createBoardStateMemo(deriveBoardState);

  // Direct `model.store` mutations must manually invalidate this memo before
  // rerendering. Current direct-mutation fields: snapshot, notice, isMutating,
  // dragFeedback.
  function notify() {
    boardStateMemo.invalidate();
    for (const listener of listeners) {
      listener(state);
    }
  }

  function persist() {
    if (state.screen === "tasks") {
      preferences.set(state.selectedEpicId, {
        boardOptions: state.move?.prior?.boardOptions ?? state.boardOptions,
      });
    }
    return writeStoredState({ sidebar, byEpic: Object.fromEntries(preferences), visits: visits.serialize() }, storageKey);
  }

  function syncState(patch = {}) {
    const merged = { ...state, ...patch };
    if (state.screen === "ideas" && merged.screen !== "ideas") {
      merged.ideaModalOpen = false;
      merged.selectedIdeaIds = new Set();
    }
    const reconciled = reconcileBoardState(merged);
    const previousEpic = state.screen === "tasks" ? state.selectedEpicId : null;
    const nextEpic = reconciled.screen === "tasks" ? reconciled.selectedEpicId : null;
    // Back can restore a directory URL from before the latest epic was opened.
    const lastOpened = nextEpic ?? state.lastOpenedEpicId ?? reconciled.selectedEpicId;
    reconciled.lastOpenedEpicId = lastOpened && state.snapshot.epics.some(epic => epic.id === lastOpened)
      ? lastOpened : null;
    visits.update(state, nextEpic);
    if (state.screen !== reconciled.screen && !nextEpic && !("search" in patch)) reconciled.search = "";
    if (previousEpic !== nextEpic) {
      if (previousEpic) {
        const { search, view, boardOptions } = state.move?.prior ?? state;
        contexts.set(previousEpic, { search, activitySearch: state.activitySearch, view, boardOptions });
      }
      reconciled.move = null;
      state.notesPanelOpen = false;
      if (nextEpic) {
        // Explicit URL fields win over the context from a previous visit.
        const context = epicContext(nextEpic);
        reconciled.search = patch.search ?? context.search;
        reconciled.activitySearch = patch.activitySearch ?? context.activitySearch;
        reconciled.view = patch.view === undefined ? context.view : reconciled.view;
        reconciled.boardOptions = context.boardOptions;
      }
    }

    if (reconciled.move && !state.snapshot.tasks.some(task => task.id === reconciled.move.id)) {
      Object.assign(reconciled, reconciled.move.prior, { move: null });
    }

    const problem = selectionProblem(merged, reconciled);
    if (problem) {
      if (!nextEpic && reconciled.screen !== "ideas") reconciled.search = "";
      reconciled.notice = { type: "warning", code: "invalid_link", title: "Link unavailable", message: problem };
    } else if (state.notice?.code === "invalid_link" && ("selectedEpicId" in patch || "selectedTaskId" in patch || "selectedIdeaId" in patch)) {
      reconciled.notice = null;
    }

    const changed = Object.keys(reconciled).some(key => reconciled[key] !== state[key]);
    Object.assign(state, reconciled);
    state.searchQuery = normalizeSearch(state.search).trim().toLowerCase();
    if (changed) {
      notify();
    }
    return boardStateMemo.get(state);
  }

  // Reconcile initial state
  syncState();

  function setSnapshot(next) {
    state.snapshot = normalizeSnapshot({ ...next, repositoryId: snapshot.repositoryId }, state.snapshot);
    if (state.selectedIdeaIds.size) {
      const open = new Set(state.snapshot.ideas.filter(idea => idea.status === "open").map(idea => idea.id));
      const remaining = new Set([...state.selectedIdeaIds].filter(id => open.has(id)));
      const removed = state.selectedIdeaIds.size - remaining.size;
      if (removed) {
        state.selectedIdeaIds = remaining;
        state.notice = { type: "warning", message: `Removed ${removed} idea${removed === 1 ? "" : "s"} that ${removed === 1 ? "is" : "are"} no longer open from your selection.` };
      }
    }
    syncState();
    persist();
    notify();
  }

  return {
    /** Live state used by rendering, URL history and the mutation queue. */
    store: state,
    /** Layout belongs to this browser and repository, outside navigation history. */
    sidebar,

    /**
     * Register a listener that fires on state changes.
     * @param {(state: object) => void} listener
     * @returns {() => void} Unsubscribe function
     */
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * Get the full derived board state (memoized).
     * @returns {BoardState}
     */
    getBoardState() {
      return boardStateMemo.get(state);
    },

    getIdeaById(ideaId) {
      return state.snapshot.ideas.find(idea => idea.id === ideaId) ?? null;
    },

    /**
     * Find a task by ID in the current snapshot.
     * @param {string} taskId
     * @returns {object|null}
     */
    getTaskById(taskId) {
      return state.snapshot.tasks.find((task) => task.id === taskId) ?? null;
    },

    /**
     * Find a subtask by ID in the current snapshot.
     * @param {string} subtaskId
     * @returns {object|null}
     */
    getSubtaskById(subtaskId) {
      return state.snapshot.subtasks.find((subtask) => subtask.id === subtaskId) ?? null;
    },

    /**
     * Replace the snapshot with a new one (e.g. after server response).
     * @param {object} nextRawSnapshot
     */
    replaceSnapshot(nextRawSnapshot) {
      if (nextRawSnapshot.repositoryId && nextRawSnapshot.repositoryId !== snapshot.repositoryId) return;
      // A reconnect is also a chance to retry a failed discussion read.
      state.ideaThreadError = null;
      // Ideas are never deleted, so merge them and let older rows lose to newer ones.
      const ideas = Array.isArray(nextRawSnapshot.ideas) ? nextRawSnapshot.ideas : [];
      setSnapshot({ ...nextRawSnapshot, ideas: mergeRecordsById(state.snapshot.ideas, ideas) });
    },

    applySnapshotDelta(delta) {
      if (delta?.repositoryId && delta.repositoryId !== snapshot.repositoryId) return;
      setSnapshot(applySnapshotDelta(state.snapshot, delta));
    },

    /** Persist navigational state to localStorage. */
    persist,

    /**
     * Reconcile state with a patch and return derived board state.
     * @param {object} [patch]
     * @returns {BoardState}
     */
    syncState,

    /**
     * Invalidate the memoized board state. Call after a direct mutation of
     * `model.store` that didn't go through `syncState`/`notify`,
     * before triggering a rerender, so `getBoardState()` recomputes.
     */
    invalidateBoardStateMemo() {
      boardStateMemo.invalidate();
    },

  };
}
