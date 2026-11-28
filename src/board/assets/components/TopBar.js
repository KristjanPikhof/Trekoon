import { createSimpleComponent } from "./Component.js";
import { escapeHtml } from "./helpers.js";

function render({ theme, workspaceName, screen }) {
  return `<a href="#board-runtime-root" class="reader-skip" data-skip-content>Skip to content</a><header class="reader-top"><div class="reader-top-inner">
    <div class="reader-brand"><svg aria-hidden="true" viewBox="0 0 30 30"><rect x="1" y="1" width="28" height="28" rx="8" fill="currentColor"/><path d="M7 9h16M15 9v13m-5-6 5 6 5-6" stroke="var(--canvas)" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
    Trekoon ${workspaceName ? `<span class="reader-repo">${escapeHtml(workspaceName)}</span>` : ""}</div>
    <div class="reader-top-actions"><nav aria-label="Board navigation"><button class="reader-link" data-nav="epics" ${screen === "epics" ? 'aria-current="page"' : ""}>Epics</button></nav>
    <button data-action="toggle-theme" title="Switch to ${theme === "dark" ? "light" : "dark"} appearance">Appearance</button></div>
    </div></header>`;
}

export function createTopBar() {
  return createSimpleComponent(render);
}

/** Move one search field beside the list it filters, preserving pending input and its caret. */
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
    update(host, scope, label, value, wasFocused) {
      const sameScope = scope === lastScope;
      if (!host) {
        field.remove();
      } else {
        caption.textContent = label;
        if ((!sameScope || value !== lastValue) && input.value !== value) input.value = value;
        if (field.parentElement !== host) host.append(field);
        if (wasFocused && sameScope && document.activeElement !== input) input.focus({ preventScroll: true });
      }
      lastScope = host ? scope : undefined;
      lastValue = value;
    },
  };
}
