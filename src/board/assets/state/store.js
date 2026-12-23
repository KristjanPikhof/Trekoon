import { applySnapshotDelta, normalizeSnapshot, VIEW_MODES } from "./utils.js";
import { createVisits } from "./visits.js";

export const THEME_STORAGE_KEY = "trekoon-board-theme";
export const STATE_STORAGE_KEY = "trekoon-board-state";

function normalizeSearch(value) {
  return typeof value === "string" ? value : "";
}

// --- Persistence helpers ---

export const DEFAULT_STATUS_FILTER = { todo: true, blocked: true, in_progress: true, done: false };
export const DEFAULT_DONE_REVIEW_LIMIT = 4;
export const ACTIVE_STATUS_ORDER = ["todo", "in_progress", "blocked"];

function readStatusFilter(raw) {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_STATUS_FILTER };
  return {
    todo: typeof raw.todo === "boolean" ? raw.todo : DEFAULT_STATUS_FILTER.todo,
    blocked: typeof raw.blocked === "boolean" ? raw.blocked : DEFAULT_STATUS_FILTER.blocked,
    in_progress: typeof raw.in_progress === "boolean" ? raw.in_progress : DEFAULT_STATUS_FILTER.in_progress,
    done: typeof raw.done === "boolean" ? raw.done : DEFAULT_STATUS_FILTER.done,
  };
}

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

// --- Memoization helper ---

/**
 * Create a memoized selector that only recomputes when its dependency keys change.
 * @param {(state: object) => any[]} getDeps - Extract dependency values from state
 * @param {(...deps: any[]) => any} compute - Compute derived value from deps
 */
function createSelector(getDeps, compute) {
  let cachedDeps = null;
  let cachedResult = undefined;

  return (state) => {
    const deps = getDeps(state);
    if (cachedDeps !== null && deps.every((dep, i) => dep === cachedDeps[i])) {
      return cachedResult;
    }
    cachedDeps = deps;
    cachedResult = compute(...deps);
    return cachedResult;
  };
}

function compareEpicOverviewOrder(leftEpic, rightEpic) {
  if (leftEpic.createdAt !== rightEpic.createdAt) {
    return rightEpic.createdAt - leftEpic.createdAt;
  }

  return leftEpic.id.localeCompare(rightEpic.id);
}

function compareRecentlyDoneOrder(leftItem, rightItem) {
  if (leftItem.updatedAt !== rightItem.updatedAt) {
    return rightItem.updatedAt - leftItem.updatedAt;
  }

  return leftItem.id.localeCompare(rightItem.id);
}

function normalizeDoneReviewLimit(value) {
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_DONE_REVIEW_LIMIT;
}

function matchesSearch(item, searchQuery) {
  return searchQuery.length === 0 || item.searchText.includes(searchQuery);
}

function groupByStatus(items) {
  return ACTIVE_STATUS_ORDER.map((status) => {
    const statusItems = items.filter((item) => item.status === status);
    return {
      status,
      items: statusItems,
      count: statusItems.length,
    };
  });
}

function createDoneReviewState(items, limit, revealAll = false) {
  const normalizedLimit = normalizeDoneReviewLimit(limit);
  const orderedItems = [...items].sort(compareRecentlyDoneOrder);
  const visibleLimit = revealAll ? orderedItems.length : normalizedLimit;
  const visibleItems = orderedItems.slice(0, visibleLimit);

  return {
    items: visibleItems,
    totalCount: orderedItems.length,
    visibleCount: visibleItems.length,
    hiddenCount: Math.max(orderedItems.length - visibleItems.length, 0),
    limit: normalizedLimit,
    hasMore: orderedItems.length > visibleItems.length,
  };
}

export function orderEpicsNewestFirst(epics) {
  if (!Array.isArray(epics)) {
    return [];
  }

  return [...epics].sort(compareEpicOverviewOrder);
}

// --- Derived state selectors ---

const selectTasksInScope = createSelector(
  (s) => [s.snapshot?.tasks, s.screen, s.selectedEpicId],
  (tasks, screen, selectedEpicId) => {
    if (!tasks) return [];
    return screen === "tasks" && selectedEpicId
      ? tasks.filter((task) => task.epicId === selectedEpicId)
      : tasks;
  },
);

const selectVisibleTasks = createSelector(
  (s) => [selectTasksInScope(s), s.searchQuery, s.taskStatusFilter],
  (tasksInScope, searchQuery, taskStatusFilter) => {
    const filtered = tasksInScope.filter((task) => {
      const matches = matchesSearch(task, searchQuery);
      if (searchQuery.length > 0) {
        return matches;
      }
      return taskStatusFilter[task.status] && matches;
    });
    return filtered;
  },
);

const selectActiveTasks = createSelector(
  (s) => [selectTasksInScope(s), s.searchQuery],
  (tasksInScope, searchQuery) => tasksInScope.filter((task) => task.status !== "done" && matchesSearch(task, searchQuery)),
);

const selectRecentlyDoneTasks = createSelector(
  (s) => [selectTasksInScope(s), s.searchQuery, s.doneTaskLimit],
  (tasksInScope, searchQuery, doneTaskLimit) => createDoneReviewState(
    tasksInScope.filter((task) => task.status === "done" && matchesSearch(task, searchQuery)),
    doneTaskLimit,
    searchQuery.length > 0,
  ),
);

/**
 * @typedef {object} BoardState
 * @property {"epics"|"tasks"} screen
 * @property {string|null} selectedEpicId
 * @property {object|null} selectedEpic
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
 * @property {object[]} visibleTasks
 * @property {object[]} activeTasks
 * @property {{status: string, items: object[], count: number}[]} activeTaskGroups
 * @property {{items: object[], totalCount: number, visibleCount: number, hiddenCount: number, limit: number, hasMore: boolean}} recentlyDoneTasks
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
  const linkedSubtask = state.selectedSubtaskId
    ? state.snapshot.subtasks.find(item => item.id === state.selectedSubtaskId) : null;
  const taskId = state.selectedTaskId || linkedSubtask?.taskId;
  const requestedTask = taskId ? state.snapshot.tasks.find(task => task.id === taskId) : null;
  const focused = state.focusTaskId ? state.snapshot.tasks.find(task => task.id === state.focusTaskId) : null;
  // A child-only link can infer its parent. An explicit parent must match.
  const epicId = state.selectedEpicId ?? requestedTask?.epicId ?? focused?.epicId;
  const selectedEpic = state.snapshot.epics.find(epic => epic.id === epicId) ?? null;
  const screen = selectedEpic && (state.screen === "tasks" || requestedTask) ? "tasks" : "epics";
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
  const activeTasks = selectActiveTasks(state);
  return {
    ...resolveSelection(state),
    changedTaskIds: state.changedTaskIds,
    visitSince: state.visitSince,
    firstVisit: state.firstVisit,
    visitCompleted: state.visitCompleted,
    visitTotal: state.visitTotal,
    view: state.view,
    search: state.search,
    visibleTasks: selectVisibleTasks(state),
    activeTasks,
    activeTaskGroups: groupByStatus(activeTasks),
    recentlyDoneTasks: selectRecentlyDoneTasks(state),
  };
}

function selectionProblem(requested, resolved) {
  if (requested.selectedEpicId && !resolved.selectedEpicId) return "This epic is unavailable. Choose another epic.";
  if (requested.selectedSubtaskId && !resolved.selectedSubtaskId) return "This subtask is missing or belongs to another task or epic.";
  if (requested.selectedTaskId && !resolved.selectedTaskId) return "This task is missing or belongs to another epic.";
  if (requested.focusTaskId && !resolved.focusTaskId) return "The linked task is unavailable in this epic.";
  if (requested.selectedRevision != null && !resolved.selectedRevision && resolved.selectedTaskId) return "This submission is unavailable.";
  return null;
}

function reconcileBoardState(state) {
  const derived = resolveSelection(state);
  return {
    screen: derived.screen,
    pane: derived.screen === "epics"
      ? (state.pane === "archive" ? "archive" : "conversation")
      : (["plan", "conversation"].includes(state.pane) ? state.pane : "tools"),
    focusTaskId: derived.focusTaskId,
    selectedRevision: derived.selectedRevision,
    selectedEpicId: derived.selectedEpicId,
    search: state.search,
    view: VIEW_MODES.includes(state.view) ? state.view : "kanban",
    selectedTaskId: derived.selectedTaskId,
    selectedSubtaskId: derived.selectedSubtaskId,
    taskModalOpen: derived.taskModalOpen,
    subtaskModalOpen: derived.subtaskModalOpen,
    doneTaskLimit: normalizeDoneReviewLimit(state.doneTaskLimit),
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
  const visits = createVisits(storedState?.visits);
  // syncUrlHash restores explicit links. Do not visit the default epic on the way there.
  const openingEpic = globalThis.window?.location?.hash?.length > 1 ? null
    : orderEpicsNewestFirst(snapshot.epics).find(epic => epic.progress?.phase === "current");
  const contexts = new Map();
  const preferences = new Map(Object.entries(storedState?.byEpic ?? {}));

  function epicContext(id) {
    return contexts.get(id) ?? {
      search: "",
      view: "kanban",
      taskStatusFilter: readStatusFilter(preferences.get(id)?.taskStatusFilter),
      doneTaskLimit: normalizeDoneReviewLimit(preferences.get(id)?.doneTaskLimit),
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
        taskStatusFilter: state.taskStatusFilter,
        doneTaskLimit: state.doneTaskLimit,
      });
    }
    return writeStoredState({ byEpic: Object.fromEntries(preferences), visits: visits.serialize() }, storageKey);
  }

  function syncState(patch = {}) {
    const merged = { ...state, ...patch };
    const reconciled = reconcileBoardState(merged);
    const previousEpic = state.screen === "tasks" ? state.selectedEpicId : null;
    const nextEpic = reconciled.screen === "tasks" ? reconciled.selectedEpicId : null;
    visits.update(state, nextEpic);
    if (previousEpic !== nextEpic) {
      if (previousEpic) {
        const { search, view, taskStatusFilter, doneTaskLimit } = state;
        contexts.set(previousEpic, { search, view, taskStatusFilter, doneTaskLimit });
      }
      state.notesPanelOpen = false;
      if (!nextEpic && !("search" in patch)) reconciled.search = "";
      if (nextEpic) {
        // Explicit URL fields win over the context from a previous visit.
        const context = epicContext(nextEpic);
        reconciled.search = patch.search ?? context.search;
        reconciled.view = patch.view === undefined ? context.view : reconciled.view;
        reconciled.doneTaskLimit = patch.doneTaskLimit === undefined ? context.doneTaskLimit : reconciled.doneTaskLimit;
        state.taskStatusFilter = context.taskStatusFilter;
      }
    }

    const problem = selectionProblem(merged, reconciled);
    if (problem) {
      if (!nextEpic) reconciled.search = "";
      reconciled.notice = { type: "warning", code: "invalid_link", title: "Link unavailable", message: problem };
    } else if (state.notice?.code === "invalid_link" && ("selectedEpicId" in patch || "selectedTaskId" in patch)) {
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

  return {
    /** Live state used by rendering, URL history and the mutation queue. */
    store: state,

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
      state.snapshot = normalizeSnapshot(nextRawSnapshot);
      syncState();
      persist();
      notify();
    },

    applySnapshotDelta(delta) {
      if (delta?.repositoryId && delta.repositoryId !== snapshot.repositoryId) return;
      state.snapshot = normalizeSnapshot(applySnapshotDelta(state.snapshot, delta));
      syncState();
      persist();
      notify();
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
