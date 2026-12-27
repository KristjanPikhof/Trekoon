import { frameIcon } from "./FrameIcon.js";
import { statusButton } from "./TaskStatus.js";
import { taskBadge } from "./Inspector.js";

export function detailToolbar(kind) {
  const idea = kind === "idea";
  return `<header class="task-modal-toolbar">
    <div class="task-navigation">
      <button type="button" id="${kind}-previous" aria-label="Previous ${kind}" disabled>${frameIcon("previous")}</button>
      <button type="button" id="${kind}-next" aria-label="Next ${kind}" disabled>${frameIcon("next")}</button>
      <span class="task-trail">${frameIcon(idea ? "idea" : "layers")}<strong></strong><span>/</span>
        <span class="detail-title" id="${kind}-heading"></span></span>
      <span role="status" aria-atomic="true"></span>
    </div>
    <button type="button" data-close-${kind} data-overlay-initial-focus aria-label="Close ${kind}">${frameIcon("close")}</button>
  </header>
  <nav class="task-tabs" aria-label="${idea ? "Idea" : "Task"} panes">
    <button type="button" data-${kind}-pane="detail" aria-pressed="true">Details</button>
    <button type="button" data-${kind}-pane="activity" aria-pressed="false">${idea ? 'Comments <span class="thread-count"></span>' : "Activity"}</button>
  </nav>`;
}

export function updateDetailToolbar(host, kind, navigation, { group, title, state, label, task }) {
  const key = kind === "idea" ? "openIdea" : "taskId";
  for (const direction of ["previous", "next"]) {
    const arrow = host.querySelector(`#${kind}-${direction}`);
    arrow.disabled = !navigation[direction];
    if (arrow.disabled) delete arrow.dataset[key];
    else arrow.dataset[key] = navigation[direction];
  }
  const parent = host.querySelector(".task-trail strong");
  const heading = host.querySelector(".task-trail .detail-title");
  if (parent.textContent !== group) parent.textContent = group;
  const renamed = heading.textContent !== title;
  if (renamed) heading.textContent = title;
  const status = host.querySelector(".task-navigation [role=status]");
  const control = status.firstElementChild;
  const badge = task ? control?.firstElementChild : control;
  if ((task && renamed) || badge?.dataset.state !== state || control?.dataset.taskStatus !== task?.id) {
    status.innerHTML = task ? statusButton(task, state, "toolbar") : taskBadge(state, label);
  }
}

export function showDetailPane(host, kind, name) {
  host.querySelector(".task-split").dataset.pane = name;
  for (const button of host.querySelectorAll(`[data-${kind}-pane]`)) {
    button.setAttribute("aria-pressed", String(button.dataset[`${kind}Pane`] === name));
  }
}
