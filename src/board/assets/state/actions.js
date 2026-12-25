import { copyTextToClipboard } from "../runtime/clipboard.js";
import { boardOptions, revealTaskPatch } from "./task-groups.js";
import { isValidTransition, searchContext } from "./utils.js";

// The mutation queue supplies a clone of the normalized board snapshot.
function updateInSnapshot(snapshot, collection, id, updates, normalizeSnapshot) {
  const item = snapshot[collection].find(candidate => candidate.id === id);
  if (!item) return snapshot;

  if (updates.title !== undefined) item.title = updates.title;
  if (updates.description !== undefined) item.description = updates.description;
  if (updates.status !== undefined) item.status = updates.status;
  item.updatedAt = Date.now();
  return normalizeSnapshot(snapshot);
}

export function addDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot, optimisticId = null) {
  const duplicate = snapshot.dependencies.some(
    (dependency) => dependency.sourceId === sourceId && dependency.dependsOnId === dependsOnId,
  );
  if (!duplicate) {
    snapshot.dependencies.push({
      id: optimisticId ?? crypto.randomUUID(),
      sourceId,
      sourceKind: snapshot.subtasks.some((subtask) => subtask.id === sourceId) ? "subtask" : "task",
      dependsOnId,
      dependsOnKind: snapshot.subtasks.some((subtask) => subtask.id === dependsOnId) ? "subtask" : "task",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  return normalizeSnapshot(snapshot);
}

export function removeDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot) {
  snapshot.dependencies = snapshot.dependencies.filter(
    (dependency) => !(dependency.sourceId === sourceId && dependency.dependsOnId === dependsOnId),
  );
  return normalizeSnapshot(snapshot);
}

export function createSubtaskInSnapshot(snapshot, input, normalizeSnapshot, optimisticId = null) {
  snapshot.subtasks.push({
    id: optimisticId ?? crypto.randomUUID(),
    taskId: input.taskId,
    title: input.title,
    description: input.description ?? "",
    status: input.status ?? "todo",
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  return normalizeSnapshot(snapshot);
}

export function deleteSubtaskInSnapshot(snapshot, subtaskId, normalizeSnapshot) {
  snapshot.subtasks = snapshot.subtasks.filter((candidate) => candidate.id !== subtaskId);
  snapshot.dependencies = snapshot.dependencies.filter(
    (dependency) => dependency.sourceId !== subtaskId && dependency.dependsOnId !== subtaskId,
  );
  return normalizeSnapshot(snapshot);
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
  function editedFields(item, form) {
    if (!item) return null;
    // Board text can contain redactions. Only send fields the user changed.
    const updates = {};
    if (!form.get("__form_id")?.startsWith("task-status:")) {
      for (const key of ["title", "description"]) {
        const value = form.get(key)?.trim();
        if (value !== undefined && value !== item[key].trim().replaceAll("\r\n", "\n")) updates[key] = value;
      }
    }
    const status = normalizeStatus(form.get("status"));
    if (form.has("status") && status !== item.status) updates.status = status;
    return Object.keys(updates).length ? updates : null;
  }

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
  let pendingSearch = null;
  let copyFeedbackTimer = null;

  const syncSearchInputToState = () => {
    const input = globalThis.document?.querySelector("#board-search-input");
    const { value } = searchContext(store);
    if (input && input.value !== value) input.value = value;
  };

  const cancelPendingSearch = (options = {}) => {
    const { syncInput = true } = options;
    pendingSearch = null;
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (syncInput) {
      syncSearchInputToState();
    }
  };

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

  const commitSearch = (nextSearch, options) => {
    cancelPendingSearch({ syncInput: false });
    const patch = searchContext(store).activity ? { activitySearch: nextSearch, focusTaskId: null } : { search: nextSearch };
    transition(patch, options);
  };

  const flushSearch = (options) => {
    if (!pendingSearch) return;
    if (pendingSearch.scope !== searchContext(store).scope) cancelPendingSearch({ syncInput: false });
    else commitSearch(pendingSearch.value, options);
  };

  // Save the query in its original scope. The next transition persists and renders it.
  const flushBeforeTransition = () => flushSearch({ persistState: false, rerenderBoard: false });

  const openEpic = (epicId) => {
    flushBeforeTransition();
    transition({
      screen: "tasks",
      selectedEpicId: epicId || null,
      pane: "tools",
      focusTaskId: null,
      selectedTaskId: null,
      selectedSubtaskId: null,
      taskModalOpen: false,
      subtaskModalOpen: false,
    });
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
      if (store.screen === "tasks" && store.pane === "plan") this.setPane("tools");
      const nextSearch = typeof value === "string" ? value : "";
      cancelPendingSearch({ syncInput: false });
      pendingSearch = { scope: searchContext(store).scope, value: nextSearch };
      searchTimer = setTimeout(flushSearch, 180);
    },
    clearSearch() {
      commitSearch("");
    },
    cancelPendingSearch,
    flushSearch,
    showIdeas() {
      flushBeforeTransition();
      transition({ screen: "ideas", focusTaskId: null, selectedTaskId: null, selectedSubtaskId: null });
    },
    setIdeaStatus(ideaStatus) {
      flushBeforeTransition();
      transition({ ideaStatus });
    },
    selectIdea(id, checked) {
      if (store.screen !== "ideas" || model.getIdeaById(id)?.status !== "open") return;
      const selectedIdeaIds = new Set(store.selectedIdeaIds);
      if (checked) selectedIdeaIds.add(id);
      else selectedIdeaIds.delete(id);
      transition({ selectedIdeaIds }, { persistState: false });
    },
    clearIdeaSelection() {
      transition({ selectedIdeaIds: new Set(), removedIdeaCount: 0 }, { persistState: false });
    },
    confirmIdeaSelection() {
      transition({ removedIdeaCount: 0 }, { persistState: false });
    },
    openIdea(ideaId) {
      if (!model.getIdeaById(ideaId)) return;
      flushBeforeTransition();
      transition({ selectedIdeaId: ideaId, ideaModalOpen: true });
    },
    closeIdea() {
      transition({ selectedIdeaId: null, ideaModalOpen: false });
    },
    refreshIdea() {
      const pending = api.refreshIdea();
      rerender();
      return pending;
    },
    createIdea(input, options) {
      api.createIdea(input, options);
    },
    editIdea(original, changes, options) {
      // Compare with the thread the user edited. Unchanged fields may contain
      // public redactions and must never be written back to the original note.
      const updates = {};
      for (const field of ["title", "description"]) {
        const value = changes[field];
        if (value !== undefined && value !== original[field].replaceAll("\r\n", "\n")) updates[field] = value;
      }
      if (Object.keys(updates).length) api.patchIdea(original.id, original.revision, updates, options);
    },
    archiveIdea(idea, options) {
      api.patchIdea(idea.id, idea.revision, { status: "archived" }, options);
    },
    postIdeaComment(ideaId, text, options) {
      api.postIdeaComment(ideaId, text, options);
    },
    openEpic,
    selectEpic: openEpic,
    showEpics() {
      flushBeforeTransition();
      transition({
        screen: "epics",
        pane: "conversation",
        focusTaskId: null,
        selectedTaskId: null,
        selectedSubtaskId: null,
        taskModalOpen: false,
      });
    },
    setPane(pane, selection = {}) {
      flushBeforeTransition();
      transition({ pane, ...(pane === "archive" ? { screen: "epics" } : {}), ...selection });
    },
    setView(view) {
      flushBeforeTransition();
      transition({ view, pane: "tools" });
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
    selectTask(taskId, subtaskId = null, pane = store.pane, selectedRevision = null) {
      const task = getTaskById(taskId);
      if (!task) {
        return;
      }
      flushBeforeTransition();
      transition({
        screen: "tasks",
        selectedEpicId: task.epicId,
        pane, selectedRevision, selectedTaskId: taskId, selectedSubtaskId: subtaskId, subtaskModalOpen: Boolean(subtaskId),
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
      const updates = editedFields(getTaskById(taskId), formData);
      if (!updates) return;
      // No eager version capture: api.patchTask resolves the If-Match version
      // lazily at queue fire time so back-to-back edits on the same task see
      // the post-success version landed via mutation response or SSE delta.
      api.patchTask(
        taskId,
        updates,
        (snapshot) => updateInSnapshot(snapshot, "tasks", taskId, updates, normalizeSnapshot),
        "form:" + (formData.get("__form_id") || "task-edit:" + taskId),
      );
    },
    submitSubtaskForm(subtaskId, formData) {
      const updates = editedFields(model.getSubtaskById(subtaskId), formData);
      if (!updates) return;
      syncState({ selectedSubtaskId: subtaskId });
      api.patchSubtask(
        subtaskId,
        updates,
        (snapshot) => updateInSnapshot(snapshot, "subtasks", subtaskId, updates, normalizeSnapshot),
        "subtask:" + subtaskId,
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

      api.createSubtask(input,
        (snapshot, optimisticId) => createSubtaskInSnapshot(snapshot, input, normalizeSnapshot, optimisticId),
        "form:task-create-subtask:" + taskId);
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

      api.addDependency(sourceId, dependsOnId,
        (snapshot, optimisticId) => addDependencyInSnapshot(snapshot, sourceId, dependsOnId, normalizeSnapshot, optimisticId),
        "form:task-dependency:" + sourceId);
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
      // Delegation paints the live lane. Replacing the dragged node cancels a native browser drag.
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
        (snapshot) => updateInSnapshot(snapshot, "tasks", taskId, { status: nextStatus }, normalizeSnapshot),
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
    setBoardOption(key, value) {
      transition({ boardOptions: boardOptions({ ...store.boardOptions, [key]: value }) });
    },
    toggleBoardGroup(key) {
      const current = store.boardOptions.collapsed;
      this.setBoardOption("collapsed", current.includes(key) ? current.filter(item => item !== key) : [...current, key]);
    },
    resetTaskFilter() {
      cancelPendingSearch({ syncInput: false });
      transition({ search: "", move: null, boardOptions: { ...store.boardOptions, filter: "all", hideAccepted: false, collapsed: [] } });
      syncSearchInputToState();
    },
    revealTask(id, { from, locate = true, rerenderBoard = true } = {}) {
      const { selectedEpic } = getBoardState();
      const task = getTaskById(id);
      if (!task || !selectedEpic || task.epicId !== selectedEpic.id) return;
      flushBeforeTransition();
      const { search, boardOptions, view } = store;
      const patch = locate ? revealTaskPatch(store, selectedEpic, task) : {};
      const next = patch.boardOptions;
      const relaxed = next && (search !== patch.search || boardOptions.filter !== next.filter
        || boardOptions.hideAccepted !== next.hideAccepted || boardOptions.collapsed.length !== next.collapsed.length);
      const prior = store.move?.prior ?? (relaxed ? { search, boardOptions, view } : null);
      transition({ ...patch, move: { id, from, prior } }, { rerenderBoard });
      if (locate) syncSearchInputToState();
    },
    finishMove(restore) {
      const prior = restore && store.move?.prior;
      if (prior && !searchContext(store).activity) cancelPendingSearch({ syncInput: false });
      else flushBeforeTransition();
      transition({ ...prior, move: null });
      syncSearchInputToState();
    },
    handleKeydown(event) {
      const activeElement = document.activeElement;
      const tagName = activeElement?.tagName?.toLowerCase();
      const isTypingTarget = tagName === "input" || tagName === "textarea" || tagName === "select";
      const key = event.key.toLowerCase();

      if (searchFocusKeys.has(key) && activeElement?.id !== "board-search-input" && !isTypingTarget) {
        event.preventDefault();
        focusSearch?.(activeElement);
        return;
      }

      if (event.key === "Escape") {
        const boardState = getBoardState();
        if (activeElement?.id === "board-search-input" && pendingSearch !== null) {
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

        if (hasOpenOverlay?.()) {
          event.preventDefault();
          closeActiveOverlay?.();
          return;
        }

        if (dismissSearch?.(boardState, activeElement)) {
          event.preventDefault();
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

      if (hasOpenOverlay?.() || store.screen !== "tasks" || store.pane !== "tools" || isTypingTarget) return;
      if (!["j", "k", "arrowdown", "arrowup", "enter"].includes(key)) return;
      // Let native controls handle Enter before a pending search can replace them.
      if (key === "enter" && activeElement?.closest?.("button, a[href], summary")) return;

      const hadSearch = pendingSearch !== null;
      flushBeforeTransition();
      const { visibleTasks, selectedTaskId } = getBoardState();
      const current = visibleTasks.findIndex(task => task.id === selectedTaskId);
      if (visibleTasks.length) event.preventDefault();
      if (!visibleTasks.length || (key === "enter" && current >= 0)) {
        // No selectTask transition will render these results.
        if (hadSearch) {
          persist();
          rerender();
        }
        if (visibleTasks.length) focusTaskDetail?.();
        return;
      }
      const previous = key === "k" || key === "arrowup";
      const index = previous ? Math.max(current - 1, 0) : Math.min(current + 1, visibleTasks.length - 1);
      this.selectTask(visibleTasks[index].id);
    },
  };
}
