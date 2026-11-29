import { isValidTransition } from "../state/utils.js";

/**
 * Event delegation system for the board runtime.
 *
 * Attaches a single listener per event type on the root element.
 * Uses event.target.closest() to match data-attributes, so dynamically
 * rendered content is handled automatically without rebinding.
 *
 * @param {HTMLElement} rootElement  Mount root for delegated listeners.
 * @param {object}      actions     Callback map the delegation dispatches into.
 * @returns {() => void} Teardown function that removes every listener.
 */
export function createDelegation(rootElement, actions) {
  function closeWorkspaceActionMenus() {
    for (const menu of rootElement.querySelectorAll("details.board-wh__actions-menu[open]")) {
      menu.open = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Click delegation
  // ---------------------------------------------------------------------------
  function handleClick(event) {
    const { target } = event;

    // -- Destructive / mutation buttons (most specific first) -----------------

    if (target.closest("[data-skip-content]")) {
      event.preventDefault();
      actions.skipContent();
      return;
    }

    if (target.closest("[data-action='dismiss-notice']")) {
      actions.dismissNotice();
      return;
    }

    const mode = target.closest("[data-conversation-mode]");
    if (mode) { actions.thread.mode(mode.dataset.conversationMode); return; }
    if (target.closest("[data-thread-latest]")) { actions.thread.showLatest(); return; }
    if (target.closest("[data-thread-reload]")) { actions.thread.refresh(); return; }

    if (target.closest("[data-return-review]")) { actions.returnReview(); return; }
    const child = target.closest("[data-review-subtask]");
    if (child) { actions.reviewSubtask(child.dataset.reviewSubtask); return; }
    const count = target.closest("[data-review-subtasks]");
    if (count) { actions.selectTask(count.dataset.reviewSubtasks, count, true); return; }
    const proof = target.closest("[data-copy-proof]");
    if (proof) { actions.copyProof(proof); return; }
    const reviewRevisionButton = target.closest("[data-use-pilot-revision]");
    if (reviewRevisionButton) {
      const form = reviewRevisionButton.closest("[data-pilot-steer]");
      form.dataset.draftRevision = form.dataset.revision;
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = false;
      submit.focus();
      form.querySelector("[data-pilot-revision-alert]").remove();
      return;
    }

    const deleteSubtaskEl = target.closest("[data-delete-subtask]");
    if (deleteSubtaskEl) {
      if (actions.isMutating()) return;
      const subtaskId = deleteSubtaskEl.dataset.deleteSubtask;
      if (subtaskId) actions.deleteSubtask(subtaskId, deleteSubtaskEl);
      return;
    }

    const removeDependencyEl = target.closest("[data-remove-dependency-source]");
    if (removeDependencyEl) {
      if (actions.isMutating()) return;
      const sourceId = removeDependencyEl.dataset.removeDependencySource;
      const dependsOnId = removeDependencyEl.dataset.removeDependencyTarget;
      actions.removeDependency(sourceId, dependsOnId, removeDependencyEl);
      return;
    }

    // -- Disclosure openers ---------------------------------------------------

    const openSubtaskEl = target.closest("[data-open-subtask]");
    if (openSubtaskEl) {
      actions.openSubtask(openSubtaskEl.dataset.openSubtask || null, openSubtaskEl);
      return;
    }

    const copyEpicIdEl = target.closest("[data-copy-epic-id]");
    if (copyEpicIdEl) {
      actions.copyEpicId(copyEpicIdEl.dataset.copyEpicId || null);
      return;
    }

    // -- Backdrop-style close handlers ----------------------------------------
    // Only close when the click lands directly on the backdrop element itself,
    // not on any child content rendered inside the overlay.

    const closeSubtaskEl = target.closest("[data-close-subtask]");
    if (closeSubtaskEl) {
      if (
        closeSubtaskEl.classList.contains("board-modal-backdrop") &&
        target !== closeSubtaskEl
      ) {
        return;
      }
      actions.closeSubtask();
      return;
    }

    const closeTaskEl = target.closest("[data-close-task]");
    if (closeTaskEl) {
      if (
        closeTaskEl.classList.contains("board-task-modal-backdrop") &&
        target !== closeTaskEl
      ) {
        return;
      }
      actions.closeTask();
      return;
    }

    const confirmActionEl = target.closest("[data-action='confirm-delete'], [data-action='cancel-delete']");
    if (confirmActionEl) {
      const action = confirmActionEl.dataset.action;
      if (action === "confirm-delete") actions.confirmDelete();
      if (action === "cancel-delete") actions.cancelDelete();
      return;
    }

    const closeConfirmEl = target.closest("[data-close-confirm]");
    if (closeConfirmEl) {
      if (
        closeConfirmEl.classList.contains("board-confirm-backdrop") &&
        target !== closeConfirmEl
      ) {
        return;
      }
      actions.cancelDelete();
      return;
    }

    // -- Status filter pills ---------------------------------------------------
    const epicFilterEl = target.closest("[data-toggle-epic-status-filter]");
    if (epicFilterEl) {
      closeWorkspaceActionMenus();
      actions.toggleEpicStatusFilter(epicFilterEl.dataset.toggleEpicStatusFilter);
      return;
    }

    const taskFilterEl = target.closest("[data-toggle-task-status-filter]");
    if (taskFilterEl) {
      closeWorkspaceActionMenus();
      actions.toggleTaskStatusFilter(taskFilterEl.dataset.toggleTaskStatusFilter);
      return;
    }

    const resetEpicFilterEl = target.closest("[data-reset-epic-filter]");
    if (resetEpicFilterEl) {
      closeWorkspaceActionMenus();
      actions.resetEpicFilter();
      return;
    }

    const resetTaskFilterEl = target.closest("[data-reset-task-filter]");
    if (resetTaskFilterEl) {
      closeWorkspaceActionMenus();
      actions.resetTaskFilter();
      return;
    }

    const loadMoreDoneEpicsEl = target.closest("[data-load-more-done-epics]");
    if (loadMoreDoneEpicsEl) {
      closeWorkspaceActionMenus();
      actions.loadMoreDoneEpics();
      return;
    }

    const loadMoreDoneTasksEl = target.closest("[data-load-more-done-tasks]");
    if (loadMoreDoneTasksEl) {
      closeWorkspaceActionMenus();
      actions.loadMoreDoneTasks();
      return;
    }

    // -- Navigation -----------------------------------------------------------

    const pane = target.closest("button[data-pane]");
    if (pane) {
      actions.setPane(pane.dataset.pane);
      return;
    }
    const scope = target.closest("[data-scope-task]");
    if (scope) {
      actions.scopeTask(scope.dataset.scopeTask);
      return;
    }
    const navEl = target.closest("[data-nav]");
    if (navEl) {
      closeWorkspaceActionMenus();
      if (navEl.dataset.nav === "epics") actions.showEpics();
      return;
    }

    const navBoardEl = target.closest("[data-nav-board]");
    if (navBoardEl) {
      closeWorkspaceActionMenus();
      actions.showBoard();
      return;
    }

    const navDetailEl = target.closest("[data-nav-detail]");
    if (navDetailEl) {
      actions.scrollToDetail();
      return;
    }

    // -- Notes panel toggle ---------------------------------------------------

    const toggleNotesEl = target.closest("[data-toggle-notes]");
    if (toggleNotesEl) {
      actions.toggleNotesPanel();
      return;
    }

    // -- View switching -------------------------------------------------------

    const viewEl = target.closest("[data-view]");
    if (viewEl) {
      closeWorkspaceActionMenus();
      actions.setView(viewEl.dataset.view);
      return;
    }

    // -- Generic actions (toggle-theme, confirm-delete, cancel-delete) --------

    const actionEl = target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === "toggle-theme") actions.toggleTheme();
      if (action === "confirm-delete") actions.confirmDelete();
      if (action === "cancel-delete") actions.cancelDelete();
      return;
    }

    // -- Epic selection -------------------------------------------------------

    const openEpicEl = target.closest("[data-open-epic]");
    if (openEpicEl) {
      closeWorkspaceActionMenus();
      actions.openEpic(openEpicEl.dataset.openEpic || null);
      return;
    }

    // -- Task selection (broadest — checked last) -----------------------------

    const taskEl = target.closest("[data-task-id]");
    if (taskEl) {
      actions.selectTask(taskEl.dataset.taskId, taskEl);
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Input delegation (#board-search-input)
  // ---------------------------------------------------------------------------
  function handleInput(event) {
    if (event.target.matches?.("[data-conversation-draft]")) {
      actions.thread.input(event.target.value);
      return;
    }
    if (event.target.id === "board-search-input") {
      actions.updateSearch(event.target.value);
    }
  }

  // ---------------------------------------------------------------------------
  // Change delegation (#board-epic-select)
  // ---------------------------------------------------------------------------
  function handleChange(event) {
    if (event.target.id === "board-epic-select") {
      closeWorkspaceActionMenus();
      actions.selectEpic(event.target.value || null);
      return;
    }

    const epicStatusForm = event.target.closest("[data-epic-status-form]");
    if (epicStatusForm) {
      if (actions.isMutating()) return;
      actions.changeEpicStatus(epicStatusForm.dataset.epicStatusForm, event.target.value);
      return;
    }

  }

  // ---------------------------------------------------------------------------
  // Submit delegation (data-task-form, data-subtask-form, etc.)
  // ---------------------------------------------------------------------------
  function handleSubmit(event) {
    const form = event.target;

    if (form.closest("[data-conversation-form]")) {
      event.preventDefault();
      actions.thread.submit();
      return;
    }
    if (form.closest("[data-pilot-steer]")) {
      event.preventDefault();
      if (actions.isMutating() || form.dataset.draftRevision !== form.dataset.revision) return;
      const instruction = String(new FormData(form).get("instruction") ?? "").trim();
      if (instruction) actions.steerPilot(form.dataset.epicId, form.dataset.pilotSteer, Number(form.dataset.revision), instruction);
      return;
    }

    const taskForm = form.closest("[data-task-form]");
    if (taskForm) {
      event.preventDefault();
      if (actions.isMutating()) return;
      const formData = new FormData(taskForm);
      formData.set("__form_id", taskForm.dataset.formId || "");
      actions.submitTaskForm(taskForm.dataset.taskForm, formData);
      return;
    }

    const bulkStatusForm = form.closest("[data-bulk-status-form]");
    if (bulkStatusForm) {
      event.preventDefault();
      if (actions.isMutating()) return;
      const formData = new FormData(bulkStatusForm);
      const newStatus = String(formData.get("status") || "");
      const confirmed = formData.get("confirmBulkStatus") === "yes";
      if (newStatus && confirmed) {
        actions.bulkSetStatus(bulkStatusForm.dataset.bulkStatusForm, newStatus);
        bulkStatusForm.reset();
      }
      return;
    }

    const subtaskForm = form.closest("[data-subtask-form]");
    if (subtaskForm) {
      event.preventDefault();
      if (actions.isMutating()) return;
      actions.submitSubtaskForm(
        subtaskForm.dataset.subtaskForm,
        new FormData(subtaskForm),
      );
      return;
    }

    const createSubtaskForm = form.closest("[data-create-subtask-form]");
    if (createSubtaskForm) {
      event.preventDefault();
      if (actions.isMutating()) return;
      actions.submitCreateSubtask(
        createSubtaskForm.dataset.createSubtaskForm,
        new FormData(createSubtaskForm),
      );
      return;
    }

    const dependencyForm = form.closest("[data-dependency-form]");
    if (dependencyForm) {
      event.preventDefault();
      if (actions.isMutating()) return;
      actions.addDependency(
        dependencyForm.dataset.dependencyForm,
        new FormData(dependencyForm),
      );
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts (window-level)
  // ---------------------------------------------------------------------------
  function handleKeydown(event) {
    if (event.defaultPrevented) {
      return;
    }
    actions.handleKeydown(event);
  }

  function handleDelegatedKeydown(event) {
    if (event.defaultPrevented) {
      return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      return;
    }

    if (target.closest("[data-copy-epic-id]")) {
      return;
    }

    const openEpicEl = target.closest("[data-open-epic]");
    if (!openEpicEl) {
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      actions.openEpic(openEpicEl.dataset.openEpic || null);
    }
  }

  // ---------------------------------------------------------------------------
  // Drag-and-drop delegation
  // ---------------------------------------------------------------------------
  let draggedTaskStatus = null;

  function cleanupDragFeedback() {
    draggedTaskStatus = null;
    for (const el of rootElement.querySelectorAll(".board-drop-valid, .board-drop-invalid")) {
      el.classList.remove("board-drop-valid", "board-drop-invalid");
    }
    // Clear feedback in store so rerenders do not re-apply stale classes.
    actions.setDragFeedback?.(null);
  }

  function handleDragstart(event) {
    const draggable = event.target.closest("[data-draggable-task]");
    if (!draggable) return;

    if (actions.isMutating()) {
      event.preventDefault();
      return;
    }

    const taskId = draggable.dataset.taskId;
    if (!taskId) return;

    event.dataTransfer?.setData("text/task-id", taskId);
    event.dataTransfer?.setData("text/plain", taskId);
    draggedTaskStatus = actions.getTaskStatus(taskId);
  }

  function handleDragover(event) {
    const column = event.target.closest("[data-drop-status]");
    if (!column) return;

    const targetStatus = column.dataset.dropStatus;
    if (draggedTaskStatus && isValidTransition(draggedTaskStatus, targetStatus)) {
      event.preventDefault();
      // Fast path: apply directly to DOM for immediate visual feedback.
      column.classList.add("board-drop-valid");
      column.classList.remove("board-drop-invalid");
      // Also persist in store so a rerender during drag restores the class.
      actions.setDragFeedback?.({ targetStatus, kind: "valid" });
    } else if (draggedTaskStatus && targetStatus !== draggedTaskStatus) {
      column.classList.add("board-drop-invalid");
      column.classList.remove("board-drop-valid");
      actions.setDragFeedback?.({ targetStatus, kind: "invalid" });
    }
  }

  function handleDragleave(event) {
    const column = event.target.closest("[data-drop-status]");
    if (column && !column.contains(event.relatedTarget)) {
      column.classList.remove("board-drop-valid", "board-drop-invalid");
      // Clear store feedback when leaving the column.
      actions.setDragFeedback?.(null);
    }
  }

  function handleDrop(event) {
    const column = event.target.closest("[data-drop-status]");
    if (!column) return;

    event.preventDefault();
    if (actions.isMutating()) return;

    const taskId =
      event.dataTransfer?.getData("text/task-id") ||
      event.dataTransfer?.getData("text/plain");
    const nextStatus = column.dataset.dropStatus;

    if (draggedTaskStatus && !isValidTransition(draggedTaskStatus, nextStatus)) {
      cleanupDragFeedback();
      return;
    }

    actions.dropTaskStatus(taskId, nextStatus);
    cleanupDragFeedback();
  }

  function handleDragend() {
    cleanupDragFeedback();
  }

  // ---------------------------------------------------------------------------
  // Attach
  // ---------------------------------------------------------------------------
  rootElement.addEventListener("click", handleClick);
  rootElement.addEventListener("input", handleInput);
  rootElement.addEventListener("change", handleChange);
  rootElement.addEventListener("submit", handleSubmit);
  rootElement.addEventListener("dragstart", handleDragstart);
  rootElement.addEventListener("dragover", handleDragover);
  rootElement.addEventListener("dragleave", handleDragleave);
  rootElement.addEventListener("drop", handleDrop);
  rootElement.addEventListener("dragend", handleDragend);
  rootElement.addEventListener("keydown", handleDelegatedKeydown);
  window.addEventListener("keydown", handleKeydown);

  // ---------------------------------------------------------------------------
  // Teardown
  // ---------------------------------------------------------------------------
  return function teardown() {
    rootElement.removeEventListener("click", handleClick);
    rootElement.removeEventListener("input", handleInput);
    rootElement.removeEventListener("change", handleChange);
    rootElement.removeEventListener("submit", handleSubmit);
    rootElement.removeEventListener("dragstart", handleDragstart);
    rootElement.removeEventListener("dragover", handleDragover);
    rootElement.removeEventListener("dragleave", handleDragleave);
    rootElement.removeEventListener("drop", handleDrop);
    rootElement.removeEventListener("dragend", handleDragend);
    rootElement.removeEventListener("keydown", handleDelegatedKeydown);
    window.removeEventListener("keydown", handleKeydown);
  };
}
