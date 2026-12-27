import { rememberControl } from "../runtime/control-focus.js";
import { orderEpicsNewestFirst } from "../state/store.js";
import { createSimpleComponent, preserveDetailsState } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { escapeHtml, renderCheckIcon, renderCopyIcon } from "./helpers.js";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function inArchive(epic) {
  return epic.archived || epic.progress?.phase === "completed";
}

export function epicStatus({ progress, status, pilot, archived }) {
  if (archived && progress?.completed < progress?.total) return { phase: "archived", label: "Archived · Unfinished" };
  if (archived && progress?.phase !== "completed") return { phase: "archived", label: "Archived" };
  if (pilot?.closure || progress?.phase === "completed") return { phase: "closed", label: "Closed" };
  if (progress?.unit === "accepted" && progress.total && progress.completed === progress.total) {
    if (pilot?.tasks?.some(task => task.manualStatus === "accepted")) {
      return { phase: "pending", label: "Checks pending" };
    }
    return { phase: "pending", label: "Awaiting lead closure" };
  }
  if (progress?.phase === "planned") return { phase: "planned", label: "Planned" };
  if (status === "blocked") return { phase: "pending", label: "Blocked" };
  return { phase: "active", label: "In progress" };
}

export function progressText({ progress }) {
  if (!progress?.total) return "No tasks";
  return `${progress.completed}/${progress.total} ${progress.unit === "accepted" ? "accepted" : "done"}`;
}

function summary(epic) {
  const { phase, label } = epicStatus(epic);
  if (phase === "closed") {
    const at = epic.pilot?.closure?.at;
    return at ? `Closed ${DATE.format(at)}` : `Updated ${DATE.format(epic.updatedAt)}`;
  }
  if (phase !== "active") return label;
  let active = 0, waiting = 0, attention = 0;
  for (const { state, unfinishedPrerequisiteIds } of Object.values(epic.progress?.tasks ?? {})) {
    if (["in_progress", "review"].includes(state)) active++;
    else if (["reopened", "paused", "returned"].includes(state)) attention++;
    else if (state === "blocked" && !epic.pilot && !unfinishedPrerequisiteIds?.length) attention++;
    else if (state === "blocked" || unfinishedPrerequisiteIds?.length) waiting++;
  }
  return [
    active && `${active} in progress`,
    waiting && `${waiting} waiting`,
    attention && `<span class="frame-alert">${attention} need${attention === 1 ? "s" : ""} attention</span>`,
  ].filter(Boolean).join(" · ") || label;
}

export function epicCopyButton(epic) {
  return `<button type="button" class="frame-copy" data-copy-epic-id="${escapeHtml(epic.id)}"
    title="Copy epic ID" aria-label="Copy epic ID for ${escapeHtml(epic.title)}">${renderCopyIcon()}</button>
    <span class="sr-only" aria-live="polite"></span>`;
}

// Keep the focused button and the progress live region mounted during feedback.
export function updateEpicCopyFeedback(container, feedback) {
  const previous = container.querySelector(".frame-copy.is-copied");
  const next = feedback?.epicId ? container.querySelector(`.frame-copy[data-copy-epic-id="${CSS.escape(feedback.epicId)}"]`) : null;
  if (previous === next) return;
  for (const button of [previous, next]) {
    if (!button) continue;
    const copied = button === next;
    button.classList.toggle("is-copied", copied);
    button.title = copied ? "Copied" : "Copy epic ID";
    button.innerHTML = copied ? renderCheckIcon() : renderCopyIcon();
    button.nextElementSibling.textContent = copied ? "Epic ID copied." : "";
  }
}

function epicRow(epic, selected = false, { directory = false } = {}) {
  const { completed = 0, total = 0 } = epic.progress ?? {};
  const name = escapeHtml(epic.title);
  const meter = total ? `<span class="frame-meter" aria-hidden="true"><i style="width:${100 * completed / total}%"></i></span>` : "";
  const count = `<span class="frame-count" aria-label="${progressText(epic)}">${completed}/${total}</span>`;
  const body = directory
    ? `<span class="frame-epic-info"><strong>${name}</strong><small>${summary(epic)}</small></span>
      <span class="frame-epic-progress">${meter}${count}</span>`
    : `<span class="frame-epic-info"><strong>${name}</strong><small>${summary(epic)}</small>${meter}</span>${count}`;
  return `<button type="button" class="frame-epic" data-open-epic="${escapeHtml(epic.id)}" title="${name}" ${selected ? 'aria-current="page"' : ""}>
    <span class="frame-symbol">${frameIcon(epic.pilot ? "layers" : "folder")}</span>
    ${body}
  </button>`;
}

function grouped(epics) {
  const newest = orderEpicsNewestFirst(epics);
  const closed = epic => epic.pilot?.closure?.at ?? epic.updatedAt;
  return {
    active: newest.filter(epic => !inArchive(epic) && epic.progress?.phase === "current"),
    planned: newest.filter(epic => !inArchive(epic) && epic.progress?.phase === "planned"),
    archived: newest.filter(inArchive).sort((a,b) => closed(b) - closed(a)),
  };
}

function sidebarHTML({ store, workspaceName = "Repository" }) {
  const { active, planned, archived } = grouped(store.snapshot.epics);
  const selected = store.screen === "tasks" ? store.selectedEpicId : null;
  const group = (key, label, epics) => {
    const open = key === "active" || (key === "archived" && store.pane === "archive") || epics.some(epic => epic.id === selected);
    return `<details data-pilot-section="${key}" ${open ? "open" : ""}>
      <summary id="sidebar-${key}">${key === "archived" ? frameIcon("archive") : ""}${label}<span class="frame-count">${epics.length}</span></summary>
      ${epics.map(epic => epicRow(epic, epic.id === selected)).join("")}
      ${key === "archived" ? '<button data-pane="archive" class="frame-all">Search archive</button>' : ""}
    </details>`;
  };
  return `<div class="frame-repo" data-move-sidebar title="${escapeHtml(workspaceName)} · Drag to switch sides">
      <span class="frame-logo">${escapeHtml(workspaceName[0].toUpperCase())}</span>
      <strong>${escapeHtml(workspaceName)}</strong>
      <button data-toggle-sidebar class="frame-action" aria-label="Hide sidebar" title="Hide sidebar">${frameIcon("hide")}</button>
    </div>
    <button data-nav="epics" class="frame-all" ${store.screen === "epics" && store.pane !== "archive" ? 'aria-current="page"' : ""}>${frameIcon("grid")}All epics</button>
    <button data-nav="ideas" class="frame-all" ${store.screen === "ideas" ? 'aria-current="page"' : ""}>${frameIcon("idea")}Ideas</button>
    ${active.length ? group("active", "Active epics", active) : ""}
    ${planned.length ? group("planned", "Planned", planned) : ""}
    ${group("archived", "Archived", archived)}`;
}

export function createEpicSidebar() {
  let container, lastHTML, lastSelection;
  return {
    mount(el) { container = el; return this; },
    update(props) {
      const html = sidebarHTML(props);
      if (html === lastHTML) return;
      const active = container.ownerDocument?.activeElement;
      const restore = active && container.contains(active) ? rememberControl(active) : null;
      const write = () => { container.innerHTML = html; };
      if (lastHTML) preserveDetailsState(container, write);
      else write();
      const selected = container.querySelector?.('[data-open-epic][aria-current="page"]');
      const group = selected?.closest("details") || (props.store.pane === "archive" && container.querySelector?.('[data-pilot-section="archived"]'));
      const selection = selected ? `${group.dataset.pilotSection}:${selected.dataset.openEpic}` : props.store.pane;
      if (group && lastSelection !== selection) {
        group.open = true;
        selected?.scrollIntoView({ block: "nearest" });
      }
      restore?.()?.focus({ preventScroll: true });
      lastSelection = selection;
      lastHTML = html;
    },
    unmount() { container?.replaceChildren(); container = lastHTML = lastSelection = null; },
  };
}

function plural(count, singular) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function directorySummary({ archive, active, planned, archived, searchQuery }) {
  if (archive) {
    return plural(archived.length, searchQuery ? "matching archived epic" : "archived epic");
  }
  if (searchQuery) {
    const total = active.length + planned.length + archived.length;
    const shown = active.length + planned.length + Math.min(archived.length, 4);
    return shown < total
      ? `${shown} of ${total} matching epics`
      : plural(shown, "matching epic");
  }
  return [
    active.length && `${active.length} active`,
    planned.length && `${planned.length} planned`,
    archived.length && `${archived.length} archived`,
  ].filter(Boolean).join(" · ") || "0 epics";
}

function renderGroup(title, epics, plannedLinks, archive = false) {
  const row = epic => {
    const archived = inArchive(epic);
    const label = archived ? "Review ideas" : "Archive";
    const action = !archived || plannedLinks.has(epic.id)
      ? `<button type="button" class="board-inline-action" data-archive-epic="${escapeHtml(epic.id)}"
          aria-label="${archived ? "Review ideas for" : "Archive"} ${escapeHtml(epic.title)}">${frameIcon("archive")}${label}</button>` : "";
    return `<div class="frame-epic-row">${epicRow(epic, false, { directory: true })}${archive ? "" : epicCopyButton(epic)}${action}</div>`;
  };
  return epics.length
    ? `<section><h2>${title}</h2>${epics.map(row).join("")}</section>`
    : "";
}

function render({ store }) {
  const archive = store.pane === "archive";
  const { active, planned, archived } = grouped(store.snapshot.epics.filter(epic => !store.searchQuery || epic.searchText.includes(store.searchQuery)));
  const plannedLinks = new Set(store.snapshot.ideas?.filter(idea => idea.status === "planned").map(idea => idea.epicId));
  const groups = archive ? renderGroup("Archived", archived, plannedLinks, true) : [
    renderGroup("Active epics", active, plannedLinks), renderGroup("Planned", planned, plannedLinks),
    renderGroup("Recently archived", archived.slice(0, 4), plannedLinks),
  ].join("");
  return `<section class="frame-directory">
    <div class="frame-directory-panel">
      <header class="frame-directory-head">
        <span class="frame-directory-title" role="status">${frameIcon(archive ? "archive" : "list")}${directorySummary({ archive, active, planned, archived, searchQuery: store.searchQuery })}</span>
        <button type="button" class="frame-directory-switch" data-${archive ? 'nav="epics"' : 'pane="archive"'}>${frameIcon(archive ? "grid" : "archive")}${archive ? "All epics" : "Search archive"}</button>
      </header>
      ${groups || `<p class="frame-directory-empty">${store.searchQuery ? "No matching epics." : archive ? "No archived epics yet." : "No epics yet."}</p>`}
    </div>
  </section>`;
}

export function createEpicsOverview() {
  return createSimpleComponent(render);
}
