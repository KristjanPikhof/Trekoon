import { STATUS, taskPosition } from "../state/task-groups.js";

export function createTaskFollow(model, slots) {
  let previous;
  let movedFrom;

  // A move matters only to the person reading this task or focused on its button.
  function track(active, actions) {
    const before = previous;
    const state = model.getBoardState();
    previous = state;
    const reading = before?.taskModalOpen;
    const focused = active?.matches(".task-open, [data-status-place=card]") ? active.dataset.taskId || active.dataset.taskStatus : null;
    const prior = reading ? before.selectedTask : focused && before?.visibleTasks.find(task => task.id === focused);
    const task = prior && model.getTaskById(prior.id);
    if (!task || task.epicId !== state.selectedEpicId || before.selectedEpicId !== state.selectedEpicId
        || (state.taskModalOpen && state.selectedTaskId !== prior.id)) {
      movedFrom = null;
      return;
    }
    const from = taskPosition(before.selectedEpic, prior);
    const to = taskPosition(state.selectedEpic, task);
    if (from.status !== to.status || from.owner !== to.owner) movedFrom = from;
    if (state.taskModalOpen || !movedFrom) return;
    const locate = state.pane === "tools";
    actions.revealTask(task.id, { from: movedFrom, locate, rerenderBoard: false });
    movedFrom = null;
    previous = model.getBoardState();
    return locate ? task.id : null;
  }

  function paint(destination) {
    const { move, pane } = model.store;
    const bar = slots.movement;
    const message = bar.querySelector("[role=status]");
    const task = move && model.getTaskById(move.id);
    const board = pane === "tools";
    const target = board && task && slots.workspace.querySelector(`[data-task-id="${CSS.escape(task.id)}"]`);
    for (const el of slots.workspace.querySelectorAll(".just-moved")) {
      if (el !== target) el.classList.remove("just-moved");
    }
    bar.hidden = !task;
    if (!task) {
      message.textContent = "";
      return;
    }
    const to = taskPosition(model.getBoardState().selectedEpic, task);
    const { from } = move;
    const describe = position => from?.status === to.status && from.owner !== to.owner
      ? position.owner || "Unassigned" : STATUS[position.status];
    const change = from && describe(from) !== describe(to) ? describe(from) + " → " : "";
    const text = change + describe(to) + " · " + task.title;
    if (message.textContent !== text) message.textContent = text;
    bar.querySelector("[data-move-action=locate]").hidden = Boolean(target);
    bar.querySelector("[data-move-action=restore]").hidden = !move.prior;
    if (target) {
      target.classList.add("just-moved");
      if (destination === task.id) {
        const badge = document.activeElement;
        if (badge?.dataset.taskStatus !== task.id) target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
    }
  }

  function handle(kind, actions) {
    if (kind === "locate") {
      const { id, from } = model.store.move;
      actions.revealTask(id, { from });
      paint(id);
    } else {
      actions.finishMove(kind === "restore");
      slots.heading.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
    }
  }

  return { track, paint, handle };
}
