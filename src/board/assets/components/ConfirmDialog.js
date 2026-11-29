import {
  buttonClasses,
  escapeHtml,
  panelClasses,
} from "./helpers.js";

/**
 * ConfirmDialog component — modal for destructive actions.
 * Shows confirmation with cancel/confirm buttons before executing.
 */
export function createConfirmDialog() {
  let container = null;
  let lastProps = null;

  return {
    mount(el) {
      container = el;
      return this;
    },

    /**
     * @param {{
     *   open: boolean,
     *   title?: string,
     *   message?: string,
     *   confirmLabel?: string,
     *   cancelLabel?: string,
     *   tone?: string,
     * } | null} props
     */
    update(props) {
      if (!container) return;

      if (!props || !props.open) {
        if (lastProps?.open) {
          container.innerHTML = "";
        }
        lastProps = props;
        return;
      }

      const {
        title = "Confirm action",
        message = "This action cannot be undone. Are you sure?",
        confirmLabel = "Confirm",
        cancelLabel = "Cancel",
        tone = "destructive",
      } = props;

      container.innerHTML = `
        <div class="board-confirm-backdrop fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-md" data-close-confirm role="presentation">
          <section class="${panelClasses("board-confirm-panel")}" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-desc" data-overlay-root tabindex="-1">
            <h3 id="confirm-dialog-title">${escapeHtml(title)}</h3>
            <p id="confirm-dialog-desc">${escapeHtml(message)}</p>
            <div class="board-confirm-actions mt-6 flex justify-end gap-3">
              <button type="button" class="${buttonClasses()}" data-action="cancel-delete" data-overlay-initial-focus>${escapeHtml(cancelLabel)}</button>
              <button type="button" class="${buttonClasses({ kind: "primary" })} ${tone === "destructive" ? "board-button--destructive" : ""}" data-action="confirm-delete">${escapeHtml(confirmLabel)}</button>
            </div>
          </section>
        </div>
      `;
      lastProps = props;
    },

    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastProps = null;
    },
  };
}
