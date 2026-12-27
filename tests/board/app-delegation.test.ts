import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, mock, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { renderIdeaShell } from "../../src/board/assets/components/IdeaModal.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { createDelegation } from "../../src/board/assets/runtime/delegation.js";

// @ts-expect-error Browser modules are plain JavaScript.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";

const originalWindow = globalThis.window;
const originalDocument = globalThis.document;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function delegate(actions: object) {
  const listeners = new Map<string, EventListener>();
  const root = { addEventListener(type: string, handler: EventListener) { listeners.set(type, handler); } };
  globalThis.window = root as unknown as Window & typeof globalThis;
  createDelegation(root, actions);
  return (event: string, target: object, init: object = {}) => {
    const preventDefault = mock();
    listeners.get(event)!({ target, preventDefault, ...init } as unknown as Event);
    return preventDefault;
  };
}

afterEach(() => {
  if (originalDocument) globalThis.document = originalDocument;
  else Reflect.deleteProperty(globalThis, "document");
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
    return;
  }

  globalThis.window = originalWindow;
});

describe("board app delegated action wiring", () => {
  test("copy targets a row or header once and preserves search and selection on success or denial", async () => {
    const first = "b48ff295-0479-494e-a601-3d8b33358297";
    const second = "998001af-1e4a-41f0-98ab-e438a53691fa";
    const model = createStore({ epics: [first, second].map(id => ({ id, title: "Ship " + id })) });
    const actions = createBoardActions({ model, rerender() {} });
    const writes: string[] = [];
    let denied = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(id: string) {
        writes.push(id);
        if (denied) throw new Error("Denied");
      },
    } });
    const copyEpicId = mock((id: string) => actions.copyEpicId(id));
    const emit = delegate({ copyEpicId, openEpic: actions.openEpic });
    const copy = async (id: string, reject = false) => {
      denied = reject;
      const state = model.getBoardState();
      const count = writes.length;
      emit("click", { closest: (key: string) => key === "[data-copy-epic-id]" ? { dataset: { copyEpicId: id } } : null });
      await copyEpicId.mock.results.at(-1)?.value;
      expect(writes.slice(count)).toEqual([id]);
      expect(model.getBoardState()).toBe(state);
      if (reject) expect(model.store.copyFeedback.error).toMatchObject({ type: "error", title: "Copy failed" });
      else expect(model.store.copyFeedback).toEqual({ epicId: id });
      expect(model.store.notice).toBeNull();
    };
    model.syncState({ screen: "epics", selectedEpicId: second, search: "ship" });
    await copy(first);
    await copy(second);
    await copy(first, true);
    expect(model.store).toMatchObject({ screen: "epics", selectedEpicId: second, search: "ship" });
    emit("click", { closest: (key: string) => key === "[data-open-epic]" ? { dataset: { openEpic: first } } : null });
    expect(model.store).toMatchObject({ screen: "tasks", selectedEpicId: first });
    for (const change of [() => actions.setPane("plan"), () => actions.setView("list"),
      () => actions.setView("kanban"), () => actions.setPane("conversation")]) {
      change();
      await copy(first);
      await copy(first, true);
    }
  });

  test("a delayed clipboard denial cannot erase newer feedback or a pending Retry", async () => {
    const model = createStore({ epics: [] });
    const actions = createBoardActions({ model, rerender() {} });
    const retry = { type: "error", message: "Failed to save", retryLabel: "Retry", retryMutationId: "save" };
    model.store.notice = retry;
    const first = Promise.withResolvers<void>();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: (id: string) => id === "first" ? first.promise : Promise.resolve(),
    } });
    const pending = actions.copyEpicId("first");
    await actions.copyEpicId("second");
    first.reject(new Error("Denied"));
    await pending;
    expect(model.store.copyFeedback).toEqual({ epicId: "second" });
    await actions.copyEpicId("first");
    expect(model.store.copyFeedback.error.title).toBe("Copy failed");
    expect(model.store.notice).toBe(retry);
    actions.dismissNotice();
    expect(model.store.copyFeedback).toBeNull();
    expect(model.store.notice).toBe(retry);
  });

  test("clipboard fallback removes its temporary field and restores focus even when copying throws", async () => {
    const focus = mock();
    const remove = mock();
    const field = { setAttribute() {}, style: {}, focus() {}, select() {}, setSelectionRange() {}, remove };
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    globalThis.document = {
      activeElement: { focus }, body: { append() {} }, createElement: () => field,
      execCommand() { throw new Error("Denied"); },
    } as unknown as Document;
    const model = createStore({ epics: [] });
    await createBoardActions({ model, rerender() {} }).copyEpicId("first");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(model.store.copyFeedback.epicId).toBeUndefined();
    expect(model.store.copyFeedback.error.type).toBe("error");
  });

  test("Ideas routes row activation and selection independently, including while another write is queued", () => {
    const actions = {
      isMutating: () => true, openIdea: mock(), selectIdea: mock(), submitIdea: mock(), showIdeas: mock(),
      copyIdeaPrompt: mock(), clearIdeaSelection: mock(),
    };
    const dispatch = delegate(actions);
    const emit = (event: string, selector: string, dataset: object) => {
      const target = { closest: (key: string) => key === selector ? target : null, dataset, checked: true };
      dispatch(event, target);
      return target;
    };
    emit("click", "[data-nav]", { nav: "ideas" });
    expect(actions.showIdeas).toHaveBeenCalledTimes(1);
    emit("change", "[data-select-idea]", { selectIdea: "a" });
    expect(actions.openIdea).not.toHaveBeenCalled();
    expect(actions.selectIdea).toHaveBeenCalledWith("a", true);
    const button = emit("click", "[data-open-idea]", { openIdea: "b" });
    expect(actions.openIdea).toHaveBeenCalledWith("b", button);
    const prompt = emit("click", "[data-copy-idea-prompt]", { copyIdeaPrompt: "detail" });
    emit("click", "[data-clear-idea-selection]", {});
    expect(actions.copyIdeaPrompt).toHaveBeenCalledTimes(1);
    expect(actions.copyIdeaPrompt).toHaveBeenCalledWith(prompt);
    expect(actions.clearIdeaSelection).toHaveBeenCalledTimes(1);
    expect(actions.openIdea).toHaveBeenCalledTimes(1);
    expect(actions.selectIdea).toHaveBeenCalledTimes(1);
    emit("submit", "[data-create-idea]", {});
    expect(actions.submitIdea).toHaveBeenCalledTimes(1);
  });

  test("idea dialog panes, mutations and dismissal use delegation without invoking task actions", () => {
    const ideaModal = { pane: mock(), input: mock(), submit: mock(), edit: mock(), cancel: mock() };
    const actions = { ideaModal, closeIdea: mock(), archiveIdea: mock(), refreshIdea: mock(), isMutating: () => true };
    const emit = delegate(actions);
    const click = (match: string, dataset = {}) => {
      const button = { dataset, closest: (selector: string) => selector === match ? button : null };
      emit("click", button);
      return button;
    };
    click("[data-idea-pane]", { ideaPane: "activity" });
    expect(ideaModal.pane).toHaveBeenCalledWith("activity");
    for (const ideaForm of ["edit", "comment"]) {
      const form = { dataset: { ideaForm }, closest: () => null };
      const field = { form };
      emit("input", field);
      expect(ideaModal.input).toHaveBeenLastCalledWith(field);
      expect(emit("submit", form)).toHaveBeenCalledTimes(1);
      expect(ideaModal.submit).toHaveBeenLastCalledWith(ideaForm);
    }
    const archive = click("[data-archive-idea]");
    expect(actions.archiveIdea).toHaveBeenCalledWith(archive);
    click("[data-refresh-idea]");
    expect(actions.refreshIdea).toHaveBeenCalledTimes(1);
    const backdrop = { classList: { contains: () => true }, closest: (s: string) => s === "[data-close-idea]" ? backdrop : null };
    emit("click", { closest: backdrop.closest });
    expect(actions.closeIdea).not.toHaveBeenCalled();
    emit("click", backdrop);
    expect(actions.closeIdea).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["MacIntel", "⌘+Enter", "Meta+Enter"],
    ["macOS", "⌘+Enter", "Meta+Enter"],
    ["Win32", "Ctrl+Enter", "Control+Enter"],
    ["Linux x86_64", "Ctrl+Enter", "Control+Enter"],
  ])("only the shown %s shortcut submits the idea comment form once", (platform, hint, shortcut) => {
    const shell = renderIdeaShell(platform);
    expect(shell).toContain(`<kbd id="idea-shortcut">${hint}</kbd>`);
    const keys = shell.match(/aria-keyshortcuts="([^"]+)"/)?.[1];
    expect(keys).toBe(shortcut);
    const submit = mock();
    const emit = delegate({ ideaModal: { submit }, handleKeydown: mock() });
    const send = { disabled: false, getAttribute: (name: string) => name === "aria-keyshortcuts" ? keys : null };
    const form = {
      dataset: { ideaForm: "comment" }, closest: () => null, querySelector: () => send,
      requestSubmit(button: object) { expect(button).toBe(send); emit("submit", form); },
    };
    const field = { form, name: "comment" };
    const mac = shortcut === "Meta+Enter";
    const press = (changes = {}, target: object = field) => emit("keydown", target, {
      key: "Enter", metaKey: mac, ctrlKey: !mac, ...changes,
    });
    expect(press({ metaKey: false, ctrlKey: false })).not.toHaveBeenCalled();
    for (const changes of [
      { metaKey: !mac, ctrlKey: mac }, { metaKey: true, ctrlKey: true }, { shiftKey: true }, { altKey: true },
      { key: "a" }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true },
    ]) expect(press(changes)).not.toHaveBeenCalled();
    press({}, { form, name: "title" });
    press({}, { ...field, form: { dataset: { ideaForm: "edit" } } });
    press({}, { ...field, readOnly: true });
    send.disabled = true;
    press();
    expect(submit).not.toHaveBeenCalled();
    send.disabled = false;
    expect(press()).toHaveBeenCalledTimes(1);
    expect(press({ repeat: true })).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith("comment");
  });

  test("forwards shared workspace actions to delegation", () => {
    const appSource = readFileSync(join(process.cwd(), "src/board/assets/app.js"), "utf8");

    expect(appSource).toContain("setBoardOption: (key, value) => actions.setBoardOption(key, value)");
    expect(appSource).toContain("toggleBoardGroup: (key) => actions.toggleBoardGroup(key)");
  });

  test("closes confirmation before the delete can rerender the reading pane", () => {
    const source = readFileSync(join(process.cwd(), "src/board/assets/app.js"), "utf8");
    const confirm = source.slice(source.indexOf("confirmDelete:"), source.indexOf("cancelDelete:"));
    expect(confirm).toMatch(/pendingConfirm = null;\s*confirmDialog\.update\(null\);\s*syncOverlayEnvironment\(\);\s*action\(\);/);
  });

  test("routes confirm dialog buttons before backdrop close handling", () => {
    const cancelDelete = mock(() => {});
    const emit = delegate({ isMutating: () => false, cancelDelete });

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

    emit("click", cancelButton);

    expect(cancelDelete).toHaveBeenCalledTimes(1);
  });

  test("delegated Activity input and Clear search stay in Activity without changing task search", async () => {
    const model = createStore({ epics: [{ id: "e" }], tasks: [], subtasks: [] });
    model.syncState({ screen: "tasks", selectedEpicId: "e", pane: "conversation", search: "draft" });
    const actions = createBoardActions({ model, rerender() {} });
    const emit = delegate({ updateSearch: actions.updateSearch, clearActivitySearch: actions.clearSearch });
    emit("input", { id: "board-search-input", value: "reopened" });
    await new Promise(resolve => setTimeout(resolve, 220));
    expect(model.store).toMatchObject({ pane: "conversation", activitySearch: "reopened", search: "draft" });
    emit("click", { closest: (s: string) => s === "[data-clear-activity-search]" });
    expect(model.store).toMatchObject({ pane: "conversation", activitySearch: "", search: "draft" });
  });

  test("routes the workspace view switch", () => {
    const setView = mock(() => {});
    const emit = delegate({ isMutating: () => false, setView });

    const rowsButton = {
      dataset: { view: "list" },
      closest(selector: string) {
        return selector === "[data-view]" ? rowsButton : null;
      },
    };

    emit("click", rowsButton);

    expect(setView).toHaveBeenCalledWith("list");
  });

  test("keeps task modal body as the constrained scroll surface", () => {
    const css = readFileSync(join(process.cwd(), "src/board/assets/styles/task-detail.css"), "utf8");
    const modal = css.match(/\.reader-shell \.board-task-modal\s*\{[^}]+\}/)?.[0];
    const story = css.match(/\.task-story\s*\{[^}]+\}/)?.[0];

    expect(modal).toContain("height: calc(100dvh - 48px)");
    expect(modal).toContain("overflow: hidden");
    expect(story).toContain("min-height: 0");
    expect(story).toContain("overflow: auto");
    expect(story).toContain("overscroll-behavior: contain");
    expect(css).toContain(".reader-shell .board-task-modal {width: 100vw; height: 100dvh;");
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
