import { applySnapshotDelta, normalizeSnapshot, VIEW_MODES } from "./utils.js";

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

export function readStoredState() {
  try {
    if (typeof localStorage?.getItem !== "function") {
      return {};
    }

    return JSON.parse(localStorage.getItem(STATE_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

export function writeStoredState(nextState) {
  try {
    if (typeof localStorage?.setItem !== "function") {
      return false;
    }

    localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(nextState));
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

const selectSelectedSubtask = createSelector(
  (s) => [s.snapshot?.subtasks, s.selectedTaskId, s.selectedSubtaskId],
  (subtasks, selectedTaskId, selectedSubtaskId) => {
    if (!subtasks || !selectedTaskId || !selectedSubtaskId) return null;
    return subtasks.find(
      (subtask) => subtask.id === selectedSubtaskId && subtask.taskId === selectedTaskId,
    ) ?? null;
  },
);

/**
 * @typedef {object} BoardState
 * @property {"epics"|"tasks"} screen
 * @property {string|null} selectedEpicId
 * @property {object|null} selectedEpic
 * @property {string|null} selectedTaskId
 * @property {object|null} selectedTask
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

/**
 * Compute full derived board state from the internal state, using memoized selectors.
 * @param {object} state
 * @returns {BoardState}
 */
function deriveBoardState(state) {
  const linkedSubtask = state.selectedSubtaskId && !state.selectedTaskId
    ? state.snapshot?.subtasks.find(item => item.id === state.selectedSubtaskId) : null;
  const taskId = state.selectedTaskId || linkedSubtask?.taskId;
  const requestedTask = taskId
    ? state.snapshot?.tasks?.find((task) => task.id === taskId) ?? null
    : null;
  const requestedEpicId = requestedTask?.epicId ?? state.selectedEpicId ?? null;
  const selectedEpic = requestedEpicId
    ? state.snapshot?.epics?.find((epic) => epic.id === requestedEpicId) ?? null
    : null;
  const screen = requestedTask && selectedEpic
    ? "tasks"
    : state.screen === "tasks" && selectedEpic
      ? "tasks"
      : "epics";
  const normalizedSelectedEpicId = selectedEpic?.id ?? null;
  const stateWithScreen = state.screen !== screen || state.selectedEpicId !== normalizedSelectedEpicId || linkedSubtask
    ? { ...state, screen, selectedEpicId: normalizedSelectedEpicId, selectedTaskId: taskId }
    : state;

  const visibleTasks = selectVisibleTasks(stateWithScreen);
  const activeTasks = selectActiveTasks(stateWithScreen);
  const selectedTask = screen === "tasks" && requestedTask?.epicId === selectedEpic?.id ? requestedTask : null;
  const selectedTaskId = selectedTask ? selectedTask.id : null;
  const stateWithTaskSelection = stateWithScreen.selectedTaskId !== selectedTaskId
    ? { ...stateWithScreen, selectedTaskId }
    : stateWithScreen;
  const selectedSubtask = selectedTaskId ? selectSelectedSubtask(stateWithTaskSelection) : null;

  const taskModalOpen = state.taskModalOpen === true;
  const subtaskModalOpen = state.subtaskModalOpen === true && selectedSubtask !== null;

  return {
    screen,
    pane: state.pane,
    focusTaskId: state.snapshot?.tasks.find(t => t.id === state.focusTaskId && t.epicId === selectedEpic?.id)?.id ?? null,
    selectedEpicId: selectedEpic?.id ?? null,
    selectedEpic,
    selectedTaskId,
    selectedTask: selectedTaskId ? selectedTask : null,
    selectedSubtaskId: selectedSubtask?.id ?? null,
    selectedSubtask,
    taskModalOpen,
    subtaskModalOpen,
    search: stateWithScreen.search,
    visibleTasks,
    activeTasks,
    activeTaskGroups: groupByStatus(activeTasks),
    recentlyDoneTasks: selectRecentlyDoneTasks(stateWithScreen),
  };
}

function reconcileBoardState(state) {
  const derived = deriveBoardState(state);
  return {
    screen: derived.screen,
    pane: ["plan", "tools", "archive"].includes(state.pane) ? state.pane : "conversation",
    focusTaskId: derived.focusTaskId,
    selectedEpicId: derived.selectedEpicId,
    search: derived.search,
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
 * @param {object} [options]
 * @param {function} [options.normalizeSnapshot] - Custom normalizer (defaults to utils.normalizeSnapshot)
 * @returns {{
 *   getState: () => object,
 *   setState: (patch: object) => void,
 *   subscribe: (listener: (state: object) => void) => () => void,
 *   getSnapshot: () => object,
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
  const storedState = readStoredState();
  const snapshot = normalizeSnapshot(initialSnapshot);
  const current = snapshot.epics.filter(epic => epic.progress?.phase === "current");
  const lastCurrent = current.find(epic => epic.id === (storedState.lastCurrentEpicId ?? storedState.selectedEpicId));
  const openingEpic = lastCurrent ?? (current.length === 1 ? current[0] : null);
  const search = "";

  /** @type {object} Internal mutable state */
  const state = {
    snapshot,
    screen: openingEpic ? "tasks" : "epics",
    selectedEpicId: openingEpic?.id ?? null,
    lastCurrentEpicId: lastCurrent?.id ?? null,
    focusTaskId: null,
    pane: "conversation",
    search,
    searchQuery: search.trim().toLowerCase(),
    view: VIEW_MODES.includes(storedState.view) ? storedState.view : "kanban",
    selectedTaskId: null,
    selectedSubtaskId: null,
    taskModalOpen: false,
    subtaskModalOpen: false,
    theme: readThemePreference(),
    copyFeedback: null,
    notice: null,
    isMutating: false,
    dragFeedback: null,
    notesPanelOpen: storedState.notesPanelOpen === true,
    taskStatusFilter: readStatusFilter(storedState.taskStatusFilter),
    doneTaskLimit: normalizeDoneReviewLimit(storedState.doneTaskLimit),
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
    return writeStoredState({
      lastCurrentEpicId: state.lastCurrentEpicId,
      screen: state.screen,
      selectedEpicId: state.selectedEpicId,
      search: state.search,
      view: state.view,
      selectedTaskId: state.selectedTaskId,
      notesPanelOpen: state.notesPanelOpen,
      epicStatusFilter: state.epicStatusFilter,
      taskStatusFilter: state.taskStatusFilter,
      doneEpicLimit: state.doneEpicLimit,
      doneTaskLimit: state.doneTaskLimit,
    });
  }

  function syncState(patch = {}) {
    const merged = { ...state, ...patch };
    if (merged.search !== state.search || patch.search !== undefined) {
      merged.searchQuery = normalizeSearch(merged.search).trim().toLowerCase();
    }
    const reconciled = reconcileBoardState(merged);
    const changed =
      state.pane !== reconciled.pane
      || state.focusTaskId !== reconciled.focusTaskId
      || state.screen !== reconciled.screen
      || state.selectedEpicId !== reconciled.selectedEpicId
      || state.search !== reconciled.search
      || state.view !== reconciled.view
      || state.selectedTaskId !== reconciled.selectedTaskId
      || state.selectedSubtaskId !== reconciled.selectedSubtaskId
      || state.taskModalOpen !== reconciled.taskModalOpen
      || state.subtaskModalOpen !== reconciled.subtaskModalOpen
      || state.doneTaskLimit !== reconciled.doneTaskLimit;

    state.pane = reconciled.pane;
    state.focusTaskId = reconciled.focusTaskId;
    state.screen = reconciled.screen;
    if (state.screen === "tasks" && merged.snapshot.epics.find(e => e.id === reconciled.selectedEpicId)?.progress?.phase === "current") {
      state.lastCurrentEpicId = reconciled.selectedEpicId;
    }
    state.selectedEpicId = reconciled.selectedEpicId;
    state.search = reconciled.search;
    state.searchQuery = normalizeSearch(reconciled.search).trim().toLowerCase();
    state.view = reconciled.view;
    state.selectedTaskId = reconciled.selectedTaskId;
    state.selectedSubtaskId = reconciled.selectedSubtaskId;
    state.taskModalOpen = reconciled.taskModalOpen;
    state.subtaskModalOpen = reconciled.subtaskModalOpen;
    state.doneTaskLimit = reconciled.doneTaskLimit;
    if (changed) {
      notify();
    }
    return boardStateMemo.get(state);
  }

  // Reconcile initial state
  syncState();

  return {
    /** Direct reference to internal state (legacy compatibility). */
    store: state,

    /**
     * Get a shallow copy of the current state.
     * @returns {object}
     */
    getState() {
      return { ...state };
    },

    /**
     * Merge a patch into state, notifying subscribers only if a value actually changed.
     * @param {object} patch
     */
    setState(patch) {
      let changed = false;
      for (const key of Object.keys(patch)) {
        if (state[key] !== patch[key]) {
          state[key] = patch[key];
          changed = true;
        }
      }
      if (patch.search !== undefined) {
        state.searchQuery = normalizeSearch(state.search).trim().toLowerCase();
      }
      if (changed) {
        notify();
      }
    },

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
     * Get the current normalized snapshot.
     * @returns {object}
     */
    getSnapshot() {
      return state.snapshot;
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
      state.snapshot = normalizeSnapshot(nextRawSnapshot);
      syncState();
      persist();
      notify();
    },

    applySnapshotDelta(delta) {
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

    /**
     * Notify subscribers (and invalidate the memo). Use after a direct
     * mutation of `model.store` that needs to be reflected in derived state.
     */
    notify,
  };
}
