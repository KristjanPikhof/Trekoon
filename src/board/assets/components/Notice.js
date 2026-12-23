import {
  buttonClasses,
  escapeHtml,
  renderCheckIcon,
  renderIcon,
} from "./helpers.js";

/**
 * Successful writes are transient. Keep retryable errors available until handled.
 */
export function createNotice() {
  let container = null;
  let dismissTimer = null;
  let lastNotice = null;

  function clearTimer() {
    if (dismissTimer !== null) {
      clearTimeout(dismissTimer);
      dismissTimer = null;
    }
  }

  return {
    mount(el) {
      container = el;
      return this;
    },

    /**
     * @param {{ notice: { type: string, message: string, title?: string, retryLabel?: string } | null, onDismiss?: () => void, onRetry?: () => void }} props
     */
    update(props) {
      if (!container) return;
      const { notice, onDismiss, onRetry } = props;

      if (!notice) {
        if (lastNotice) {
          container.innerHTML = "";
          lastNotice = null;
          clearTimer();
        }
        return;
      }

      // Same notice — skip
      if (
        lastNotice
        && lastNotice.type === notice.type
        && lastNotice.message === notice.message
        && lastNotice.retryMutationId === notice.retryMutationId
      ) {
        return;
      }

      const retryLabel = typeof notice.retryLabel === "string" ? notice.retryLabel.trim() : "";
      const persistent = notice.code === "invalid_link" || notice.code === "live_updates_disabled";
      const tone = ["error", "warning"].includes(notice.type) ? notice.type : "success";
      const defaultTitle = { error: "Action blocked", warning: "Warning", success: "Saved" };
      const noticeTitle = typeof notice.title === "string" && notice.title.trim().length > 0
        ? notice.title.trim()
        : defaultTitle[tone];

      container.innerHTML = `
        <div class="board-toast-region" role="presentation">
          <section class="board-toast board-toast--${tone}" role="${notice.type === "error" ? "alert" : "status"}" aria-live="${notice.type === "error" ? "assertive" : "polite"}" aria-atomic="true">
            <div class="board-toast__icon board-toast__icon--${tone}">
              ${tone === "success" ? renderCheckIcon() : renderIcon("warning")}
            </div>
            <div class="board-toast__content">
              <p class="board-toast__title" id="board-notice-title">${escapeHtml(noticeTitle)}</p>
              <p class="board-toast__message">${escapeHtml(notice.message)}</p>
              ${retryLabel ? `<button type="button" class="${buttonClasses()}" data-board-notice-retry>${escapeHtml(retryLabel)}</button>` : ""}
              ${retryLabel || persistent ? `<button type="button" class="${buttonClasses()}" data-action="dismiss-notice">Dismiss</button>` : ""}
            </div>
          </section>
        </div>
      `;
      lastNotice = { type: notice.type, message: notice.message, retryMutationId: notice.retryMutationId };

      // Keep actionable notices until Retry or Dismiss. Other notices expire after four seconds.
      clearTimer();
      const retryButton = typeof container.querySelector === "function"
        ? container.querySelector("[data-board-notice-retry]")
        : null;
      if (retryButton && typeof retryButton.addEventListener === "function" && typeof onRetry === "function") {
        retryButton.addEventListener("click", onRetry);
      }
      if (!persistent && !retryButton && typeof onDismiss === "function") {
        dismissTimer = setTimeout(() => {
          onDismiss();
          dismissTimer = null;
        }, 4000);
      }
    },

    unmount() {
      clearTimer();
      if (container) container.innerHTML = "";
      container = null;
      lastNotice = null;
    },
  };
}
