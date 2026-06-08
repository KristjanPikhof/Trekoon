import { renderEpicRow } from "./EpicRow.js";
import {
  escapeHtml,
  panelClasses,
  sectionLabelClasses,
  STATUS_LABELS,
} from "./helpers.js";

const ACTIVE_OVERVIEW_STATUS_ORDER = ["todo", "in_progress", "blocked"];

function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function renderCompactEmptyState(title, description) {
  return `
    <div class="board-overview-empty">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(description)}</span>
    </div>
  `;
}

function renderEpicRows(epics, selectedEpicId, store) {
  return epics.map((epic) => renderEpicRow({
    epic,
    selected: selectedEpicId === epic.id,
    copied: store.copyFeedback?.epicId === epic.id,
  })).join("");
}

function renderActiveSection(group, selectedEpicId, store) {
  const label = STATUS_LABELS[group.status] ?? group.status;
  return `
    <section class="board-overview-section board-overview-section--${escapeHtml(group.status)}" aria-labelledby="overview-section-${escapeHtml(group.status)}">
      <header class="board-overview-section__header">
        <div>
          <h3 id="overview-section-${escapeHtml(group.status)}" class="board-overview-section__title">${escapeHtml(label)}</h3>
          <p class="board-overview-section__summary">${escapeHtml(pluralize(group.count, "active epic"))}</p>
        </div>
      </header>
      <div class="board-table__rows board-table__rows--epics">
        ${group.items.length === 0
          ? renderCompactEmptyState(`No ${label.toLowerCase()} epics`, "Other active sections and recently done work may still have matches.")
          : renderEpicRows(group.items, selectedEpicId, store)}
      </div>
    </section>
  `;
}

function renderRecentlyDoneSection(recentlyDoneEpics, selectedEpicId, store, searchScope) {
  const doneItems = recentlyDoneEpics?.items ?? [];
  const hiddenCount = recentlyDoneEpics?.hiddenCount ?? 0;
  const hasMore = recentlyDoneEpics?.hasMore === true;
  const totalCount = recentlyDoneEpics?.totalCount ?? doneItems.length;
  const searchDetail = searchScope?.kind === "overview_search" ? searchScope.detail : null;

  return `
    <section class="board-overview-section board-overview-section--recently-done" aria-labelledby="overview-section-recently-done">
      <header class="board-overview-section__header">
        <div>
          <h3 id="overview-section-recently-done" class="board-overview-section__title">Recently Done</h3>
          <p class="board-overview-section__summary">${escapeHtml(searchDetail ?? `${pluralize(totalCount, "completed epic")} in history`)}</p>
        </div>
        ${hasMore
          ? `<button type="button" class="board-overview-section__load-more" data-load-more-done-epics>Load more <span>${escapeHtml(pluralize(hiddenCount, "more"))}</span></button>`
          : ""}
      </header>
      <div class="board-table__rows board-table__rows--epics">
        ${doneItems.length === 0
          ? renderCompactEmptyState("No recently done epics", "Completed work appears here separately from active review lanes.")
          : renderEpicRows(doneItems, selectedEpicId, store)}
      </div>
    </section>
  `;
}

/**
 * Render the epics overview HTML.
 *
 * @param {object} props
 * @param {object[]} props.visibleEpics
 * @param {{status: string, items: object[], count: number}[]} props.activeEpicGroups
 * @param {object} props.recentlyDoneEpics
 * @param {object} props.searchScope
 * @param {string|null} props.selectedEpicId
 * @param {{ snapshot: object, isMutating: boolean }} props.store
 * @returns {string}
 */
function render(props) {
  const {
    activeEpicGroups = [],
    recentlyDoneEpics = null,
    searchScope = null,
    selectedEpicId,
    store,
    visibleEpics = [],
  } = props;
  const orderedActiveGroups = ACTIVE_OVERVIEW_STATUS_ORDER.map((status) => (
    activeEpicGroups.find((group) => group.status === status) ?? { status, items: [], count: 0 }
  ));
  const activeCount = orderedActiveGroups.reduce((sum, group) => sum + group.count, 0);
  const doneVisibleCount = recentlyDoneEpics?.visibleCount ?? 0;
  const totalEpics = store.snapshot.epics.length;

  return `
    <div class="board-root board-root--epics">
      <section class="board-overview ${panelClasses("board-overview--dense p-4 sm:p-5")}" aria-label="Epics overview">
        <header class="board-section-head board-overview__header">
          <div>
            <span class="${sectionLabelClasses()}">Epics overview</span>
            <h2 class="board-overview__title">Open an initiative and drive the next move</h2>
            <p class="board-overview__summary">Each card is the entry point, so status, task counts, and freshness stay visible at a glance.</p>
          </div>
          <div class="board-legend board-overview__legend">
            <span class="board-chip board-chip--neutral">${activeCount} active epic${activeCount === 1 ? "" : "s"}</span>
            <span class="board-chip board-chip--neutral">${doneVisibleCount} recently done</span>
            <span class="board-chip board-chip--neutral">${totalEpics} total epic${totalEpics === 1 ? "" : "s"}</span>
            <span class="board-chip board-chip--neutral">${store.snapshot.tasks.length} total tasks</span>
            ${store.isMutating ? '<span class="board-chip board-chip--neutral">Saving\u2026</span>' : ""}
          </div>
        </header>
        <div class="board-table board-table--epics">
          <div class="board-table__header board-table__header--epics hidden md:grid">
            <span>Epic</span>
            <span>Status</span>
            <span>Counts</span>
            <span>Updated</span>
            <span>Action</span>
          </div>
          <div class="board-overview-sections" data-visible-epic-count="${escapeHtml(String(visibleEpics.length))}">
            ${orderedActiveGroups.map((group) => renderActiveSection(group, selectedEpicId, store)).join("")}
            ${renderRecentlyDoneSection(recentlyDoneEpics, selectedEpicId, store, searchScope)}
          </div>
        </div>
      </section>
    </div>
  `;
}

/**
 * EpicsOverview component with mount/update/unmount lifecycle.
 */
export function createEpicsOverview() {
  let container = null;
  let lastHtml = null;

  return {
    mount(el) {
      container = el;
      return this;
    },
    update(props) {
      if (!container) return;
      const html = render(props);
      if (html !== lastHtml) {
        container.innerHTML = html;
        lastHtml = html;
      }
    },
    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastHtml = null;
    },
  };
}
