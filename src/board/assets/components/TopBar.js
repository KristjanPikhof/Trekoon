import { IDEA_STATUSES, searchContext } from "../state/utils.js";
import { createSimpleComponent } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { epicCopyButton, epicStatus, progressText } from "./EpicsOverview.js";
import { escapeHtml } from "./helpers.js";

const TABS = [
  ["Overview", "grid", "plan"],
  ["List", "list", "list"],
  ["Board", "board", "kanban"],
  ["Activity", "activity", "conversation"],
];
const IDEA_ICONS = { open: "idea", planned: "layers", archived: "archive" };

function tabLabel(icon, label) {
  return `<span class="frame-symbol symbol-${icon}">${frameIcon(icon)}</span>${label}`;
}

function render({ theme, screen }) {
  const appearance = theme === "dark" ? "light" : "dark";
  return `<a href="#board-runtime-root" class="reader-skip" data-skip-content>Skip to content</a>
    <header class="frame-top">
      <div>
        <button class="frame-brand" data-nav="epics" aria-label="Trekoon, all epics" title="All epics"><img src="./trekoon.svg" width="18" height="18" alt=""><span>Trekoon</span></button>
        <button class="frame-action" data-nav="ideas" aria-label="Ideas" title="Ideas" ${screen === "ideas" ? 'aria-current="page"' : ""}>${frameIcon("idea")}</button>
        <button class="frame-action" data-toggle-sidebar aria-controls="epic-sidebar" aria-label="Toggle epic sidebar"
          aria-keyshortcuts="Shift+Enter" aria-description="Hold or press Shift+Enter to switch sides.">${frameIcon("sidebar")}</button>
      </div>
      <div class="frame-search">${frameIcon("search")}<div data-search-host></div><kbd>/</kbd></div>
      <button class="frame-action" data-action="toggle-theme" aria-label="Switch to ${appearance} mode" title="Switch to ${appearance} mode">${frameIcon(appearance === "light" ? "sun" : "moon")}</button>
    </header>`;
}

function renderTabs(state) {
  const current = state.pane === "tools" ? state.view : state.pane;
  return TABS.map(([label, icon, key]) => {
    const action = ["list", "kanban"].includes(key) ? "data-view" : "data-pane";
    return `<button ${action}="${key}" ${current === key ? 'aria-current="page"' : ""}>${tabLabel(icon, label)}</button>`;
  }).join("");
}

export function createRail() {
  return createSimpleComponent(({ screen, pane, lastOpenedEpicId }) => `
    <button data-nav="epics" aria-label="All epics" title="All epics" ${screen === "epics" && pane !== "archive" ? 'aria-current="page"' : ""}>${frameIcon("house")}</button>
    <button ${lastOpenedEpicId ? `data-open-epic="${escapeHtml(lastOpenedEpicId)}"` : "disabled"}
      aria-label="Last opened epic" title="Last opened epic" ${screen === "tasks" ? 'aria-current="page"' : ""}>${frameIcon("layers")}</button>
    <button data-nav="ideas" aria-label="Ideas" title="Ideas" ${screen === "ideas" ? 'aria-current="page"' : ""}>${frameIcon("idea")}</button>
    <hr><button data-pane="archive" aria-label="Archive" title="Archive" ${screen === "epics" && pane === "archive" ? 'aria-current="page"' : ""}>${frameIcon("archive")}</button>`);
}

export function boardViewTitle(state) {
  if (state.screen === "tasks" && state.selectedEpic) return state.selectedEpic.title;
  if (state.screen === "ideas") return "Ideas";
  return state.pane === "archive" ? "Archived epics" : "All epics";
}

function renderHeading({ state, workspaceName }) {
  const epic = state.screen === "tasks" && state.selectedEpic;
  const ideas = state.screen === "ideas";
  const title = escapeHtml(boardViewTitle(state));
  return `<div class="frame-crumb">
    <button data-nav="epics" class="frame-project" title="All epics">${frameIcon("folder")}<span>${escapeHtml(workspaceName)}</span></button>
    <span class="frame-slash">/</span>
    <span class="frame-symbol">${frameIcon(epic ? "layers" : ideas ? "idea" : "grid")}</span>
    <h1 tabindex="-1" title="${title}">${title}</h1>
    ${epic ? epicCopyButton(epic) : ""}
    ${epic ? '<div class="frame-progress" role="status" aria-atomic="true"><span class="frame-state"></span><span></span></div>' : ""}
  </div>
  ${ideas ? `<nav class="frame-tabs" aria-label="Idea status">${Object.entries(IDEA_STATUSES).map(([key, label]) =>
    `<button data-idea-status="${key}" ${state.ideaStatus === key ? 'aria-current="page"' : ""}>${tabLabel(IDEA_ICONS[key], label)}</button>`).join("")}</nav>` : ""}
  ${epic ? `<nav class="frame-tabs" aria-label="Epic views">${renderTabs(state)}</nav>` : ""}`;
}

export function createEpicHeader() {
  const heading = createSimpleComponent(renderHeading);
  let container;
  return {
    mount(el) { container = el; heading.mount(el); return this; },
    update(props) {
      // Keep the live region and focused tab mounted while the numbers change.
      heading.update(props);
      const progress = container.querySelector(".frame-progress");
      if (!progress) return;
      const epic = props.state.selectedEpic;
      const { phase, label } = epicStatus(epic);
      const count = progressText(epic);
      const [status, total] = progress.children;
      status.dataset.phase = phase;
      if (status.textContent !== label) status.textContent = label;
      if (total.textContent !== count) total.textContent = count;
    },
    unmount() { heading.unmount(); container = null; },
  };
}

export function createTopBar() {
  return createSimpleComponent(render);
}

/** Keep one search field across updates, preserving pending input and its caret. */
export function createBoardSearch() {
  const field = document.createElement("label");
  const caption = document.createElement("span");
  const input = document.createElement("input");
  field.className = "reader-search";
  input.id = "board-search-input";
  input.type = "search";
  input.autocomplete = "off";
  field.append(caption, input);
  let lastScope;
  let lastValue;
  return {
    get focused() { return document.activeElement === input; },
    update(host, state, wasFocused) {
      const { activity, scope, value } = searchContext(state);
      const label = state.screen === "ideas" ? "Search ideas" : activity ? "Search activity" : state.screen === "tasks" ? "Search tasks in this epic"
        : state.pane === "archive" ? "Search completed epics" : "Search epics";
      const sameScope = scope === lastScope;
      if (!host) {
        field.remove();
      } else {
        caption.textContent = label;
        input.placeholder = label === "Search tasks in this epic" ? "Search tasks" : label;
        if ((!sameScope || value !== lastValue) && input.value !== value) input.value = value;
        if (field.parentElement !== host) host.append(field);
        if (wasFocused && sameScope && document.activeElement !== input) input.focus({ preventScroll: true });
      }
      lastScope = host ? scope : undefined;
      lastValue = value;
    },
  };
}
