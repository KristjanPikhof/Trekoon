import { createBoardActions } from "./state/actions.js";
import { createApi, subscribeSnapshotStream } from "./state/api.js";
import { applyTheme, createStore, readThemePreference } from "./state/store.js";
import { normalizeSnapshot, normalizeStatus } from "./state/utils.js";
import { rememberPlanRow, syncUrlHash } from "./state/url.js";
import { createDelegation } from "./runtime/delegation.js";
import { rememberControl } from "./runtime/control-focus.js";
import { createOverlayFocusTrap } from "./runtime/focus-trap.js";
import { createBoardSearch, createTopBar } from "./components/TopBar.js";
import { createConversationThread } from "./components/ConversationThread.js";
import { createReviewNavigation, copyProof } from "./components/ReviewedDetail.js";
import { createReadingWorkspace } from "./components/ReadingWorkspace.js";
import { createWorkspace } from "./components/Workspace.js";
import { createTaskModal } from "./components/TaskModal.js";
import { createSubtaskModal } from "./components/SubtaskModal.js";
import { createNotice } from "./components/Notice.js";
import { createConfirmDialog } from "./components/ConfirmDialog.js";
import { createEpicsOverview } from "./components/EpicsOverview.js";
import { panelClasses, renderIcon, sectionLabelClasses, escapeHtml, shouldUseTaskModal, shouldUseSubtaskModal } from "./components/helpers.js";

const SEARCH_FOCUS_KEYS = new Set(["/", "s"]);
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "details > summary:first-of-type",
  "iframe",
  "object",
  "embed",
  "[contenteditable]",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

// ---------------------------------------------------------------------------
// Session token management
// ---------------------------------------------------------------------------

function resolveRuntimeSession() {
  const url = new URL(window.location.href);
  const queryToken = (url.searchParams.get("token") || "").trim();
  if (queryToken.length > 0) {
    return { token: queryToken, shouldScrubAddressBar: true };
  }
  const bootstrap = readJsonScript("trekoon-board-bootstrap") ?? {};
  const bootstrapToken = typeof bootstrap?.token === "string" ? bootstrap.token.trim() : "";
  return { token: bootstrapToken, shouldScrubAddressBar: false };
}

function scrubTokenFromAddressBar() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("token") || typeof window.history?.replaceState !== "function") return;
  url.searchParams.delete("token");
  window.history.replaceState(window.history.state, document.title, `${url.pathname}${url.search}${url.hash}` || "/");
}

function prefersReducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getScrollBehavior() {
  return prefersReducedMotion() ? "auto" : "smooth";
}

function isFocusableElement(element) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.hidden) return false;
  if (element.getAttribute("aria-hidden") === "true") return false;
  if (element.closest("[hidden], [inert], details:not([open]) > :not(summary:first-of-type)")) return false;
  if (element.tabIndex < 0 && element.hasAttribute("tabindex")) return false;
  return element.getClientRects().length > 0;
}

function getFocusableElements(container) {
  if (!(container instanceof HTMLElement)) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isFocusableElement);
}

function readJsonScript(scriptId) {
  const script = document.getElementById(scriptId);
  if (!script) return null;
  try {
    return JSON.parse(script.textContent || "null");
  } catch (error) {
    throw new Error(`Failed to parse ${scriptId}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// ---------------------------------------------------------------------------
// Board shell layout
// ---------------------------------------------------------------------------

function createBoardShell(appElement) {
  appElement.innerHTML = `
    <div class="reader-shell" id="board-shell">
      <div data-slot="notice"></div>
      <div data-slot="topbar"></div>
      <div data-slot="epics-overview"></div>
      <div data-slot="tasks-root" class="board-root board-root--tasks min-h-0 w-full" style="display:none">
        <div data-slot="reader"></div>
        <div data-slot="tools" class="reader-tools" hidden><button class="reader-link" data-pane="conversation">‹ Conversation</button><div data-slot="workspace"></div></div>
      </div>
      <div data-slot="task-modal"></div>
      <div data-slot="subtask-modal"></div>
      <div data-slot="confirm-dialog"></div>
    </div>
  `;

  const slot = (name) => appElement.querySelector(`[data-slot="${name}"]`);
  return {
    notice: slot("notice"),
    topbar: slot("topbar"),
    epicsOverview: slot("epics-overview"),
    tasksRoot: slot("tasks-root"),
    workspace: slot("workspace"),
    reader: slot("reader"),
    tools: slot("tools"),
    taskModal: slot("task-modal"),
    subtaskModal: slot("subtask-modal"),
    confirmDialog: slot("confirm-dialog"),
    shell: appElement.querySelector("#board-shell"),
  };
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

export async function bootLegacyBoard(options = {}) {
  const appElement = options.mountElement instanceof HTMLElement
    ? options.mountElement
    : document.querySelector("#app");

  if (!(appElement instanceof HTMLElement)) {
    throw new Error("Board runtime could not find its mount element.");
  }

  try {
    applyTheme(readThemePreference());
    const runtimeSession = resolveRuntimeSession();
    if (runtimeSession.shouldScrubAddressBar) scrubTokenFromAddressBar();

    // Always fetch snapshot client-side. The bootstrap script in index.html
    // carries the workspace name and auth token; the snapshot is fetched via /api/snapshot
    // so index.html stays small and never carries board data in its HTML body.
    const response = await fetch("/api/snapshot");
    if (!response.ok) {
      throw new Error(`Board snapshot request failed with status ${response.status}`);
    }
    const payload = await response.json();
    if (!payload?.ok) throw new Error(payload?.error?.message || "Board request failed");
    const snapshotPayload = payload?.data?.snapshot ?? {};

    const snapshot = normalizeSnapshot(snapshotPayload);

    // Create store and API
    const model = createStore(snapshot, { normalizeSnapshot });
    const slots = createBoardShell(appElement);
    const workspaceName = readJsonScript("trekoon-board-bootstrap")?.workspaceName;
    const reader = createReadingWorkspace(slots.reader);
    const boardSearch = createBoardSearch();

    // Mount components
    const topBar = createTopBar().mount(slots.topbar);
    const workspace = createWorkspace().mount(slots.workspace);
    const taskModal = createTaskModal().mount(slots.taskModal);
    const subtaskModal = createSubtaskModal().mount(slots.subtaskModal);
    const notice = createNotice().mount(slots.notice);
    const confirmDialog = createConfirmDialog().mount(slots.confirmDialog);
    const epicsOverview = createEpicsOverview().mount(slots.epicsOverview);

    // Pending confirm state for destructive actions
    let pendingConfirm = null;
    let activeOverlay = null;
    const overlayOpeners = new Map();
    let returningFrom = null;
    let mutationOpener = null;
    let previousBodyOverflow = "";
    let previousBodyPaddingRight = "";
    let scrollLockDepth = 0;

    const backgroundSlots = [
      slots.topbar,
      slots.epicsOverview,
      slots.tasksRoot,
    ];

    function setOverlayOpener(kind, element) {
      overlayOpeners.set(kind, rememberControl(element || document.activeElement));
    }

    function restoreOverlayFocus() {
      if (!returningFrom) return;
      const target = overlayOpeners.get(returningFrom)?.();
      overlayOpeners.delete(returningFrom);
      returningFrom = null;
      if (target?.isConnected && !target.closest("[inert]")) target.focus({ preventScroll: true });
    }

    function lockBackgroundScroll() {
      if (scrollLockDepth > 0) {
        scrollLockDepth += 1;
        return;
      }
      previousBodyOverflow = document.body.style.overflow;
      previousBodyPaddingRight = document.body.style.paddingRight;
      const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.classList.add("board-scroll-locked");
      document.body.classList.add("board-scroll-locked");
      document.body.style.overflow = "hidden";
      if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;
      scrollLockDepth = 1;
    }

    function unlockBackgroundScroll() {
      if (scrollLockDepth === 0) return;
      scrollLockDepth -= 1;
      if (scrollLockDepth > 0) return;
      document.documentElement.classList.remove("board-scroll-locked");
      document.body.classList.remove("board-scroll-locked");
      document.body.style.overflow = previousBodyOverflow;
      document.body.style.paddingRight = previousBodyPaddingRight;
    }

    function setBackgroundInert(isInert) {
      for (const slot of backgroundSlots) {
        if (!(slot instanceof HTMLElement)) continue;
        if (isInert) {
          slot.inert = true;
          slot.setAttribute("aria-hidden", "true");
        } else {
          slot.inert = false;
          slot.removeAttribute("aria-hidden");
        }
      }
    }

    function getActiveOverlayElement() {
      return slots.confirmDialog.querySelector("[data-overlay-root]")
        || slots.subtaskModal.querySelector("[data-overlay-root]")
        || slots.taskModal.querySelector("[data-overlay-root]")
        || null;
    }

    function focusOverlay(overlay) {
      if (!(overlay instanceof HTMLElement)) return;
      const autofocusTarget = overlay.querySelector("[data-overlay-initial-focus]");
      if (autofocusTarget instanceof HTMLElement && isFocusableElement(autofocusTarget)) {
        autofocusTarget.focus({ preventScroll: true });
        return;
      }
      overlay.focus({ preventScroll: true });
    }

    const overlayFocusTrap = createOverlayFocusTrap({
      doc: document,
      onTabKey: (event) => trapOverlayFocus(event),
      onFocusIn: (event) => containOverlayFocus(event),
    });

    function syncOverlayEnvironment() {
      const hadOverlay = activeOverlay instanceof HTMLElement;
      const nextOverlay = getActiveOverlayElement();
      for (const layer of [slots.taskModal, slots.subtaskModal]) {
        layer.inert = Boolean(nextOverlay && layer.firstElementChild && !layer.contains(nextOverlay));
      }
      const noticeHost = nextOverlay || slots.shell;
      if (slots.notice.parentElement !== noticeHost) noticeHost.prepend(slots.notice);
      if (nextOverlay === activeOverlay) {
        return;
      }

      if (nextOverlay) {
        activeOverlay = nextOverlay;
        if (!hadOverlay) {
          lockBackgroundScroll();
          setBackgroundInert(true);
        }
        // Attach the document-level focus trap only while an overlay is actually
        // open. This avoids the microtask window where Tab keydowns get swallowed
        // by a stale handler with no overlay to confine to.
        overlayFocusTrap.attach();
        queueMicrotask(() => {
          if (nextOverlay !== activeOverlay) return;
          restoreOverlayFocus();
          if (!nextOverlay.contains(document.activeElement)) focusOverlay(nextOverlay);
        });
        return;
      }

      activeOverlay = null;
      if (hadOverlay) {
        unlockBackgroundScroll();
        setBackgroundInert(false);
      }
      overlayFocusTrap.detach();
      queueMicrotask(() => restoreOverlayFocus());
    }

    function trapOverlayFocus(event) {
      if (event.key !== "Tab" || !(activeOverlay instanceof HTMLElement)) return;
      const focusableElements = getFocusableElements(activeOverlay);
      if (focusableElements.length === 0) {
        event.preventDefault();
        activeOverlay.focus({ preventScroll: true });
        return;
      }

      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      const current = document.activeElement;

      if (event.shiftKey) {
        if (current === first || !activeOverlay.contains(current)) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
        return;
      }

      if (current === last || !activeOverlay.contains(current)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    }

    function containOverlayFocus(event) {
      if (!(activeOverlay instanceof HTMLElement)) return;
      if (!activeOverlay.isConnected || activeOverlay.contains(event.target)) return;
      const [firstFocusable] = getFocusableElements(activeOverlay);
      (firstFocusable || activeOverlay).focus({ preventScroll: true });
    }

    function closeTopmostDisclosure() {
      const topmost = activeOverlay
        ? activeOverlay.querySelector("details[open]:focus-within")
        : [...slots.shell.querySelectorAll("details[open]")].filter(el => el.getClientRects().length).at(-1);
      if (!(topmost instanceof HTMLDetailsElement)) {
        return false;
      }

      topmost.open = false;
      const summary = topmost.querySelector("summary");
      if (summary instanceof HTMLElement) {
        summary.focus({ preventScroll: true });
      }
      return true;
    }

    function dismissSearch(boardState, activeElement) {
      const searchInput = document.querySelector("#board-search-input");
      if (!(searchInput instanceof HTMLInputElement)) {
        return false;
      }

      const searchHasValue = boardState.search.trim().length > 0;
      const pendingSearchHasValue = searchInput.value.trim().length > 0;
      const searchIsFocused = activeElement === searchInput;
      if (!searchHasValue && !pendingSearchHasValue && !searchIsFocused) {
        return false;
      }

      if (searchHasValue || pendingSearchHasValue) {
        searchInput.value = "";
        actions.clearSearch();
      }

      searchInput.blur();
      return true;
    }

    // Focus-trap listeners are attached lazily by syncOverlayEnvironment when an
    // overlay actually opens (and detached when it closes), so plain Tab outside
    // any overlay reaches normal browser flow.

    // Render cycle
    function rerender() {
      const searchFocused = boardSearch.focused;
      const store = model.store;
      const focused = document.activeElement;
      const noticeFocus = slots.notice.contains(focused) ? rememberControl(focused) : null;
      if (store.isMutating && !noticeFocus && focused?.matches("button, input, select, textarea")) {
        mutationOpener = rememberControl(focused);
      }
      const boardState = model.getBoardState();
      const screen = boardState.screen;
      const selectedTask = boardState.selectedTask;
      const selectedSubtask = boardState.selectedSubtask;
      const review = boardState.taskModalOpen && boardState.selectedEpic?.pilot?.tasks.find(task => task.id === selectedTask?.id);
      const taskModalOpen = shouldUseTaskModal(boardState) && !review;
      const subtaskModalOpen = shouldUseSubtaskModal(boardState);
      const pane = boardState.pane;
      const focusTask = model.getTaskById(boardState.focusTaskId || (!review && boardState.selectedTaskId));

      // Layout toggles
      const showTasks = screen === "tasks" && boardState.selectedEpic;
      slots.epicsOverview.style.display = showTasks ? "none" : "";
      slots.tasksRoot.style.display = showTasks ? "" : "none";

      slots.reader.hidden = pane === "tools" && !review;
      slots.tools.hidden = pane !== "tools" || Boolean(review);

      if (!showTasks && pendingConfirm) {
        pendingConfirm = null;
        confirmDialog.update(null);
      }

      if (!showTasks || !taskModalOpen) {
        taskModal.update(null);
      }

      if (!showTasks || !taskModalOpen || !subtaskModalOpen) {
        subtaskModal.update(null);
      }

      document.title = showTasks ? `${boardState.selectedEpic.title} · Trekoon` : "Epics · Trekoon";
      topBar.update({ workspaceName, screen, theme: store.theme });

      notice.update({
        notice: store.notice,
        onDismiss() { store.notice = null; rerender(); },
        onRetry() {
          const didRetry = api.retryLastFailedMutation();
          if (!didRetry) {
            store.notice = {
              type: "error",
              title: "Retry unavailable",
              message: "The failed action is no longer available. Repeat the change from the board.",
            };
          }
          rerender();
        },
      });

      if (showTasks) {
        reader.update(boardState.selectedEpic, focusTask, store.snapshot, pane, review, {
          subtasks: selectedTask?.subtasks, selectedSubtaskId: selectedSubtask?.id,
          notice: store.notice, isMutating: store.isMutating,
        });
        thread.update(pane === "tools" ? null : { epic: boardState.selectedEpic, task: focusTask, snapshot: store.snapshot });
        if (pane === "tools") workspace.update({
          selectedEpic: boardState.selectedEpic,
          selectedTask,
          searchScope: boardState.searchScope,
          snapshotEpics: store.snapshot.epics,
          store,
          activeTaskGroups: boardState.activeTaskGroups,
          activeTasks: boardState.activeTasks,
          recentlyDoneTasks: boardState.recentlyDoneTasks,
          visibleTasks: boardState.visibleTasks,
        });

        taskModal.update(taskModalOpen ? {
          task: selectedTask,
          notice: store.notice,
          epics: store.snapshot.epics,
          snapshot: store.snapshot,
          isMutating: store.isMutating,
        } : null);
      } else {
        thread.update(null);
        epicsOverview.update({ store });
      }

      const searchArea = !showTasks ? slots.epicsOverview : pane === "tools" ? slots.workspace : null;
      const searchScope = showTasks ? boardState.selectedEpicId : pane;
      const searchLabel = showTasks ? "Search tasks in this epic" : pane === "archive" ? "Search completed epics" : "Search epics";
      boardSearch.update(searchArea?.querySelector("[data-search-host]"), searchScope, searchLabel, store.search, searchFocused);

      subtaskModal.update(showTasks && taskModalOpen && subtaskModalOpen ? {
        subtask: selectedSubtask,
        isMutating: store.isMutating,
      } : null);

      syncOverlayEnvironment();
      if (noticeFocus) {
        const target = noticeFocus() || mutationOpener?.();
        if (target?.isConnected && !target.disabled && !target.closest("[inert]")) target.focus({ preventScroll: true });
        else (activeOverlay || slots.tools.querySelector("[data-pane=conversation]"))?.focus({ preventScroll: true });
      }
    }

    const api = createApi(model, { sessionToken: runtimeSession.token, rerender });

    const thread = createConversationThread({ api, model }).mount(reader.threadHost);

    // Subscribe to /api/snapshot/stream so external CLI writes (picked up by
    // the WAL watcher) and concurrent-tab mutations are reflected in this
    // board within ~1s without manual refresh. applySnapshotDelta is idempotent
    // so re-receiving deltas already applied via mutation responses is safe.
    // Capture the handle so we can tear it down on page unload (and so tests
    // and future teardown paths can dispose the EventSource).
    const snapshotSubscription = subscribeSnapshotStream(model, {
      sessionToken: runtimeSession.token,
      rerender,
    });
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const disposeSnapshotSubscription = () => {
        snapshotSubscription.dispose();
      };
      window.addEventListener("beforeunload", disposeSnapshotSubscription, { once: true });
      window.addEventListener("pagehide", disposeSnapshotSubscription, { once: true });
    }

    // Actions for delegation
    const actions = createBoardActions({
      model,
      api,
      rerender,
      normalizeSnapshot,
      normalizeStatus,
      applyTheme,
      closeTopmostDisclosure,
      dismissSearch,
      hasOpenOverlay: () => activeOverlay instanceof HTMLElement,
      closeActiveOverlay: () => {
        if (pendingConfirm) {
          returningFrom = "confirm";
          pendingConfirm = null;
          confirmDialog.update(null);
          syncOverlayEnvironment();
          return;
        }

        if (model.getBoardState().selectedSubtaskId) {
          returningFrom = "subtask";
          actions.closeSubtask();
          return;
        }

        if (model.getBoardState().selectedTaskId) {
          returningFrom = "task";
          actions.closeTask();
        }
      },
      focusSearch: () => document.querySelector("#board-search-input")?.focus({ preventScroll: true }),
      focusTaskDetail: () => document.querySelector(".board-drawer, .board-task-modal")?.scrollIntoView({ block: "nearest", behavior: getScrollBehavior() }),
      searchFocusKeys: SEARCH_FOCUS_KEYS,
    });

    const reviewNav = createReviewNavigation({ model, slots, actions, reader });

    // Event delegation
    createDelegation(appElement, {
      thread,
      isMutating: () => model.store.isMutating,
      deleteSubtask: (id, opener) => {
        setOverlayOpener("confirm", opener);
        pendingConfirm = { action: () => actions.deleteSubtask(id), title: "Remove subtask", message: `Remove “${model.getSubtaskById(id)?.title || id}” from this task? This cannot be undone.` };
        confirmDialog.update({ open: true, title: pendingConfirm.title, message: pendingConfirm.message, confirmLabel: "Remove", cancelLabel: "Cancel", tone: "destructive" });
        syncOverlayEnvironment();
      },
      removeDependency: (src, dep, opener) => {
        setOverlayOpener("confirm", opener);
        pendingConfirm = { action: () => actions.removeDependency(src, dep), title: "Remove dependency", message: `Remove “${model.getTaskById(dep)?.title || model.getSubtaskById(dep)?.title || dep}” as a prerequisite?` };
        confirmDialog.update({ open: true, title: pendingConfirm.title, message: pendingConfirm.message, confirmLabel: "Remove", cancelLabel: "Cancel", tone: "destructive" });
        syncOverlayEnvironment();
      },
      openSubtask: (id, opener) => {
        setOverlayOpener("subtask", opener);
        actions.openSubtask(id);
      },
      closeSubtask: () => {
        returningFrom = "subtask";
        actions.closeSubtask();
      },
      closeTask: () => {
        returningFrom = "task";
        actions.closeTask();
      },
      showEpics: () => { actions.showEpics(); slots.epicsOverview.querySelector("h1")?.focus(); },
      copyProof,
      returnReview: reviewNav.close,
      reviewSubtask: reviewNav.selectChild,
      scopeTask: (id) => {
        if (reviewNav.active() && id) { reviewNav.open(id); return; }
        if (model.store.pane === "plan") {
          rememberPlanRow(model.store, id);
          reader.rememberPlanPosition(model.store.selectedEpicId);
        }
        actions.scopeTask(id);
        reader.focus("conversation", id);
      },
      setPane: (pane) => {
        if (reviewNav.setPane(pane)) return;
        if (pane === "archive") document.querySelector("#board-search-input")?.focus();
        else if (pane === "tools") slots.tools.querySelector("button")?.focus();
        else reader.focus(pane, model.store.focusTaskId, model.store.selectedEpicId);
      },
      showBoard: () => actions.showBoard(),
      scrollToDetail: () => document.querySelector(".board-drawer, .board-task-modal")?.scrollIntoView({ block: "nearest", behavior: getScrollBehavior() }),
      setView: (view) => actions.setView(view),
      copyEpicId: (id) => actions.copyEpicId(id),
      toggleTheme: () => {
        actions.toggleTheme();
        slots.topbar.querySelector('[data-action="toggle-theme"]')?.focus({ preventScroll: true });
      },
      toggleNotesPanel: () => actions.toggleNotesPanel(),
      dismissNotice: () => { model.store.notice = null; rerender(); },
      confirmDelete: () => {
        if (pendingConfirm) {
          returningFrom = "confirm";
          pendingConfirm.action();
          pendingConfirm = null;
          confirmDialog.update(null);
          syncOverlayEnvironment();
        }
      },
      cancelDelete: () => {
        returningFrom = "confirm";
        pendingConfirm = null;
        confirmDialog.update(null);
        syncOverlayEnvironment();
      },
      openEpic: (id) => {
        window.history.replaceState({ ...window.history.state, epicResult: id }, "");
        actions.openEpic(id);
        slots.reader.querySelector("h1")?.focus();
      },
      selectEpic: (id) => {
        actions.selectEpic(id);
        slots.reader.querySelector("h1")?.focus();
      },
      skipContent: () => {
        const heading = [...slots.shell.querySelectorAll("h1, h2")].find(el => el.getClientRects().length);
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      },
      selectTask: (id, opener, section = false) => {
        if (model.getBoardState().selectedEpic?.pilot?.tasks.some(task => task.id === id)) {
          reviewNav.open(id, opener, section, section ? model.getTaskById(id)?.subtasks[0]?.id : null);
          return;
        }
        setOverlayOpener("task", opener);
        actions.selectTask(id);
      },
      updateSearch: (value) => actions.updateSearch(value),
      steerPilot: (epicId, taskId, revision, instruction) => api.steerPilot(epicId, taskId, revision, instruction),
      submitTaskForm: (id, data) => actions.submitTaskForm(id, data),
      submitSubtaskForm: (id, data) => actions.submitSubtaskForm(id, data),
      submitCreateSubtask: (id, data) => actions.submitCreateSubtask(id, data),
      addDependency: (src, data) => actions.addDependency(src, data),
      dropTaskStatus: (id, status) => actions.dropTaskStatus(id, status),
      getTaskStatus: (id) => actions.getTaskStatus(id),
      setDragFeedback: (feedback) => actions.setDragFeedback(feedback),
      changeEpicStatus: (epicId, status) => actions.changeEpicStatus(epicId, status),
      bulkSetStatus: (epicId, status) => actions.bulkSetStatus(epicId, status),
      toggleEpicStatusFilter: (status) => actions.toggleEpicStatusFilter(status),
      toggleTaskStatusFilter: (status) => actions.toggleTaskStatusFilter(status),
      resetEpicFilter: () => actions.resetEpicFilter(),
      resetTaskFilter: () => actions.resetTaskFilter(),
      loadMoreDoneEpics: () => actions.loadMoreDoneEpics(),
      loadMoreDoneTasks: () => actions.loadMoreDoneTasks(),
      handleKeydown: (event) => actions.handleKeydown(event),
    });

    // URL hash sync
    syncUrlHash(model, {
      beforeRestore: actions.cancelPendingSearch,
      onRestore: () => {
        rerender();
        const state = model.getBoardState();
        if (state.screen === "epics" && window.history.state?.epicResult) {
          const id = CSS.escape(window.history.state.epicResult);
          const result = slots.epicsOverview.querySelector(`[data-open-epic="${id}"]`);
          (result || slots.epicsOverview.querySelector("h1"))?.focus({ preventScroll: true });
        }
        if (state.screen === "tasks" && !reviewNav.restore(state) && !state.taskModalOpen && (state.pane === "plan" || state.focusTaskId)) {
          reader.focus(state.pane, state.focusTaskId, state.selectedEpicId);
        }
      },
    });

    // Initial render
    applyTheme(model.store.theme);
    rerender();
  } catch (error) {
    appElement.innerHTML = `
      <section class="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-10 sm:px-6">
        <div class="${panelClasses("w-full p-8 text-center")}">
          <div class="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-300 ring-1 ring-red-500/20">
            ${renderIcon("warning", "text-[22px]")}
          </div>
          <span class="${sectionLabelClasses()}">Board error</span>
          <h1 class="mt-2 text-3xl font-semibold tracking-tight text-[var(--board-text)]">Could not load the board snapshot</h1>
          <p class="mx-auto mt-3 max-w-2xl text-sm leading-6 text-[var(--board-text-muted)] sm:text-base">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
        </div>
      </section>
    `;
  }
}

if (window.__TREKOON_BOARD_BOOTSTRAP__ !== "main") {
  void bootLegacyBoard();
}
