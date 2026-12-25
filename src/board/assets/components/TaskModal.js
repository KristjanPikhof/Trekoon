import { rememberControl } from "../runtime/control-focus.js";
import { rememberParagraph } from "../runtime/reading.js";
import { taskPosition } from "../state/task-groups.js";
import { preserveFormState, preserveDetailsState, restoreSelection } from "./Component.js";
import { frameIcon } from "./FrameIcon.js";
import { renderTaskSurface, taskBadge } from "./Inspector.js";
import { renderPilotTask } from "./PilotReview.js";
import { createReviewReader } from "./ReviewedDetail.js";
import { escapeHtml } from "./helpers.js";

export function taskNavigation(task, visibleTasks) {
  const index = visibleTasks.findIndex(item => item.id === task.id);
  if (index < 0) return { position: "Outside current results" };
  return {
    position: `Task ${index + 1} of ${visibleTasks.length}`,
    previous: visibleTasks[index - 1]?.id,
    next: visibleTasks[index + 1]?.id,
  };
}

function toolbar(task, epic, { previous, next }) {
  function arrow(id, label, icon) {
    return `<button type="button" id="task-${icon}" aria-label="${label} task" ${id ? `data-task-id="${escapeHtml(id)}"` : "disabled"}>${frameIcon(icon)}</button>`;
  }
  return `${arrow(previous, "Previous", "previous")}${arrow(next, "Next", "next")}
    <span class="task-trail">${frameIcon("layers")}<strong>${escapeHtml(epic.title)}</strong><span>/</span>
      <span class="detail-title">${escapeHtml(task.title)}</span></span>`;
}

function shell() {
  return `<div class="board-task-modal-backdrop" data-close-task>
    <section class="board-task-modal" role="dialog" aria-modal="true" aria-labelledby="board-task-modal-title" data-overlay-root tabindex="-1">
      <header class="task-modal-toolbar"><div class="task-navigation">
        <div class="task-arrows"></div><span role="status" aria-atomic="true"></span>
      </div>
        <button type="button" data-overlay-initial-focus data-close-task aria-label="Close task">${frameIcon("close")}</button>
      </header>
      <nav class="task-tabs" aria-label="Task panes">
        <button type="button" data-task-pane="detail" aria-pressed="true">Details</button>
        <button type="button" data-task-pane="activity" aria-pressed="false">Activity</button>
      </nav>
      <div class="task-split">
        <section class="task-story" aria-label="Task details">
          <div class="task-content"></div>
        </section>
        <section class="task-conversation" aria-label="Task activity">
          <h3>${frameIcon("chat")} Conversation &amp; decisions</h3>
        </section>
      </div>
    </section>
  </div>`;
}

export function createTaskModal() {
  const drafts = new Map();
  const reviews = createReviewReader(() => render(props));
  let container, story, body, props, markup, navigation, pendingJump, hiddenPlace;

  // Rotating a phone can reveal both panes without a tab click.
  const hiddenPane = new ResizeObserver(([entry]) => {
    if (entry.contentRect.height) {
      const restore = hiddenPlace;
      hiddenPlace = null;
      hiddenPane.disconnect();
      restore?.({ restoreSelection: false });
    }
  });

  function pane(name, reset = false) {
    const split = container.querySelector(".task-split");
    if (!reset && split.dataset.pane === name) return;
    const outgoing = name === "activity" ? story : split.querySelector(".thread-feed");
    const restore = hiddenPlace;
    hiddenPlace = !reset && outgoing ? rememberParagraph(outgoing) : null;
    hiddenPane.disconnect();
    split.dataset.pane = name;
    if (hiddenPlace) hiddenPane.observe(outgoing);
    if (!reset) restore?.();
    for (const button of container.querySelectorAll("[data-task-pane]")) {
      button.setAttribute("aria-pressed", String(button.dataset.taskPane === name));
    }
  }

  function jump() {
    if (!pendingJump) return;
    const target = body.querySelector(pendingJump);
    if (!target) return;
    pendingJump = null;
    pane("detail");
    story.style.paddingBottom = "";
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: "instant" });
  }

  function saveDraft() {
    const field = body?.querySelector("[data-pilot-steer] textarea");
    if (!field) return;
    if (!field.value.trim()) drafts.delete(props.task.id);
    else drafts.set(props.task.id, {
      text: field.value, revision: Number(field.form.dataset.draftRevision),
      start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection,
    });
  }

  function render(next) {
    const { task, epic, review, selectedRevision, selectedSubtaskId } = next;
    const previous = props?.task;
    const changed = previous?.id !== task.id;
    saveDraft();
    if (!props) {
      container.innerHTML = shell();
      story = container.querySelector(".task-story");
      body = container.querySelector(".task-content");
    }
    if (changed) {
      pane("detail", true);
      story.style.paddingBottom = "";
      story.scrollTop = 0;
      if (previous) container.querySelector("[data-overlay-initial-focus]").focus({ preventScroll: true });
    }
    if (changed || props.selectedRevision !== selectedRevision || props.selectedSubtaskId !== selectedSubtaskId) {
      pendingJump = selectedSubtaskId && review ? `[data-review-subtask="${CSS.escape(selectedSubtaskId)}"]`
        : selectedRevision ? `[data-submission="${selectedRevision}"]` : null;
    }
    props = next;
    const { status: state } = taskPosition(epic, task, review);
    const neighbors = taskNavigation(task, next.visibleTasks);
    const bar = toolbar(task, epic, neighbors);
    const active = document.activeElement;
    const restore = !changed && container.contains(active) && rememberControl(active);
    if (navigation !== bar) {
      container.querySelector(".task-arrows").innerHTML = bar;
      navigation = bar;
    }
    const status = container.querySelector(".task-navigation [role=status]");
    if (status.firstElementChild?.dataset.state !== state) status.innerHTML = taskBadge(state);

    const draft = drafts.get(task.id);
    const result = reviews.read(next.api, epic.id, review);
    const html = renderTaskSurface(next, neighbors.position) + (review
      ? renderPilotTask(review, epic.id, next.notice, draft?.revision, {
        ...result, tasks: epic.pilot.tasks, subtasks: task.subtasks, selectedSubtaskId, isMutating: next.isMutating,
      }) : "");
    if (html !== markup || changed) {
      const restorePosition = !changed && rememberParagraph(story);
      if (changed) {
        body.innerHTML = html;
        const field = body.querySelector("[data-pilot-steer] textarea");
        if (field && draft) {
          field.value = draft.text;
          restoreSelection(field, draft.start, draft.end, draft.direction);
        }
      } else {
        const { resetFormIds } = next;
        preserveDetailsState(body, () => preserveFormState(body, () => { body.innerHTML = html; }, { resetFormIds }));
      }
      markup = html;
      if (restorePosition) restorePosition();
    }
    if (restore && !active.isConnected) {
      const target = restore() || (active.href && [...body.querySelectorAll("a[href]")].find(link => link.href === active.href));
      (target && !target.disabled ? target : container.querySelector("[data-overlay-initial-focus]")).focus({ preventScroll: true });
    }
    jump();
  }

  return {
    mount(el) { container = el; return this; },
    update(next) {
      if (next?.task) render(next);
      else if (props) {
        saveDraft();
        reviews.reset();
        hiddenPane.disconnect();
        container.replaceChildren();
        props = body = story = markup = navigation = pendingJump = hiddenPlace = null;
      }
    },
    get threadParent() { return container.querySelector(".task-conversation"); },
    pane,
    focusRevision(n) {
      pendingJump = `[data-submission="${n}"]`;
      jump();
    },
    retry() { reviews.reset(); render(props); },
    unmount() { this.update(null); drafts.clear(); container = null; },
  };
}
