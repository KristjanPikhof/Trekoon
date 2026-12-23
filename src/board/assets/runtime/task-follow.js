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
    const focused = active?.matches(".board-task-card, .board-list-row") ? active.dataset.taskId : null;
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
    const { from } = move;
    const to = taskPosition(model.getBoardState().selectedEpic, task);
    const describe = position => from.status !== to.status ? STATUS[position.status] : position.owner || "Unassigned";
    const text = task.title + " · " + describe(from) + " → " + describe(to);
    if (message.textContent !== text) message.textContent = text;
    bar.querySelector("[data-move-action=locate]").hidden = Boolean(target);
    bar.querySelector("[data-move-action=restore]").hidden = !move.prior;
    if (target) {
      target.classList.add("just-moved");
      if (destination === task.id) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
    }
  }

  return { track, paint };
}
