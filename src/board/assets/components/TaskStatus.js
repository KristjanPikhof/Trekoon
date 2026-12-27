import { rememberControl } from "../runtime/control-focus.js";
import { STATUS } from "../state/task-groups.js";
import { STATUS_ORDER } from "../state/utils.js";
import { frameIcon } from "./FrameIcon.js";
import { escapeHtml } from "./helpers.js";

const REVIEWED = ["ready", "in_progress", "blocked", "review", "returned", "accepted", "reopened"];

export function statusButton(task, state, place) {
  const name = escapeHtml(STATUS[state] ?? state);
  const badge = place === "card" ? "task-tag" : "detail-badge";
  return `<button type="button" data-task-status="${escapeHtml(task.id)}" data-status-place="${place}"
    aria-label="Change status of ${escapeHtml(task.title)}. Current status: ${name}" aria-expanded="false" title="Change status">
    <span data-state="${escapeHtml(state)}" class="${badge}">${name}${frameIcon("chevron")}</span></button>`;
}

export function statusCommand(text) {
  const match = /^\/status(?:[ \t]+(.*))?$/i.exec(text.trim());
  return match ? (match[1] || "").toLowerCase() : null;
}

export function statusOptions(task, epic, query = "") {
  const work = epic.pilot?.tasks.find(item => item.id === task.id);
  const progress = epic.progress?.tasks[task.id];
  const current = work ? progress?.state ?? work.state : task.status;
  const rechecks = progress?.recheckIds?.length;
  const unfinished = task.subtasks?.some(item => item.status !== "done") || progress?.unfinishedPrerequisiteIds?.length;
  let warning = unfinished ? "Unfinished subtasks or prerequisites will stay open." : "";
  if (work && (work.submissionVerdict?.decision !== "accept" || rechecks || work.holds?.length)) {
    const reason = rechecks ? `${rechecks} prerequisite recheck${rechecks === 1 ? "" : "s"} pending.` : progress?.reason;
    warning = `Checks are outstanding. ${reason ? reason + " " : ""}Manual acceptance changes progress only.`;
  }
  const buttons = (work ? REVIEWED : STATUS_ORDER).map(key => {
    const reopen = !work && current === "done" && key === "in_progress";
    const label = reopen ? "Reopen · In progress" : work && key === "blocked" ? STATUS.waiting : STATUS[key];
    const search = label.toLowerCase() + (key === "accepted" ? " acceptance" : "") + " " + key;
    if (!search.includes(query)) return "";
    return `<button type="button" data-status-choice="${key}" ${key === current ? 'disabled aria-current="true"' : ""}>
      ${label}${key === current ? frameIcon("checked") : ""}</button>`;
  }).join("");
  return `${warning ? `<p>${escapeHtml(warning)}</p>` : ""}${buttons || "<p>No matching status</p>"}`;
}

export function createTaskStatus({ model, api }) {
  const menu = document.createElement("section");
  menu.className = "status-picker";
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Change task status");
  let active;

  function close(focus = false) {
    if (!active) return;
    const source = active.source();
    source?.setAttribute("aria-expanded", "false");
    menu.remove();
    active = null;
    if (focus) source?.focus({ preventScroll: true });
  }

  function update() {
    if (!active) return;
    const source = active.source();
    const { selectedTaskId, focusTaskId, taskModalOpen } = model.getBoardState();
    if (!menu.isConnected || !source?.getClientRects().length || source.closest("[inert]")
        || selectedTaskId !== active.selection
        || (active.onSuccess && active.id !== (taskModalOpen ? selectedTaskId : focusTaskId))) return close();
    source.setAttribute("aria-expanded", "true");
    const box = source.getBoundingClientRect();
    const above = box.top > innerHeight - box.bottom;
    menu.style.maxHeight = Math.max(box.top, innerHeight - box.bottom) - 14 + "px";
    menu.style.left = Math.max(8, Math.min(box.left, innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = (above ? box.top - menu.offsetHeight - 4 : box.bottom + 4) + "px";
  }

  function open(source, id, query, onSuccess) {
    close();
    const task = model.getTaskById(id);
    const { selectedEpic: epic, selectedTaskId: selection } = model.getBoardState();
    if (!task || task.epicId !== epic?.id) return;
    active = { source: rememberControl(source), id, selection, version: task.revision ?? task.version, onSuccess };
    menu.innerHTML = statusOptions(task, epic, query);
    source.closest("[data-overlay-root], #board-shell").append(menu);
    update();
    if (!onSuccess) menu.querySelector("button:enabled")?.focus({ preventScroll: true });
  }

  return {
    update,
    command(editor, task, query, onSuccess) {
      if (query === null) close();
      else open(editor, task.id, query, onSuccess);
    },
    click(target) {
      const button = target.closest("[data-task-status]");
      if (button) {
        if (button === active?.source()) close(true);
        else open(button, button.dataset.taskStatus);
        return true;
      }
      if (!active || target === active.source()) return false;
      if (!menu.contains(target)) {
        close();
        return false;
      }
      const choice = target.closest("[data-status-choice]");
      if (choice) {
        const { id, version, onSuccess } = active;
        close(true);
        api.setTaskStatus(id, version, choice.dataset.statusChoice, onSuccess);
      }
      return true;
    },
    keydown(event) {
      if (!active || event.isComposing) return false;
      if (event.key === "Tab") {
        close(true);
        return false;
      }
      if (event.key === "Escape") close(true);
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const options = [...menu.querySelectorAll("button:enabled")];
        const i = options.indexOf(event.target);
        const next = event.key === "ArrowDown" ? i + 1 : Math.max(0, i) - 1;
        if (options.length) options.at(next % options.length).focus();
      } else if (event.key !== "Enter" || event.target !== active.source()) return false;
      event.preventDefault();
      return true;
    },
  };
}
