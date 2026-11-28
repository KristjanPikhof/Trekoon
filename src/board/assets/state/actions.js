import { copyTextToClipboard } from "../runtime/clipboard.js";
import { DEFAULT_DONE_REVIEW_LIMIT, DEFAULT_STATUS_FILTER, orderEpicsNewestFirst } from "./store.js";
import { isValidTransition } from "./utils.js";

function cloneSnapshot(snapshot) {
  if (typeof structuredClone === "function") {
    return structuredClone(snapshot);
  }

  return JSON.parse(JSON.stringify(snapshot));
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

export function updateTaskInSnapshot(snapshot, taskId, updates, normalizeSnapshot) {
  const nextSnapshot = cloneSnapshot(snapshot);
  const task = nextSnapshot.tasks.find((candidate) => candidate.id === taskId);
  if (!task) {
    return snapshot;
  }

  if (updates.title !== undefined) task.title = updates.title;
  if (updates.description !== undefined) task.description = updates.description;
  if (updates.status !== undefined) task.status = updates.status;
  task.updatedAt = Date.now();
  return normalizeSnapshot(nextSnapshot);
}

export function updateSubtaskInSnapshot(snapshot, subtaskId, updates, normalizeSnapshot) {
  const nextSnapshot = cloneSnapshot(snapshot);
  const subtask = nextSnapshot.subtasks.find((candidate) => candidate.id === subtaskId);
  if (!subtask) {
    return snapshot;
  }

  if (updates.title !== undefined) subtask.title = updates.title;
  if (updates.description !== undefined) subtask.description = updates.description;
  if (updates.status !== undefined) subtask.status = updates.status;
  subtask.updatedAt = Date.now();
  return normalizeSnapshot(nextSnapshot);
}

export function cascadeEpicStatusInSnapshot(snapshot, epicId, status, normalizeSnapshot) {
  const nextSnapshot = cloneSnapshot(snapshot);
  const epic = nextSnapshot.epics.find((candidate) => candidate.id === epicId);
  if (!epic) {
    return snapshot;
  }

  const updatedAt = Date.now();
  epic.status = status;
  epic.updatedAt = updatedAt;

  const taskIds = new Set();
  for (const task of nextSnapshot.tasks) {
    if (task.epicId !== epicId) {
      continue;
    }

    task.status = status;
    task.updatedAt = updatedAt;
    taskIds.add(task.id);
  }

  for (const subtask of nextSnapshot.subtasks) {
    if (!taskIds.has(subtask.taskId)) {
      continue;
    }

    subtask.status = status;
    subtask.updatedAt = updatedAt;
  }

  return normalizeSnapshot(nextSnapshot);
}

export function addDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot, optimisticId = null) {
  const nextSnapshot = cloneSnapshot(snapshot);
  const duplicate = normalizeArray(nextSnapshot.dependencies).some(
    (dependency) => dependency.sourceId === sourceId && dependency.dependsOnId === dependsOnId,
  );
  if (!duplicate) {
    normalizeArray(nextSnapshot.dependencies).push({
      id: optimisticId ?? crypto.randomUUID(),
      sourceId,
      sourceKind: nextSnapshot.subtasks.some((subtask) => subtask.id === sourceId) ? "subtask" : "task",
      dependsOnId,
      dependsOnKind: nextSnapshot.subtasks.some((subtask) => subtask.id === dependsOnId) ? "subtask" : "task",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  return normalizeSnapshot(nextSnapshot);
}

export function removeDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot) {
  const nextSnapshot = cloneSnapshot(snapshot);
  nextSnapshot.dependencies = normalizeArray(nextSnapshot.dependencies).filter(
    (dependency) => !(dependency.sourceId === sourceId && dependency.dependsOnId === dependsOnId),
  );
  return normalizeSnapshot(nextSnapshot);
}

export function createSubtaskInSnapshot(snapshot, input, normalizeSnapshot, optimisticId = null) {
  const nextSnapshot = cloneSnapshot(snapshot);
  normalizeArray(nextSnapshot.subtasks).push({
    id: optimisticId ?? crypto.randomUUID(),
    taskId: input.taskId,
    title: input.title,
    description: input.description ?? "",
    status: input.status ?? "todo",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return normalizeSnapshot(nextSnapshot);
}

export function deleteSubtaskInSnapshot(snapshot, subtaskId, normalizeSnapshot) {
  const nextSnapshot = cloneSnapshot(snapshot);
  nextSnapshot.subtasks = normalizeArray(nextSnapshot.subtasks).filter((candidate) => candidate.id !== subtaskId);
  nextSnapshot.dependencies = normalizeArray(nextSnapshot.dependencies).filter(
    (dependency) => dependency.sourceId !== subtaskId && dependency.dependsOnId !== subtaskId,
  );
  return normalizeSnapshot(nextSnapshot);
}

export function createBoardActions(options) {
  const {
    model,
    api,
    rerender,
    normalizeSnapshot,
    normalizeStatus,
    applyTheme,
    closeTopmostDisclosure,
    dismissSearch,
    hasOpenOverlay,
    closeActiveOverlay,
    focusSearch,
    focusTaskDetail,
    searchFocusKeys,
  } = options;
  const { store, persist, getBoardState, getTaskById, syncState } = model;
  // Direct mutations of `store.*` (filter toggles, notice changes, drag
  // feedback) bypass setState/syncState, so `getBoardState()`'s memo would
  // otherwise return a stale reference until the next syncState/notify.
  // Route these through invalidateBoardStateMemo() before rerender.
  const invalidateMemo = typeof model.invalidateBoardStateMemo === "function"
    ? () => model.invalidateBoardStateMemo()
    : () => {};

  const transition = (patch = {}, options = {}) => {
    const { persistState = true, rerenderBoard = true } = options;
    const boardState = syncState(patch);
    if (persistState) {
      persist();
    }
    if (rerenderBoard) {
      rerender();
    }
    return boardState;
  };

  let searchTimer = null;
  let pendingSearchValue = null;
  let copyFeedbackTimer = null;

  const closeNotesPanel = () => {
    if (store.notesPanelOpen !== true) {
      return;
    }
    store.notesPanelOpen = false;
    invalidateMemo();
  };

  const syncSearchInputToState = () => {
    const input = document.querySelector("#board-search-input");
    if (input instanceof HTMLInputElement) {
      input.value = store.search;
    }
  };

  const cancelPendingSearch = (options = {}) => {
    const { syncInput = true } = options;
    pendingSearchValue = null;
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (syncInput) {
      syncSearchInputToState();
    }
  };

  const focusSearchInput = () => {
    const input = document.querySelector("#board-search-input");
    if (input instanceof HTMLInputElement) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    }
  };

  const shouldRefocusSearchInput = () => document.activeElement?.id === "board-search-input";

  const clearCopyFeedback = ({ rerenderBoard = true } = {}) => {
    if (copyFeedbackTimer !== null) {
      clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }

    if (!store.copyFeedback) {
      return;
    }

    store.copyFeedback = null;
    if (rerenderBoard) {
      rerender();
    }
  };

  const scheduleCopyFeedbackClear = (epicId) => {
    if (copyFeedbackTimer !== null) {
      clearTimeout(copyFeedbackTimer);
    }

    copyFeedbackTimer = setTimeout(() => {
      copyFeedbackTimer = null;
      if (store.copyFeedback?.epicId !== epicId) {
        return;
      }

      store.copyFeedback = null;
      rerender();
    }, 1800);
  };

  const commitSearch = (nextSearch, options = {}) => {
    const { focusInput = false } = options;
    cancelPendingSearch({ syncInput: false });
    syncState({ search: nextSearch });
    persist();
    rerender({ preserveFocus: false });
    if (focusInput) {
      focusSearchInput();
    }
  };

  return {
    toggleTheme() {
      store.theme = store.theme === "dark" ? "light" : "dark";
      applyTheme(store.theme);
      rerender();
    },
    toggleNotesPanel() {
      store.notesPanelOpen = !store.notesPanelOpen;
      persist();
      rerender();
    },
    updateSearch(value) {
      const nextSearch = typeof value === "string" ? value : "";
      cancelPendingSearch({ syncInput: false });
      pendingSearchValue = nextSearch;
      searchTimer = setTimeout(() => {
        if (pendingSearchValue !== nextSearch) {
          return;
        }
        commitSearch(nextSearch, { focusInput: shouldRefocusSearchInput() });
      }, 180);
    },
    clearSearch() {
      commitSearch("");
    },
    cancelPendingSearch,
    openEpic(epicId) {
      cancelPendingSearch({ syncInput: false });
      closeNotesPanel();
      transition({
        screen: "tasks",
        selectedEpicId: epicId || null,
        pane: "conversation",
        focusTaskId: null,
        search: "",
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
      });
    },
    selectEpic(epicId) {
      cancelPendingSearch({ syncInput: false });
      closeNotesPanel();
      transition({
        screen: "tasks",
        selectedEpicId: epicId || null,
        pane: "conversation",
        focusTaskId: null,
        search: "",
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
      });
    },
    showEpics() {
      transition({
        screen: "epics",
        pane: "conversation",
        focusTaskId: null,
        search: "",
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
      });
    },
    showBoard() {
      const boardState = getBoardState();
      const fallbackEpicId = boardState.selectedEpicId
        || boardState.visibleEpics[0]?.id
        || orderEpicsNewestFirst(store.snapshot.epics)[0]?.id
        || null;
      if (!fallbackEpicId) {
        return;
      }

      cancelPendingSearch({ syncInput: false });
      closeNotesPanel();
      transition({
        screen: "tasks",
        selectedEpicId: fallbackEpicId,
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
      });
    },
    setPane(pane) {
      cancelPendingSearch({ syncInput: false });
      transition({ pane, search: "" });
    },
    scopeTask(id) {
      const task = id ? getTaskById(id) : null;
      transition({
        focusTaskId: task?.id ?? null,
        selectedEpicId: task?.epicId ?? store.selectedEpicId,
        selectedTaskId: null, selectedSubtaskId: null, taskModalOpen: false, subtaskModalOpen: false,
        pane: "conversation", screen: "tasks",
      });
    },
    setView(view) {
      transition({ view });
    },
    async copyEpicId(epicId) {
      const normalizedEpicId = typeof epicId === "string" ? epicId.trim() : "";

      if (!normalizedEpicId) {
        clearCopyFeedback({ rerenderBoard: false });
        store.notice = {
          type: "error",
          title: "Copy failed",
          message: "Epic UUID is unavailable.",
        };
        rerender();
        return;
      }

      try {
        await copyTextToClipboard(normalizedEpicId);
        store.copyFeedback = {
          epicId: normalizedEpicId,
        };
        scheduleCopyFeedbackClear(normalizedEpicId);
      } catch {
        clearCopyFeedback({ rerenderBoard: false });
        store.notice = {
          type: "error",
          title: "Copy failed",
          message: "Could not copy the epic UUID.",
        };
      }

      rerender();
    },
    selectTask(taskId) {
      const task = getTaskById(taskId);
      if (!task) {
        return;
      }
      transition({
        screen: "tasks",
        selectedEpicId: task.epicId,
        selectedTaskId: taskId,
        taskModalOpen: true,
      });
    },
    closeTask() {
      transition({
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
        subtaskModalOpen: false,
      });
    },
    openSubtask(subtaskId) {
      transition(
        { selectedSubtaskId: subtaskId || null, subtaskModalOpen: Boolean(subtaskId) },
        { persistState: false },
      );
    },
    closeSubtask() {
      transition({ selectedSubtaskId: null, subtaskModalOpen: false }, { persistState: false });
    },
    submitTaskForm(taskId, formData) {
      const formId = String(formData.get("__form_id") || "");
      const isStatusOnly = formId.startsWith("task-status:");
      const updates = isStatusOnly
        ? { status: normalizeStatus(String(formData.get("status") || "todo")) }
        : {
            title: String(formData.get("title") || "").trim(),
            description: String(formData.get("description") || "").trim(),
            status: normalizeStatus(String(formData.get("status") || "todo")),
          };
      // No eager version capture: api.patchTask resolves the If-Match version
      // lazily at queue fire time so back-to-back edits on the same task see
      // the post-success version landed via mutation response or SSE delta.
      api.patchTask(
        taskId,
        updates,
        (snapshot) => updateTaskInSnapshot(snapshot, taskId, updates, normalizeSnapshot),
      );
    },
    submitSubtaskForm(subtaskId, formData) {
      const updates = {
        title: String(formData.get("title") || "").trim(),
        description: String(formData.get("description") || "").trim(),
        status: normalizeStatus(String(formData.get("status") || "todo")),
      };
      syncState({ selectedSubtaskId: subtaskId });
      api.patchSubtask(
        subtaskId,
        updates,
        (snapshot) => updateSubtaskInSnapshot(snapshot, subtaskId, updates, normalizeSnapshot),
      );
    },
    submitCreateSubtask(taskId, formData) {
      const input = {
        taskId,
        title: String(formData.get("title") || "").trim(),
        description: String(formData.get("description") || "").trim(),
        status: normalizeStatus(String(formData.get("status") || "todo")),
      };

      if (!taskId || input.title.length === 0) {
        store.notice = { type: "error", message: "Subtasks need a title before they can be added." };
        rerender();
        return;
      }

      api.createSubtask(input, (snapshot, optimisticId) => createSubtaskInSnapshot(snapshot, input, normalizeSnapshot, optimisticId));
    },
    deleteSubtask(subtaskId) {
      if (!subtaskId) {
        return;
      }

      api.deleteSubtask(subtaskId, (snapshot) => deleteSubtaskInSnapshot(snapshot, subtaskId, normalizeSnapshot));
    },
    addDependency(sourceId, formData) {
      const dependsOnId = String(formData.get("dependsOnId") || "").trim();
      if (!dependsOnId) {
        store.notice = { type: "error", message: "Choose a dependency target first." };
        rerender();
        return;
      }

      api.addDependency(sourceId, dependsOnId, (snapshot, optimisticId) => addDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot, optimisticId));
    },
    removeDependency(sourceId, dependsOnId) {
      api.removeDependency(sourceId, dependsOnId, (snapshot) => removeDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot));
    },
    getTaskStatus(taskId) {
      const task = getTaskById(taskId);
      return task?.status ?? null;
    },
    /**
     * Record the current drag-over feedback in store state so it survives a
     * rerender triggered by an unrelated event (e.g. a server SSE push).
     * Pass null to clear feedback (dragend / drop / dragleave).
     *
     * @param {{ targetStatus: string, kind: 'valid'|'invalid' }|null} feedback
     */
    setDragFeedback(feedback) {
      // Reference equality on freshly-allocated `{ targetStatus, kind }` always
      // fails, so dragover would rerender on every move. Compare by primitive
      // key so repeats over the same column become a no-op.
      const prev = store.dragFeedback;
      const prevKey = prev ? `${prev.targetStatus}|${prev.kind}` : null;
      const nextKey = feedback ? `${feedback.targetStatus}|${feedback.kind}` : null;
      if (prevKey === nextKey) return;
      store.dragFeedback = feedback;
      if (typeof model.invalidateBoardStateMemo === "function") {
        model.invalidateBoardStateMemo();
      }
      rerender();
    },
    dropTaskStatus(taskId, nextStatus) {
      const task = getTaskById(taskId);
      if (!task || !nextStatus || task.status === nextStatus || !isValidTransition(task.status, nextStatus)) {
        return;
      }
      // Drag/drop is a status change only; do not mutate selection or modal state,
      // otherwise dropping a card while another task modal is open hijacks it.
      // If-Match version resolved lazily by api.patchTask at fire time.
      api.patchTask(
        taskId,
        { status: nextStatus },
        (snapshot) => updateTaskInSnapshot(snapshot, taskId, { status: nextStatus }, normalizeSnapshot),
      );
    },
    changeEpicStatus(epicId, newStatus) {
      const normalizedStatus = normalizeStatus(newStatus);
      api.patchEpic(
        epicId,
        { status: normalizedStatus },
        (snapshot) => {
          const epic = snapshot.epics.find(e => e.id === epicId);
          if (epic) epic.status = normalizedStatus;
          return snapshot;
        },
      );
    },
    bulkSetStatus(epicId, newStatus) {
      const normalizedStatus = normalizeStatus(newStatus);
      api.cascadeEpicStatus(
        epicId,
        normalizedStatus,
        (snapshot) => cascadeEpicStatusInSnapshot(snapshot, epicId, normalizedStatus, normalizeSnapshot),
      );
    },
    toggleEpicStatusFilter(status) {
      const current = store.epicStatusFilter || { ...DEFAULT_STATUS_FILTER };
      store.epicStatusFilter = { ...current, [status]: !current[status] };
      invalidateMemo();
      persist();
      rerender();
    },
    toggleTaskStatusFilter(status) {
      const current = store.taskStatusFilter || { ...DEFAULT_STATUS_FILTER };
      store.taskStatusFilter = { ...current, [status]: !current[status] };
      invalidateMemo();
      persist();
      rerender();
    },
    resetEpicFilter() {
      store.epicStatusFilter = { ...DEFAULT_STATUS_FILTER };
      invalidateMemo();
      persist();
      rerender();
    },
    resetTaskFilter() {
      store.taskStatusFilter = { ...DEFAULT_STATUS_FILTER };
      invalidateMemo();
      persist();
      rerender();
    },
    loadMoreDoneEpics() {
      store.doneEpicLimit = (store.doneEpicLimit || DEFAULT_DONE_REVIEW_LIMIT) + DEFAULT_DONE_REVIEW_LIMIT;
      invalidateMemo();
      persist();
      rerender();
    },
    loadMoreDoneTasks() {
      store.doneTaskLimit = (store.doneTaskLimit || DEFAULT_DONE_REVIEW_LIMIT) + DEFAULT_DONE_REVIEW_LIMIT;
      invalidateMemo();
      persist();
      rerender();
    },
    handleKeydown(event) {
      const boardState = getBoardState();
      const activeElement = document.activeElement;
      const tagName = activeElement?.tagName?.toLowerCase();
      const isTypingTarget = tagName === "input" || tagName === "textarea" || tagName === "select";
      const visibleTasks = boardState.visibleTasks;
      const currentIndex = visibleTasks.findIndex((task) => task.id === boardState.selectedTaskId);

      if (searchFocusKeys.has(event.key.toLowerCase()) && activeElement?.id !== "board-search-input" && !isTypingTarget) {
        event.preventDefault();
        focusSearch?.(activeElement);
        return;
      }

      if (event.key === "Escape") {
        if (activeElement?.id === "board-search-input" && pendingSearchValue !== null) {
          event.preventDefault();
          activeElement.value = "";
          this.clearSearch();
          activeElement.blur();
          return;
        }

        if (closeTopmostDisclosure?.(boardState, activeElement)) {
          event.preventDefault();
          return;
        }

        if (dismissSearch?.(boardState, activeElement)) {
          event.preventDefault();
          return;
        }

        if (hasOpenOverlay?.()) {
          event.preventDefault();
          closeActiveOverlay?.();
          return;
        }

        if (boardState.selectedSubtaskId) {
          event.preventDefault();
          this.closeSubtask();
        } else if (boardState.selectedTaskId) {
          event.preventDefault();
          this.closeTask();
        } else if (boardState.screen === "tasks") {
          event.preventDefault();
          this.showEpics();
        } else if (store.copyFeedback) {
          event.preventDefault();
          clearCopyFeedback();
        } else if (store.notice) {
          event.preventDefault();
          store.notice = null;
          rerender();
        }
        return;
      }

      if (hasOpenOverlay?.()) {
        return;
      }

      if (boardState.pane && boardState.pane !== "tools") return;
      if (boardState.screen !== "tasks" || isTypingTarget || visibleTasks.length === 0) {
        return;
      }

      if (event.key.toLowerCase() === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        const nextTask = visibleTasks[Math.min(currentIndex + 1, visibleTasks.length - 1)] ?? visibleTasks[0];
        this.selectTask(nextTask.id);
        return;
      }

      if (event.key.toLowerCase() === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        const previousTask = visibleTasks[Math.max(currentIndex - 1, 0)] ?? visibleTasks[0];
        this.selectTask(previousTask.id);
        return;
      }

      // Native controls handle Enter themselves, including the task button that restores focus on close.
      if (event.key === "Enter" && activeElement?.closest?.("button, a[href], summary")) return;

      if (event.key === "Enter" && currentIndex >= 0) {
        event.preventDefault();
        focusTaskDetail?.();
        return;
      }

      if (event.key === "Enter" && currentIndex === -1 && visibleTasks[0]) {
        event.preventDefault();
        this.selectTask(visibleTasks[0].id);
      }
    },
  };
}
