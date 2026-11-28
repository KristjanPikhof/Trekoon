import { createSimpleComponent } from "./Component.js";
import { escapeHtml } from "./helpers.js";
import { progressLabel } from "./ReadingWorkspace.js";

function renderGroup(title, epics) {
  if (!epics.length) return "";
  return `<section><h2>${title}</h2>${epics.map(epic =>
    `<button class="reader-epic" data-open-epic="${escapeHtml(epic.id)}"><strong>${escapeHtml(epic.title)}</strong><small>${escapeHtml(progressLabel(epic.progress))}</small></button>`
  ).join("")}</section>`;
}

function render({ store }) {
  const archive = store.pane === "archive";
  const matches = store.snapshot.epics.filter(epic => !store.searchQuery || epic.searchText.includes(store.searchQuery));
  const byPhase = phase => matches.filter(epic => epic.progress?.phase === phase).sort((a,b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
  const completed = byPhase("completed");
  const groups = archive ? renderGroup("Completed", completed) : [
    renderGroup("Current", byPhase("current")), renderGroup("Planned", byPhase("planned")),
    renderGroup("Recently completed", completed.slice(0, 4)),
  ].join("");
  return `<section class="reader-chooser"><header><h1 tabindex="-1">${archive ? "Archive" : "Epics"}</h1>
    <button data-${archive ? 'nav="epics"' : 'pane="archive"'}>${archive ? "Back to epics" : "Search archive"}</button></header>
    <div data-search-host></div>
    ${groups || `<p>${store.searchQuery ? "No matching epics." : archive ? "No completed epics yet." : "No epics yet."}</p>`}</section>`;
}

export function createEpicsOverview() {
  return createSimpleComponent(render);
}
