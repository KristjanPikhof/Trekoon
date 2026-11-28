import { preserveFormState, preserveDetailsState } from "./Component.js";
import { renderTaskSurface } from "./Inspector.js";
import {
  isCompactViewport,
  panelClasses,
} from "./helpers.js";

/**
 * TaskModal component — full-screen backdrop modal for task detail.
 * Preserves form state across updates within the same task.
 */
export function createTaskModal() {
  let container = null;
  let currentTaskId = null;
  let previousTask = null;

  function getResetFormIds(nextTask) {
    if (!previousTask || previousTask.id !== nextTask.id) {
      return [];
    }

    const resetFormIds = [];
    resetFormIds.push(`form:task-status:${nextTask.id}`);
    if (nextTask.subtasks.length > previousTask.subtasks.length) {
      resetFormIds.push(`form:task-create-subtask:${nextTask.id}`);
    }
    if (nextTask.blockedBy.length > previousTask.blockedBy.length) {
      resetFormIds.push(`form:task-dependency:${nextTask.id}`);
    }
    return resetFormIds;
  }

  function render(props) {
    const { task, epics, snapshot, isMutating = false } = props;
    const compact = isCompactViewport();

    const surfaceOptions = {
      titleId: "board-task-modal-title",
      closeLabel: compact ? "Back to board" : "Close",
      containerClassName: "board-detail-surface board-detail-surface--modal",
      detailEyebrow: compact ? "Task focus mode" : "Task detail",
      scrollSurface: "task-modal",
    };

    return `
      <div class="board-task-modal-backdrop fixed inset-0 z-30 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-md" data-close-task>
        <section class="board-task-modal ${panelClasses("grid max-h-[calc(100dvh-2rem)] w-full grid-rows-[1fr] overflow-hidden p-5 sm:p-6")}" role="dialog" aria-modal="true" aria-labelledby="board-task-modal-title" data-overlay-root tabindex="-1">
          <div class="h-full min-h-0">
            ${renderTaskSurface({ task, epics, snapshot, isMutating, notice: props.notice, draftRevision: props.draftRevision, options: surfaceOptions })}
          </div>
        </section>
      </div>
    `;
  }

  return {
    mount(el) {
      container = el;
      return this;
    },

    /**
     * @param {{ task: object|null, epics: object[], snapshot: object, isMutating: boolean } | null} props
     */
    update(props) {
      if (!container) return;

      if (!props || !props.task) {
        if (currentTaskId) {
          container.innerHTML = "";
          currentTaskId = null;
          previousTask = null;
        }
        return;
      }

      const resetFormIds = getResetFormIds(props.task);

      if (currentTaskId === props.task.id) {
        const priorForm = container.querySelector?.("[data-pilot-steer]");
        const draftRevision = priorForm?.elements.instruction.value.trim()
          ? Number(priorForm.dataset.draftRevision)
          : undefined;
        const scroll = container.querySelector?.('[data-scroll-surface="task-modal"]')?.scrollTop;
        const focused = container.contains?.(document.activeElement) ? document.activeElement : null;
        const focusKey = focused?.dataset.pilotFocus;
        const focusedHref = focused?.matches("a[href]") ? focused.getAttribute("href") : null;
        preserveDetailsState(container, () => {
          preserveFormState(container, () => {
            container.innerHTML = render({ ...props, draftRevision });
          }, { resetFormIds });
        });
        if (focusKey || focusedHref) {
          const target = [...container.querySelectorAll("[data-pilot-focus], a[href]")].find(el =>
            (focusKey && el.dataset.pilotFocus === focusKey) || (focusedHref && el.getAttribute("href") === focusedHref));
          target?.focus({ preventScroll: true });
        }
        if (scroll) container.querySelector('[data-scroll-surface="task-modal"]').scrollTop = scroll;
      } else {
        container.innerHTML = render(props);
        currentTaskId = props.task.id;
      }

      previousTask = props.task;
    },

    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      currentTaskId = null;
      previousTask = null;
    },
  };
}
