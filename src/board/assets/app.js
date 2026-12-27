import { createBoardActions } from "./state/actions.js";
import { BOARD_SESSION_HELP, createApi, subscribeSnapshotStream } from "./state/api.js";
import { applyTheme, createStore, readThemePreference } from "./state/store.js";
import { normalizeSnapshot, normalizeStatus } from "./state/utils.js";
import { syncUrlHash } from "./state/url.js";
import { createBoardScroll } from "./runtime/board-scroll.js";
import { createDelegation } from "./runtime/delegation.js";
import { rememberControl } from "./runtime/control-focus.js";
import { createOverlayFocusTrap } from "./runtime/focus-trap.js";
import { createSidebarDrawer } from "./runtime/sidebar.js";
import { createTaskFollow } from "./runtime/task-follow.js";
import { boardViewTitle, createBoardSearch, createEpicHeader, createRail, createTopBar } from "./components/TopBar.js";
import { createConversationThread } from "./components/ConversationThread.js";
import { copyProof } from "./components/ReviewedDetail.js";
import { createReadingWorkspace } from "./components/ReadingWorkspace.js";
import { createWorkspace } from "./components/Workspace.js";
import { createTaskStatus } from "./components/TaskStatus.js";
import { createTaskModal } from "./components/TaskModal.js";
import { createSubtaskModal } from "./components/SubtaskModal.js";
import { createNotice } from "./components/Notice.js";
import { createEpicArchive } from "./components/EpicArchive.js";
import { createConfirmDialog } from "./components/ConfirmDialog.js";
import { createEpicSidebar, createEpicsOverview, updateEpicCopyFeedback } from "./components/EpicsOverview.js";
import { createIdeasList } from "./components/IdeasList.js";
import { createIdeaModal } from "./components/IdeaModal.js";
import { copyIdeaPrompt } from "./components/IdeaPrompt.js";
import { frameIcon } from "./components/FrameIcon.js";
import { panelClasses, sectionLabelClasses, escapeHtml, shouldUseTaskModal, shouldUseSubtaskModal } from "./components/helpers.js";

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
      <div class="frame-body">
        <nav data-slot="rail" class="frame-rail" aria-label="Workspace"></nav>
        <aside data-slot="sidebar" id="epic-sidebar" aria-label="Epics and ideas"></aside>
        <div data-slot="divider" class="frame-divider" role="separator" aria-orientation="vertical"
          aria-controls="epic-sidebar" aria-label="Epics sidebar width" tabindex="0"
          title="Drag or use arrow keys to resize. Double-click or press Enter to reset."></div>
        <div data-slot="content" class="frame-main">
          <div data-slot="heading"></div>
          <div data-slot="movement" hidden>
            <span role="status" aria-atomic="true"></span>
            <button type="button" class="task-tool" data-move-action="locate">Show on board</button>
            <button type="button" class="task-tool" data-move-action="restore">Restore filters</button>
            <button type="button" class="task-tool" data-move-action="dismiss" aria-label="Dismiss movement notice">×</button>
          </div>
          <div data-slot="epics-overview"></div>
          <div data-slot="ideas" hidden></div>
          <div data-slot="tasks-root" hidden>
            <div data-slot="reader" data-board-scroll="reader"></div>
            <div data-slot="tools" hidden><div data-slot="workspace" data-board-scroll="workspace"></div></div>
          </div>
        </div>
      </div>
      <dialog data-slot="drawer" aria-label="Epics and ideas"></dialog>
      <div data-slot="idea-modal"></div>
      <div data-slot="task-modal"></div>
      <div data-slot="subtask-modal"></div>
      <div data-slot="archive-dialog"></div>
      <div data-slot="confirm-dialog"></div>
    </div>
  `;

  const slot = (name) => appElement.querySelector(`[data-slot="${name}"]`);
  return {
    notice: slot("notice"),
    topbar: slot("topbar"),
    heading: slot("heading"),
    movement: slot("movement"),
    rail: slot("rail"),
    sidebar: slot("sidebar"),
    divider: slot("divider"),
    drawer: slot("drawer"),
    content: slot("content"),
    epicsOverview: slot("epics-overview"),
    ideas: slot("ideas"),
    ideaModal: slot("idea-modal"),
    tasksRoot: slot("tasks-root"),
    workspace: slot("workspace"),
    reader: slot("reader"),
    tools: slot("tools"),
    taskModal: slot("task-modal"),
    subtaskModal: slot("subtask-modal"),
    archiveDialog: slot("archive-dialog"),
    confirmDialog: slot("confirm-dialog"),
    shell: appElement.querySelector("#board-shell"),
  };
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

export async function bootBoard(appElement) {
  try {
    applyTheme(readThemePreference());
    scrubTokenFromAddressBar();

    // Always fetch snapshot client-side. The bootstrap script in index.html
    // carries the workspace name and auth token; the snapshot is fetched via /api/snapshot
    // so index.html stays small and never carries board data in its HTML body.
    const response = await fetch("/api/snapshot");
    if (response.status === 401) throw new Error(BOARD_SESSION_HELP);
    if (!response.ok) {
      throw new Error(`Board snapshot request failed with status ${response.status}`);
    }
    const payload = await response.json();
    if (!payload?.ok) throw new Error(payload?.error?.message || "Board request failed");
    const snapshotPayload = payload?.data?.snapshot ?? {};

    const model = createStore(snapshotPayload);
    const slots = createBoardShell(appElement);
    const workspaceName = readJsonScript("trekoon-board-bootstrap")?.workspaceName || "Repository";
    const boardSearch = createBoardSearch();
    const preserveScroll = createBoardScroll(slots.tasksRoot);
    const follow = createTaskFollow(model, slots);

    // Mount components
    const topBar = createTopBar().mount(slots.topbar);
    const heading = createEpicHeader().mount(slots.heading);
    const rail = createRail().mount(slots.rail);
    const sidebar = createEpicSidebar().mount(slots.sidebar);
    const drawer = createSidebarDrawer(slots, model);
    const workspace = createWorkspace().mount(slots.workspace);
    const taskModal = createTaskModal().mount(slots.taskModal);
    const subtaskModal = createSubtaskModal().mount(slots.subtaskModal);
    const notice = createNotice().mount(slots.notice);
    const confirmDialog = createConfirmDialog().mount(slots.confirmDialog);
    const epicsOverview = createEpicsOverview().mount(slots.epicsOverview);
    const ideasList = createIdeasList().mount(slots.ideas);

    // Pending confirm state for destructive actions
    let pendingConfirm = null;
    let activeOverlay = null;
    const overlayOpeners = new Map();
    let returningFrom = null;
    let mutationOpener = null;
    let previousBodyOverflow = "";
    let previousBodyPaddingRight = "";

    const backgroundSlots = [
      slots.topbar,
      slots.rail,
      slots.sidebar,
      slots.divider,
      slots.content,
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
      else if (!activeOverlay && document.activeElement === document.body) slots.heading.querySelector("h1")?.focus({ preventScroll: true });
    }

    function lockBackgroundScroll() {
      previousBodyOverflow = document.body.style.overflow;
      previousBodyPaddingRight = document.body.style.paddingRight;
      const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      document.documentElement.classList.add("board-scroll-locked");
      document.body.classList.add("board-scroll-locked");
      document.body.style.overflow = "hidden";
      if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function unlockBackgroundScroll() {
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
      return slots.archiveDialog.querySelector("[data-overlay-root]")
        || slots.confirmDialog.querySelector("[data-overlay-root]")
        || slots.ideaModal.querySelector("[data-overlay-root]")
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
      for (const layer of [slots.taskModal, slots.subtaskModal, slots.ideaModal]) {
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
        : [...slots.content.querySelectorAll("details[open]")].filter(el => el.getClientRects().length).at(-1);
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

    function dismissSearch(_boardState, activeElement) {
      const searchInput = document.querySelector("#board-search-input");
      if (!(searchInput instanceof HTMLInputElement)) {
        return false;
      }

      const searchHasValue = searchInput.value.trim().length > 0;
      const searchIsFocused = activeElement === searchInput;
      if (!searchHasValue && !searchIsFocused) {
        return false;
      }

      if (searchHasValue) {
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
    function rerender({ resetFormIds } = {}) {
      const focused = document.activeElement;
      const destination = follow.track(focused, actions);
      const restoreScroll = preserveScroll(model.store);
      const searchFocused = boardSearch.focused;
      const store = model.store;
      const noticeFocus = slots.notice.contains(focused) ? rememberControl(focused) : null;
      if (store.isMutating && !noticeFocus && focused?.matches("button, input, select, textarea")) {
        mutationOpener = rememberControl(focused);
      }
      const boardState = model.getBoardState();
      const screen = boardState.screen;
      const selectedTask = boardState.selectedTask;
      const selectedSubtask = boardState.selectedSubtask;
      const review = boardState.taskModalOpen && boardState.selectedEpic?.pilot?.tasks.find(task => task.id === selectedTask?.id);
      const taskModalOpen = shouldUseTaskModal(boardState);
      const subtaskModalOpen = shouldUseSubtaskModal(boardState);
      const pane = boardState.pane;
      const focusTask = model.getTaskById(boardState.focusTaskId);
      const threadScope = screen === "tasks" && (taskModalOpen || pane === "conversation") ? {
        epic: boardState.selectedEpic, task: taskModalOpen ? selectedTask : focusTask, snapshot: store.snapshot,
      } : null;
      thread.rememberReading(threadScope);

      // Layout toggles
      const showTasks = screen === "tasks" && boardState.selectedEpic;
      slots.epicsOverview.hidden = screen !== "epics";
      slots.ideas.hidden = screen !== "ideas";
      slots.tasksRoot.hidden = !showTasks;

      slots.reader.hidden = pane === "tools";
      slots.tools.hidden = pane !== "tools";

      archive.update(screen, pane);
      const showIdea = screen === "ideas" && boardState.ideaModalOpen;
      if (pendingConfirm && (pendingConfirm.ideaId
        ? !showIdea || pendingConfirm.ideaId !== boardState.selectedIdeaId
        : !showTasks || !taskModalOpen)) {
        pendingConfirm = null;
        confirmDialog.update(null);
      }

      if (slots.ideaModal.firstElementChild && !showIdea) {
        if (screen === "ideas") returningFrom = "idea";
        else overlayOpeners.delete("idea");
      }
      ideaModal.update(showIdea ? boardState : null, store.snapshot);

      if (!showTasks || !taskModalOpen) {
        if (taskModal.threadParent) {
          returningFrom = destination ? null : "task";
          if (destination) overlayOpeners.delete("task");
        }
        taskModal.update(null);
      }

      if (!showTasks || !taskModalOpen || !subtaskModalOpen) {
        if (taskModalOpen && slots.subtaskModal.firstElementChild) returningFrom = "subtask";
        subtaskModal.update(null);
      }

      document.title = `Trekoon · ${workspaceName} · ${boardViewTitle(boardState)}`;
      const restoreNavFocus = [slots.rail, slots.heading, slots.epicsOverview].some(slot => slot.contains(focused))
        ? rememberControl(focused) : null;
      topBar.update({ theme: store.theme, screen });
      drawer.update();
      sidebar.update({ store, workspaceName });
      heading.update({ state: boardState, workspaceName });
      rail.update(boardState);

      notice.update({
        notice: store.copyFeedback?.error ?? store.notice,
        onDismiss: actions.dismissNotice,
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
        reader.update(boardState.selectedEpic, focusTask, store.snapshot, pane);
        if (pane === "tools") workspace.update({
          selectedEpic: boardState.selectedEpic,
          selectedTask,
          store,
          taskGroups: boardState.taskGroups,
          hiddenFinished: boardState.hiddenFinished,
        });

        taskModal.update(taskModalOpen ? {
          task: selectedTask, epic: boardState.selectedEpic, review, api, notice: store.notice, resetFormIds,
          visibleTasks: boardState.visibleTasks,
          selectedRevision: boardState.selectedRevision, selectedSubtaskId: selectedSubtask?.id,
          snapshot: store.snapshot,
          isMutating: store.isMutating,
        } : null);
      } else if (screen === "ideas") {
        ideasList.update(boardState);
        // Back, Forward and direct links have no click target to remember.
        if (showIdea && !overlayOpeners.has("idea")) {
          const row = slots.ideas.querySelector(`[data-open-idea="${CSS.escape(boardState.selectedIdeaId)}"]`);
          setOverlayOpener("idea", row || slots.heading.querySelector("h1"));
        }
      } else {
        epicsOverview.update({ store });
      }
      updateEpicCopyFeedback(showTasks ? slots.heading : slots.epicsOverview, store.copyFeedback);

      // Keep one composer and move its host between Activity and the task window.
      const parent = taskModal.threadParent || activity;
      if (reader.threadHost.parentElement !== parent) parent.append(reader.threadHost);
      thread.update(threadScope);

      restoreNavFocus?.()?.focus({ preventScroll: true });
      boardSearch.update(slots.topbar.querySelector("[data-search-host]"), store, searchFocused);

      subtaskModal.update(showTasks && taskModalOpen && subtaskModalOpen && !review ? {
        subtask: selectedSubtask, resetFormIds,
        isMutating: store.isMutating,
      } : null);

      restoreScroll();
      syncOverlayEnvironment();
      follow.paint(destination);
      status.update();
      if (noticeFocus) {
        const target = noticeFocus() || mutationOpener?.();
        if (target?.isConnected && !target.disabled && !target.closest("[inert]")) target.focus({ preventScroll: true });
        else (activeOverlay || slots.heading.querySelector("[data-pane=conversation]"))?.focus({ preventScroll: true });
      }
    }

    const api = createApi(model, { rerender });

    const reader = createReadingWorkspace(slots.reader, api);
    const activity = reader.threadHost.parentElement;
    const archive = createEpicArchive({
      model, api,
      onChange(open) {
        if (!open && activeOverlay) returningFrom = "archive";
        rerender();
      },
    }).mount(slots.archiveDialog);
    const status = createTaskStatus({ model, api });
    const thread = createConversationThread({ api, model, status }).mount(reader.threadHost);

    // Subscribe to /api/snapshot/stream so external CLI writes (picked up by
    // the WAL watcher) and concurrent-tab mutations are reflected in this
    // board within ~1s without manual refresh. applySnapshotDelta is idempotent
    // so re-receiving deltas already applied via mutation responses is safe.
    // Capture the handle so we can tear it down on page unload (and so tests
    // and future teardown paths can dispose the EventSource).
    const snapshotSubscription = subscribeSnapshotStream(model, {
      rerender,
    });
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const disposeSnapshotSubscription = () => {
        drawer.unmount();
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
        if (slots.archiveDialog.firstElementChild) return archive.cancel();
        if (pendingConfirm) {
          returningFrom = "confirm";
          pendingConfirm = null;
          confirmDialog.update(null);
          syncOverlayEnvironment();
          return;
        }

        if (slots.ideaModal.firstElementChild) {
          actions.closeIdea();
          return;
        }

        if (model.getBoardState().selectedSubtaskId) {
          if (slots.subtaskModal.firstElementChild) returningFrom = "subtask";
          actions.closeSubtask();
          return;
        }

        if (model.getBoardState().selectedTaskId) {
          returningFrom = "task";
          actions.closeTask();
        }
      },
      focusSearch: () => document.querySelector("#board-search-input")?.focus({ preventScroll: true }),
      focusTaskDetail: () => document.querySelector(".board-task-modal")?.scrollIntoView({ block: "nearest", behavior: getScrollBehavior() }),
      searchFocusKeys: SEARCH_FOCUS_KEYS,
    });

    const ideaModal = createIdeaModal(actions).mount(slots.ideaModal);

    // Event delegation
    createDelegation(appElement, {
      thread, status, archive,
      archiveEpic(button) {
        setOverlayOpener("archive", button);
        archive.open(button.dataset.archiveEpic);
      },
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
      sidebar: drawer,
      showEpics: () => { drawer.close(); actions.showEpics(); slots.heading.querySelector("h1")?.focus(); },
      showIdeas: () => { drawer.close(); actions.showIdeas(); slots.heading.querySelector("h1")?.focus(); },
      setIdeaStatus: status => actions.setIdeaStatus(status),
      editIdeaTitle: ideasList.edit,
      submitIdea: () => ideasList.submit(actions),
      selectIdea: (id, checked) => actions.selectIdea(id, checked),
      clearIdeaSelection: actions.clearIdeaSelection,
      copyIdeaPrompt: button => copyIdeaPrompt(button, model.store),
      openIdea: (id, opener) => {
        if (!model.store.ideaModalOpen) setOverlayOpener("idea", opener);
        actions.openIdea(id);
      },
      ideaModal,
      closeIdea: actions.closeIdea,
      refreshIdea: actions.refreshIdea,
      archiveIdea: opener => {
        const { ideaThread: idea } = model.getBoardState();
        if (idea?.status !== "open") return;
        setOverlayOpener("confirm", opener);
        pendingConfirm = { ideaId: idea.id, action: () => actions.archiveIdea(idea) };
        confirmDialog.update({ open: true, title: "Archive idea?", confirmLabel: "Archive idea",
          message: `“${idea.title}” and its comments will stay in Archived. You won’t be able to edit it or add comments.` });
        syncOverlayEnvironment();
      },
      clearIdeaSearch: () => { actions.clearSearch(); slots.topbar.querySelector("#board-search-input")?.focus(); },
      copyProof,
      taskPane: taskModal.pane,
      retryReview: taskModal.retry,
      reviewSubtask: (id) => {
        if (model.store.selectedSubtaskId === id) actions.closeSubtask();
        else actions.openSubtask(id);
      },
      showEpicActivity: () => {
        actions.setPane("conversation", { focusTaskId: null });
        reader.focus("conversation");
      },
      setPane: (pane) => {
        drawer.close();
        actions.setPane(pane);
        if (pane === "archive") document.querySelector("#board-search-input")?.focus();
      },
      setView: (view) => {
        actions.setView(view);
      },
      copyEpicId: (id) => actions.copyEpicId(id),
      toggleTheme: () => {
        actions.toggleTheme();
        slots.topbar.querySelector('[data-action="toggle-theme"]')?.focus({ preventScroll: true });
      },
      toggleNotesPanel: () => actions.toggleNotesPanel(),
      dismissNotice: actions.dismissNotice,
      confirmDelete: () => {
        if (pendingConfirm) {
          returningFrom = "confirm";
          const { action } = pendingConfirm;
          pendingConfirm = null;
          confirmDialog.update(null);
          syncOverlayEnvironment();
          action();
        }
      },
      cancelDelete: () => {
        returningFrom = "confirm";
        pendingConfirm = null;
        confirmDialog.update(null);
        syncOverlayEnvironment();
      },
      openEpic: (id) => {
        drawer.close();
        window.history.replaceState({ ...window.history.state, epicResult: id }, "");
        actions.openEpic(id);
        slots.heading.querySelector("h1")?.focus({ preventScroll: true });
      },
      skipContent: () => {
        const heading = [...slots.shell.querySelectorAll("h1, h2")].find(el => el.getClientRects().length);
        if (heading) { heading.tabIndex = -1; heading.focus(); }
      },
      selectTask: (id, opener, section = false) => {
        const revision = Number(opener?.dataset.revision) || null;
        const repeated = model.store.selectedTaskId === id && model.store.selectedRevision === revision;
        if (!model.store.taskModalOpen) setOverlayOpener("task", opener);
        const child = section ? model.getTaskById(id)?.subtasks[0]?.id : null;
        actions.selectTask(id, child, model.store.pane, revision);
        if (repeated && revision) taskModal.focusRevision(revision);
      },
      updateSearch: (value) => actions.updateSearch(value),
      clearActivitySearch: () => { actions.clearSearch(); slots.topbar.querySelector("#board-search-input")?.focus(); },
      steerPilot: (epicId, taskId, revision, instruction) => api.steerPilot(epicId, taskId, revision, instruction),
      submitTaskForm: (id, data) => actions.submitTaskForm(id, data),
      submitSubtaskForm: (id, data) => actions.submitSubtaskForm(id, data),
      submitCreateSubtask: (id, data) => actions.submitCreateSubtask(id, data),
      addDependency: (src, data) => actions.addDependency(src, data),
      dropTaskStatus: (id, status) => actions.dropTaskStatus(id, status),
      getTaskStatus: (id) => actions.getTaskStatus(id),
      setDragFeedback: (feedback) => actions.setDragFeedback(feedback),
      changeEpicStatus: (epicId, status) => actions.changeEpicStatus(epicId, status),
      setBoardOption: (key, value) => actions.setBoardOption(key, value),
      toggleBoardGroup: (key) => actions.toggleBoardGroup(key),
      jumpToAttention: () => workspace.jumpToAttention(model, actions),
      resetTaskFilter: () => actions.resetTaskFilter(),
      moveAction: kind => follow.handle(kind, actions),
      handleKeydown: (event) => { if (!slots.drawer.open) actions.handleKeydown(event); },
    });

    // URL hash sync
    syncUrlHash(model, {
      beforeRestore: () => { drawer.close(); actions.cancelPendingSearch(); },
      onRestore: () => {
        const state = model.getBoardState();
        const fromIdea = Boolean(slots.ideaModal.firstElementChild);
        if (state.ideaModalOpen && !fromIdea) overlayOpeners.delete("idea");
        rerender();
        if (fromIdea && state.screen === "tasks" && !state.taskModalOpen) {
          slots.heading.querySelector("h1")?.focus({ preventScroll: true });
        }
        if (state.screen === "epics" && window.history.state?.epicResult) {
          const id = CSS.escape(window.history.state.epicResult);
          const result = slots.epicsOverview.querySelector(`[data-open-epic="${id}"]`);
          (result || slots.heading.querySelector("h1"))?.focus({ preventScroll: true });
        }
        if (state.screen === "tasks" && !state.taskModalOpen && (state.pane === "plan" || state.focusTaskId)) {
          reader.focus(state.pane);
        }
      },
    });

    // Initial render
    rerender();
  } catch (error) {
    appElement.innerHTML = `
      <section class="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-10 sm:px-6">
        <div class="${panelClasses("w-full p-8 text-center")}">
          <div class="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-300 ring-1 ring-red-500/20">
            ${frameIcon("alert")}
          </div>
          <span class="${sectionLabelClasses()}">Board error</span>
          <h1 class="mt-2 text-3xl font-semibold tracking-tight text-[var(--board-text)]">Could not load the board snapshot</h1>
          <p class="mx-auto mt-3 max-w-2xl text-sm leading-6 text-[var(--board-text-muted)] sm:text-base">${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
        </div>
      </section>
    `;
  }
}
