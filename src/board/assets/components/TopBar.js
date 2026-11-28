import { preserveInput } from "./Component.js";
import { escapeHtml } from "./helpers.js";

function render({ screen, search, searchScope, theme, pane, workspaceName }) {
  const showSearch = screen === "epics" || pane === "tools";
  const placeholder = pane === "archive" ? "Search completed epics" : screen === "epics" ? "Search epics" : searchScope?.placeholder;
  return `<header class="reader-top"><div class="reader-top-inner">
    <div class="reader-brand"><svg aria-hidden="true" viewBox="0 0 30 30"><rect x="1" y="1" width="28" height="28" rx="8" fill="currentColor"/><path d="M7 9h16M15 9v13m-5-6 5 6 5-6" stroke="var(--canvas)" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
    Trekoon ${workspaceName ? `<span class="reader-repo">${escapeHtml(workspaceName)}</span>` : ""}</div>
    <nav aria-label="Board navigation"><button data-nav="epics">Epics</button>
    <button data-action="toggle-theme" title="Switch to ${theme === "dark" ? "light" : "dark"} appearance">Appearance</button></nav>
    </div></header>${showSearch ? `<div class="reader-search"><input type="search" id="board-search-input" aria-label="${escapeHtml(placeholder)}" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(search || "")}" autocomplete="off"></div>` : ""}`;
}

/**
 * TopBar component — manages search input, preserves value/cursor on update.
 */
export function createTopBar() {
  let container = null;
  let lastProps = null;
  let lastHtml = null;

  return {
    mount(el) {
      container = el;
      return this;
    },

    update(props) {
      if (!container) return;
      const html = render(props);
      if (lastProps && html === lastHtml) return;
      const write = () => { container.innerHTML = html; };
      if (lastProps && props.search === lastProps.search) {
        preserveInput(container, "#board-search-input", write);
      } else {
        write();
      }
      lastHtml = html;
      lastProps = props;
    },

    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastProps = null;
    },
  };
}
