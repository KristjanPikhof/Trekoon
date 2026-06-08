import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, mock, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createDelegation } from "../../src/board/assets/runtime/delegation.js";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
    return;
  }

  globalThis.window = originalWindow;
});

describe("board app delegated action wiring", () => {
  test("forwards recently-done load-more actions to delegation", () => {
    const appSource = readFileSync(join(process.cwd(), "src/board/assets/app.js"), "utf8");

    expect(appSource).toContain("loadMoreDoneEpics: () => actions.loadMoreDoneEpics()");
    expect(appSource).toContain("loadMoreDoneTasks: () => actions.loadMoreDoneTasks()");
  });

  test("routes confirm dialog buttons before backdrop close handling", () => {
    const listeners = new Map<string, EventListener>();
    const root = {
      addEventListener(type: string, listener: EventListener) {
        listeners.set(type, listener);
      },
      removeEventListener() {},
    } as unknown as HTMLElement;

    const cancelDelete = mock(() => {});
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
    } as unknown as Window & typeof globalThis;

    const actions = {
      isMutating: () => false,
      cancelDelete,
    };

    createDelegation(root, actions);
    const clickListener = listeners.get("click");
    expect(clickListener).toBeDefined();

    const backdrop = {
      classList: { contains: (className: string) => className === "board-confirm-backdrop" },
    };
    const cancelButton = {
      dataset: { action: "cancel-delete" },
      closest(selector: string) {
        if (selector === "[data-action='confirm-delete'], [data-action='cancel-delete']") return cancelButton;
        if (selector === "[data-close-confirm]") return backdrop;
        return null;
      },
    };

    clickListener?.({ target: cancelButton } as unknown as Event);

    expect(cancelDelete).toHaveBeenCalledTimes(1);
  });

  test("closes transient workspace action menus when switching views", () => {
    const listeners = new Map<string, EventListener>();
    const openMenu = { open: true };
    const root = {
      addEventListener(type: string, listener: EventListener) {
        listeners.set(type, listener);
      },
      removeEventListener() {},
      querySelectorAll(selector: string) {
        return selector === "details.board-wh__actions-menu[open]" ? [openMenu] : [];
      },
    } as unknown as HTMLElement;

    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
    } as unknown as Window & typeof globalThis;

    const setView = mock(() => {});
    createDelegation(root, {
      isMutating: () => false,
      setView,
    });

    const rowsButton = {
      dataset: { view: "list" },
      closest(selector: string) {
        return selector === "[data-view]" ? rowsButton : null;
      },
    };

    listeners.get("click")?.({ target: rowsButton } as unknown as Event);

    expect(openMenu.open).toBe(false);
    expect(setView).toHaveBeenCalledWith("list");
  });

  test("keeps task modal body as the constrained scroll surface", () => {
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");

    expect(cssSource).toContain("width: min(76vw, 1100px) !important;");
    expect(cssSource).toContain("height: min(920px, calc(100dvh - 2rem));");
    expect(cssSource).toContain(".board-task-modal > div,\n.board-task-modal .board-detail-surface");
    expect(cssSource).toContain("height: 100%;");
    expect(cssSource).toContain("max-width: none;");
    expect(cssSource).toContain("padding: 0 !important;");
    expect(cssSource).toContain("place-items: stretch !important;");
  });

  test("lets confirm dialog actions wrap on narrow screens", () => {
    const confirmSource = readFileSync(join(process.cwd(), "src/board/assets/components/ConfirmDialog.js"), "utf8");
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");

    expect(confirmSource).toContain("board-confirm-actions");
    expect(cssSource).toContain(".board-confirm-actions {\n  flex-wrap: wrap;");
    expect(cssSource).toContain(".board-confirm-actions button {\n  min-width: 116px;");
    expect(cssSource).toContain(".board-confirm-actions button {\n    width: 100%;");
  });
});
