import { buttonClasses, escapeHtml, panelClasses } from "./helpers.js";

function archiveList(title, items) {
  if (!items.length) return "";
  return `<h4>${title}</h4><ul>${items.map(item => `<li>${escapeHtml(item.title)}</li>`).join("")}</ul>`;
}

function archiveChoices({ tasks, unfinishedIdeas }) {
  if (!unfinishedIdeas.length) return "";
  const names = new Map(tasks.map(task => [task.id, task.title]));
  return `<h4>Unfinished ideas</h4>
    <p>Unchecked ideas stay linked in Planned. Select ideas to unlink and return to Open with their comments.</p>
    ${unfinishedIdeas.length > 1 ? '<label><input type="checkbox" data-release-all>Select all unfinished ideas</label>' : ""}
    ${unfinishedIdeas.map(idea => `<label><input type="checkbox" data-release-idea="${escapeHtml(idea.id)}">
      <span>${escapeHtml(idea.title)}<small>${idea.unfinishedTaskIds.map(id => escapeHtml(names.get(id) ?? "Task unavailable")).join(" · ") || "No linked tasks"}</small></span>
    </label>`).join("")}`;
}

export function archiveDialog(epic, preview, stale) {
  const { tasks, unfinishedIdeas, unlinkedTasks } = preview;
  const shown = new Set(unfinishedIdeas.flatMap(idea => idea.unfinishedTaskIds));
  for (const task of unlinkedTasks) shown.add(task.id);
  // A task can reopen after its idea was archived.
  const other = tasks.filter(task => !shown.has(task.id) && !["done", "accepted"].includes(task.status));
  const needsReview = unfinishedIdeas.length || unlinkedTasks.length || other.length;
  if (!needsReview && !stale && !epic.archived) return "";
  const action = epic.archived ? "Save changes" : "Archive epic";
  return `<div class="board-confirm-backdrop fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-md" data-archive-backdrop>
    <section class="${panelClasses("board-confirm-panel epic-archive")}" data-overlay-root role="dialog" aria-modal="true" aria-labelledby="archive-title" tabindex="-1">
      <h3 id="archive-title" data-overlay-initial-focus tabindex="-1">${epic.archived ? "Review ideas for" : "Archive"} “${escapeHtml(epic.title)}”?</h3>
      ${stale ? '<p role="alert">This epic changed. Review the updated list and make your selection again.</p>' : ""}
      <p>All tasks stay on this epic with their current status.</p>
      ${archiveList("Ideas that will be archived", preview.finishedIdeas)}
      ${archiveChoices(preview)}
      ${archiveList("Unfinished tasks without an idea", unlinkedTasks)}
      ${archiveList("Other unfinished tasks", other)}
      <div class="board-confirm-actions">
        <button type="button" class="${buttonClasses()}" data-cancel-archive>Cancel</button>
        <button type="button" class="${buttonClasses({ kind: "primary" })}" data-save-archive>${action}</button>
      </div>
    </section>
  </div>`;
}

export function createEpicArchive({ model, api, onChange }) {
  let host, current;

  function close() {
    current = null;
    host.replaceChildren();
    onChange(false);
  }

  async function load(edit, stale = false) {
    const { id } = edit;
    try {
      const preview = await api.previewArchive(id);
      if (edit !== current) return;
      const epic = model.store.snapshot.epics.find(item => item.id === id);
      if (!epic) return close();
      edit.preview = preview;
      const html = archiveDialog(epic, preview, stale);
      if (!html) return save();
      host.innerHTML = html;
      onChange(true);
    } catch (error) {
      if (edit !== current) return;
      model.store.notice = { type: "error", title: "Cannot preview archive", message: error.message };
      close();
    }
  }

  function save() {
    const edit = current;
    if (!edit?.preview || edit.saving) return;
    edit.saving = true;
    const ids = [...host.querySelectorAll("[data-release-idea]:checked")].map(input => input.dataset.releaseIdea);
    for (const control of host.querySelectorAll("button, input")) control.disabled = true;
    api.archiveEpic(edit.preview, ids, {
      onSuccess() { if (current === edit) close(); },
      onError(error) {
        if (error.code !== "precondition_failed") {
          if (current === edit) close();
          return;
        }
        // A retry can outlive the original dialog. Never replace another preview or reopen it on a different page.
        if ((current && current !== edit) || model.store.screen !== "epics" || model.store.pane !== edit.pane) return;
        model.store.notice = null;
        current = { id: edit.id, pane: edit.pane };
        void load(current, true);
      },
    });
  }

  return {
    mount(element) { host = element; return this; },
    open(id) {
      if (current?.saving) return;
      current = { id, pane: model.store.pane };
      return load(current);
    },
    update(screen, pane) {
      if (current && (screen !== "epics" || pane !== current.pane)) {
        current = null;
        host.replaceChildren();
      }
    },
    change(input) {
      const all = host.querySelector("[data-release-all]");
      if (!all) return;
      const boxes = [...host.querySelectorAll("[data-release-idea]")];
      if (input === all) for (const box of boxes) box.checked = all.checked;
      const selected = boxes.filter(box => box.checked).length;
      all.checked = selected === boxes.length;
      all.indeterminate = selected > 0 && !all.checked;
    },
    save,
    cancel() { if (!current?.saving) close(); },
    unmount() { current = null; host.replaceChildren(); host = null; },
  };
}
