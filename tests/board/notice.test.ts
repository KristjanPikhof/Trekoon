import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createNotice } from "../../src/board/assets/components/Notice.js";

function createMockContainer() {
  let html = "";
  let retryButton: null | {
    addEventListener: (type: string, listener: () => void) => void;
    click: () => void;
  } = null;

  const container = {} as HTMLElement & {
    innerHTML: string;
    querySelector?: (selector: string) => unknown;
  };

  Object.defineProperty(container, "innerHTML", {
    get() {
      return html;
    },
    set(value: string) {
      html = value;
      retryButton = value.includes("data-board-notice-retry")
        ? (() => {
            let clickListener: null | (() => void) = null;
            return {
              addEventListener(type: string, listener: () => void) {
                if (type === "click") {
                  clickListener = listener;
                }
              },
              click() {
                clickListener?.();
              },
            };
          })()
        : null;
    },
  });

  container.querySelector = (selector: string) => {
    if (selector === "[data-board-notice-retry]") {
      return retryButton;
    }
    return null;
  };

  return {
    container,
    getHtml() {
      return html;
    },
    clickRetry() {
      retryButton?.click();
    },
  };
}

describe("board notice", () => {
  test("renders success notices as compact toasts", () => {
    const { container, getHtml } = createMockContainer();
    const notice = createNotice().mount(container);

    notice.update({
      notice: {
        type: "success",
        title: "Saved",
        message: "Task saved.",
      },
    });

    const html = getHtml();
    expect(html).toContain("board-toast-region");
    expect(html).toContain("board-toast board-toast--success");
    expect(html).toContain("Task saved.");
  });

  test("shows a warning indicator when live updates disconnect", () => {
    const { container, getHtml } = createMockContainer();
    const notice = createNotice().mount(container);
    notice.update({ notice: { type: "warning", message: "Reconnecting to the server." } });
    expect(getHtml()).toContain("board-toast--warning");
    expect(getHtml()).toContain('<svg class="frame-icon" aria-hidden="true"');
    expect(getHtml()).not.toContain(">warning<");
    expect(getHtml()).toContain(">Warning</p>");
  });

  test("keeps stale-link guidance dismissible without offering a mutation retry", () => {
    const { container, getHtml } = createMockContainer();
    createNotice().mount(container).update({
      notice: { code: "invalid_link", type: "warning", message: "Choose another epic." },
    });
    expect(getHtml()).toContain('data-action="dismiss-notice"');
    expect(getHtml()).not.toContain("data-board-notice-retry");
  });

  test("rebinds retry handlers for repeated identical notices", () => {
    const { container, clickRetry } = createMockContainer();
    const notice = createNotice().mount(container);
    let retryCalls = 0;

    notice.update({
      notice: {
        type: "error",
        title: "Action failed",
        message: "DELETE /api/subtasks/subtask-1 timed out",
        retryLabel: "Retry",
        retryMutationId: 1,
      },
      onRetry() {
        retryCalls += 1;
      },
    });
    clickRetry();

    notice.update({
      notice: {
        type: "error",
        title: "Action failed",
        message: "DELETE /api/subtasks/subtask-1 timed out",
        retryLabel: "Retry",
        retryMutationId: 2,
      },
      onRetry() {
        retryCalls += 1;
      },
    });
    clickRetry();

    expect(retryCalls).toBe(2);
  });

  test("keeps toast layer above board overlays", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");
    const toastRule = cssSource.match(/\.board-toast-region\s*\{[^}]+\}/)?.[0] ?? "";

    expect(toastRule).toContain("z-index: 70;");
  });
});
