import { applySnapshotDelta, normalizeSnapshot, STATUS_ORDER, VIEW_MODES } from "./utils.js";

export const THEME_STORAGE_KEY = "trekoon-board-theme";
export const STATE_STORAGE_KEY = "trekoon-board-state";

function normalizeSearch(value) {
  return typeof value === "string" ? value : "";
}

// --- Persistence helpers ---

export const DEFAULT_STATUS_FILTER = { todo: true, blocked: true, in_progress: true, done: false };
export const DEFAULT_DONE_REVIEW_LIMIT = 4;
const ACTIVE_STATUS_ORDER = STATUS_ORDER.filter((status) => status !== "done");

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

/** Recently-done epics stay visible for 24h even when the "done" filter is off. */
const DONE_GRACE_PERIOD_MS = 86400000;
/**
 * Bucket Date.now() into hour-aligned chunks so the memoized epic selector
 * re-evaluates the 24h grace cutoff at most once per hour on a long-open page.
 */
const GRACE_BUCKET_MS = 3600000;

const selectVisibleEpics = createSelector(
  (s) => [
    s.snapshot?.epics,
    s.searchQuery,
    s.epicStatusFilter,
    Math.floor(Date.now() / GRACE_BUCKET_MS),
  ],
  (epics, searchQuery, epicStatusFilter) => {
    if (!epics) return [];
    const now = Date.now();
    const filtered = epics.filter((epic) => {
      const matches = matchesSearch(epic, searchQuery);
      if (searchQuery.length > 0) {
        return matches;
      }
      if (epic.status === "done") {
        if (!epicStatusFilter.done && (now - epic.updatedAt) > DONE_GRACE_PERIOD_MS) return false;
      } else if (!epicStatusFilter[epic.status]) {
        return false;
      }
      return matches;
    });
    return orderEpicsNewestFirst(filtered);
  },
);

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

const selectActiveEpics = createSelector(
  (s) => [s.snapshot?.epics, s.searchQuery],
  (epics, searchQuery) => {
    if (!epics) return [];
    return orderEpicsNewestFirst(epics.filter((epic) => epic.status !== "done" && matchesSearch(epic, searchQuery)));
  },
);

const selectRecentlyDoneEpics = createSelector(
  (s) => [s.snapshot?.epics, s.searchQuery, s.doneEpicLimit],
  (epics, searchQuery, doneEpicLimit) => {
    if (!epics) return createDoneReviewState([], doneEpicLimit);
    return createDoneReviewState(
      epics.filter((epic) => epic.status === "done" && matchesSearch(epic, searchQuery)),
      doneEpicLimit,
      searchQuery.length > 0,
    );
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

const selectSelectedEpic = createSelector(
  (s) => [s.snapshot?.epics, s.selectedEpicId],
  (epics, selectedEpicId) => {
    if (!epics || !selectedEpicId) return null;
    return epics.find((epic) => epic.id === selectedEpicId) ?? null;
  },
);

const selectSelectedTask = createSelector(
  (s) => [s.screen, selectVisibleTasks(s), selectTasksInScope(s), s.selectedTaskId],
  (screen, visibleTasks, tasksInScope, selectedTaskId) => {
    if (screen !== "tasks" || !selectedTaskId) return null;
    const fromVisible = visibleTasks.find((task) => task.id === selectedTaskId);
    if (fromVisible) return fromVisible;
    return tasksInScope.find((task) => task.id === selectedTaskId) ?? null;
  },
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

function selectSearchScope(state) {
  const selectedEpic = selectSelectedEpic(state);
  const tasksInScope = selectTasksInScope(state);
  const activeEpics = selectActiveEpics(state);
  const activeTasks = selectActiveTasks(state);
  const recentlyDoneEpics = selectRecentlyDoneEpics(state);
  const recentlyDoneTasks = selectRecentlyDoneTasks(state);
  const searchQuery = state.searchQuery;
  const screen = state.screen;

  if (screen === "tasks" && selectedEpic) {
    const activeCount = activeTasks.length;
    const completedCount = recentlyDoneTasks.totalCount;
    const searchDetail = activeCount === 0 && completedCount > 0
      ? `No active task matches. ${completedCount} completed match${completedCount === 1 ? "" : "es"} shown below.`
      : `${activeCount} active and ${completedCount} completed task match${activeCount + completedCount === 1 ? "" : "es"} in this epic.`;
    return {
      kind: searchQuery.length > 0 ? "epic_search" : "epic",
      label: selectedEpic.title,
      summary: searchQuery.length > 0 ? `Searching ${selectedEpic.title}` : `Epic ${selectedEpic.title}`,
      placeholder: `Search tasks in ${selectedEpic.title}\u2026`,
      detail: searchQuery.length > 0
        ? searchDetail
        : `${tasksInScope.length} task${tasksInScope.length === 1 ? "" : "s"} in this epic`,
    };
  }

  const activeCount = activeEpics.length;
  const completedCount = recentlyDoneEpics.totalCount;
  const searchDetail = activeCount === 0 && completedCount > 0
    ? `No active epic matches. ${completedCount} completed match${completedCount === 1 ? "" : "es"} shown below.`
    : `${activeCount} active and ${completedCount} completed epic match${activeCount + completedCount === 1 ? "" : "es"} across the board.`;

  return {
    kind: searchQuery.length > 0 ? "overview_search" : "overview",
    label: "All epics",
    summary: searchQuery.length > 0 ? "Searching all epics" : "Epic overview",
    placeholder: "Search epics, tasks, subtasks, descriptions, UUIDs\u2026",
    detail: searchQuery.length > 0
      ? searchDetail
      : `${state.snapshot?.epics?.length ?? 0} epic${(state.snapshot?.epics?.length ?? 0) === 1 ? "" : "s"} total`,
  };
}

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
 * @property {string} searchQuery
 * @property {object} searchScope
 * @property {object[]} visibleEpics
 * @property {object[]} visibleTasks
 * @property {object[]} activeEpics
 * @property {object[]} activeTasks
 * @property {{status: string, items: object[], count: number}[]} activeEpicGroups
 * @property {{status: string, items: object[], count: number}[]} activeTaskGroups
 * @property {{items: object[], totalCount: number, visibleCount: number, hiddenCount: number, limit: number, hasMore: boolean}} recentlyDoneEpics
 * @property {{items: object[], totalCount: number, visibleCount: number, hiddenCount: number, limit: number, hasMore: boolean}} recentlyDoneTasks
 */

/**
 * Create a memoizer for deriveBoardState that returns the same reference until
 * invalidate() is called or the hour bucket changes (so time-sensitive
 * selectors like selectVisibleEpics can re-evaluate the 24h grace cutoff).
 * Designed to be invalidated by the store's notify().
 * @param {(state: object) => BoardState} compute
 */
function createBoardStateMemo(compute) {
  let cachedState = null;
  let cachedBucket = null;
  let cachedResult = null;
  let dirty = true;

  function get(state) {
    const bucket = Math.floor(Date.now() / GRACE_BUCKET_MS);
    if (!dirty && cachedState === state && cachedBucket === bucket) {
      return cachedResult;
    }
    cachedState = state;
    cachedBucket = bucket;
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
  const activeEpics = selectActiveEpics(stateWithScreen);
  const activeTasks = selectActiveTasks(stateWithScreen);
  const selectedTask = selectSelectedTask(stateWithScreen);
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
    searchQuery: stateWithScreen.searchQuery,
    searchScope: selectSearchScope(stateWithScreen),
    visibleEpics: selectVisibleEpics(stateWithScreen),
    visibleTasks,
    activeEpics,
    activeTasks,
    activeEpicGroups: groupByStatus(activeEpics),
    activeTaskGroups: groupByStatus(activeTasks),
    recentlyDoneEpics: selectRecentlyDoneEpics(stateWithScreen),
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
    doneEpicLimit: normalizeDoneReviewLimit(state.doneEpicLimit),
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
export function createStore(initialSnapshot, options = {}) {
  const normalize = options.normalizeSnapshot ?? normalizeSnapshot;
  const storedState = readStoredState();
  const snapshot = typeof initialSnapshot === "object" && initialSnapshot !== null
    ? normalize(initialSnapshot)
    : normalize({ epics: [], tasks: [], subtasks: [], dependencies: [] });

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
    focusedEpicIndex: 0,
    copyFeedback: null,
    notice: null,
    isMutating: false,
    dragFeedback: null,
    notesPanelOpen: storedState.notesPanelOpen === true,
    epicStatusFilter: readStatusFilter(storedState.epicStatusFilter),
    taskStatusFilter: readStatusFilter(storedState.taskStatusFilter),
    doneEpicLimit: normalizeDoneReviewLimit(storedState.doneEpicLimit),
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
      || state.doneEpicLimit !== reconciled.doneEpicLimit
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
    state.doneEpicLimit = reconciled.doneEpicLimit;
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
      state.snapshot = normalize(nextRawSnapshot);
      syncState();
      persist();
      notify();
    },

    applySnapshotDelta(delta) {
      state.snapshot = normalize(applySnapshotDelta(state.snapshot, delta));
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
     * Get visible epics from memoized selector.
     * @returns {object[]}
     */
    getVisibleEpics() {
      return selectVisibleEpics(state);
    },

    /**
     * Get visible tasks from memoized selector.
     * @returns {object[]}
     */
    getVisibleTasks() {
      return selectVisibleTasks(state);
    },

    /**
     * Get selected epic from memoized selector.
     * @returns {object|null}
     */
    getSelectedEpic() {
      return selectSelectedEpic(state);
    },

    /**
     * Get selected task from memoized selector.
     * @returns {object|null}
     */
    getSelectedTask() {
      return boardStateMemo.get(state).selectedTask;
    },

    /**
     * Invalidate the memoized board state. Call after a direct mutation of
     * `model.store` that didn't go through `setState`/`syncState`/`notify`,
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
