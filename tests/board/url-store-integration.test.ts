import { afterEach, describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createStore } from "../../src/board/assets/state/store.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { syncUrlHash } from "../../src/board/assets/state/url.js";
// @ts-expect-error Untyped browser asset modules are exercised directly in tests.
import { createBoardScroll } from "../../src/board/assets/runtime/board-scroll.js";
import { openIdea, plannedIdea } from "../fixtures/ideas";

type StorageShape = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
};

type MockWindow = {
  location: {
    pathname: string;
    search: string;
    hash: string;
  };
  history: {
    pushState: (state: unknown, title: string, url?: string | URL | null) => void;
    replaceState: (state: unknown, title: string, url?: string | URL | null) => void;
  };
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
};

function createMockStorage(seed: Record<string, string> = {}): StorageShape {
  const values = new Map(Object.entries(seed));

  return {
    clear() {
      values.clear();
    },
    getItem(key) {
      return values.get(key) ?? null;
    },
    removeItem(key) {
      values.delete(key);
    },
    setItem(key, value) {
      values.set(key, value);
    },
  };
}

function createMockDocument(searchInput: HTMLInputElement | null = null) {
  return {
    activeElement: null,
    querySelector(selector: string) {
      if (selector === "#board-search-input") {
        return searchInput;
      }
      return null;
    },
  } as unknown as Document;
}

function setActiveElement(documentRef: Document, element: Element | null) {
  (documentRef as { activeElement: Element | null }).activeElement = element;
}

function createMockWindow(pathname = "/board") {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const calls: Array<{ mode: "push" | "replace"; url: string }> = [];
  const location = {
    pathname,
    search: "",
    hash: "",
  };

  const applyUrl = (url: string | URL | null | undefined) => {
    const value = String(url ?? "");
    const hashIndex = value.indexOf("#");
    location.hash = hashIndex >= 0 ? value.slice(hashIndex) : "";
  };

  const mockWindow: MockWindow = {
    location,
    history: {
      pushState(_state, _title, url) {
        calls.push({ mode: "push", url: String(url ?? "") });
        applyUrl(url);
      },
      replaceState(_state, _title, url) {
        calls.push({ mode: "replace", url: String(url ?? "") });
        applyUrl(url);
      },
    },
    addEventListener(type, listener) {
      const current = listeners.get(type) ?? new Set();
      current.add(listener);
      listeners.set(type, current);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
  };

  return {
    calls,
    emit(type: string) {
      const event = { type } as Event;
      for (const listener of listeners.get(type) ?? []) {
        if (typeof listener === "function") {
          listener(event);
          continue;
        }
        listener.handleEvent(event);
      }
    },
    window: mockWindow,
  };
}

const originalDocument = globalThis.document;
const originalHTMLInputElement = globalThis.HTMLInputElement;
const originalLocalStorage = globalThis.localStorage;
const originalWindow = globalThis.window;

afterEach(() => {
  if (originalDocument === undefined) {
    Reflect.deleteProperty(globalThis, "document");
  } else {
    globalThis.document = originalDocument;
  }

  if (originalLocalStorage === undefined) {
    Reflect.deleteProperty(globalThis, "localStorage");
  } else {
    globalThis.localStorage = originalLocalStorage;
  }

  if (originalHTMLInputElement === undefined) {
    Reflect.deleteProperty(globalThis, "HTMLInputElement");
  } else {
    globalThis.HTMLInputElement = originalHTMLInputElement;
  }

  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
  } else {
    globalThis.window = originalWindow;
  }
});

function createSnapshot() {
  return {
    epics: [
      { id: "epic-1", title: "Epic 1", status: "todo", createdAt: 200 },
      { id: "epic-2", title: "Epic 2", status: "todo", createdAt: 100 },
    ],
    tasks: [
      { id: "task-1", epicId: "epic-1", title: "Task 1", status: "todo" },
      { id: "task-2", epicId: "epic-2", title: "Task 2", status: "todo" },
    ],
    subtasks: [],
    dependencies: [],
  };
}

function createActions(model: ReturnType<typeof createStore>, overrides: Partial<{
  rerender: () => void;
  closeActiveOverlay: () => void;
  closeTopmostDisclosure: () => boolean;
  dismissSearch: () => boolean;
  hasOpenOverlay: () => boolean;
}> = {}) {
  return createBoardActions({
    model,
    api: {
      addDependency() {},
      createSubtask() {},
      deleteSubtask() {},
      patchEpic() {},
      patchSubtask() {},
      patchTask() {},
      removeDependency() {},
    },
    rerender() {},
    normalizeSnapshot(snapshot: unknown) {
      return snapshot;
    },
    normalizeStatus(status: string) {
      return status;
    },
    applyTheme() {},
    closeTopmostDisclosure() {
      return false;
    },
    dismissSearch() {
      return false;
    },
    hasOpenOverlay() {
      return false;
    },
    closeActiveOverlay() {},
    focusSearch() {},
    focusTaskDetail() {},
    searchFocusKeys: new Set(["/"]),
    ...overrides,
  });
}

function createMockSearchInput() {
  class MockSearchInput {
    id = "board-search-input";
    value = "";
    blurred = false;
    focused = false;
    focusCalls = 0;

    focus() {}

    blur() {
      this.blurred = true;
    }

    setSelectionRange() {}
  }

  return new MockSearchInput() as unknown as HTMLInputElement & { blurred: boolean };
}

describe("board URL/store integration", () => {
  test("idea links open a separate dialog entry and Back restores the list, checked rows and prior task", () => {
    const browser = createMockWindow();
    globalThis.window = browser.window as unknown as Window & typeof globalThis;
    const snapshot = { ...createSnapshot(), ideas: [openIdea, { ...plannedIdea, id: "planned" }] };
    const model = createStore(snapshot);
    const actions = createActions(model);
    const stop = syncUrlHash(model);
    const restore = (hash: string) => {
      window.location.hash = hash;
      browser.emit("popstate");
    };
    actions.selectTask("task-1");
    const task = window.location.hash;
    actions.showIdeas();
    actions.selectIdea(openIdea.id, true);
    actions.updateSearch("filters");
    actions.setIdeaStatus("planned");
    const list = window.location.hash;
    actions.openIdea("planned");
    const dialog = "#screen=ideas&idea=planned&status=planned&search=filters";
    expect(browser.calls.at(-1)).toEqual({ mode: "push", url: `/board${dialog}` });
    expect(model.store).toMatchObject({ ideaModalOpen: true, taskModalOpen: false, selectedTaskId: null });
    restore(list);
    expect(model.store).toMatchObject({ ideaModalOpen: false, selectedIdeaId: null, ideaStatus: "planned", search: "filters" });
    restore(dialog);
    expect(model.store).toMatchObject({ ideaModalOpen: true, selectedIdeaId: "planned" });
    actions.closeIdea();
    expect(window.location.hash).toBe(list);
    expect(model.store.selectedIdeaIds).toEqual(new Set([openIdea.id]));
    restore(task);
    expect(model.store).toMatchObject({ ideaModalOpen: false, taskModalOpen: true, selectedTaskId: "task-1" });
    restore(`#screen=ideas&idea=${openIdea.id}`);
    expect(model.store).toMatchObject({ screen: "ideas", ideaModalOpen: true, taskModalOpen: false, selectedIdeaId: openIdea.id });
    restore("#screen=ideas&idea=planned");
    expect(window.location.hash).toBe("#screen=ideas&idea=planned&status=planned");
    restore("#screen=ideas&idea=missing&search=keep");
    expect(model.store).toMatchObject({ ideaModalOpen: false, notice: { code: "invalid_link" } });
    expect(window.location.hash).toBe("#screen=ideas&search=keep");
    stop();
    window.location.hash = dialog;
    const reload = createStore(snapshot);
    const cleanup = syncUrlHash(reload);
    expect(reload.store).toMatchObject({ screen: "ideas", ideaModalOpen: true, selectedIdeaId: "planned", search: "filters" });
    cleanup();
  });

  test("Ideas needs no epic, isolates pending search from All epics and normalizes mixed links", () => {
    const browser = createMockWindow();
    globalThis.window = browser.window as unknown as Window & typeof globalThis;
    const model = createStore({ epics: [], tasks: [] });
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);
    actions.updateSearch("directory");
    actions.showIdeas();
    expect(browser.calls.at(-2)?.url).toBe("/board#screen=epics&search=directory");
    expect(browser.calls.at(-1)).toEqual({ mode: "push", url: "/board#screen=ideas" });
    expect(model.store).toMatchObject({ screen: "ideas", ideaStatus: "open", search: "", selectedEpicId: null });
    actions.updateSearch("filter");
    actions.setPane("archive");
    expect(model.store).toMatchObject({ screen: "epics", pane: "archive", search: "" });
    window.location.hash = "#screen=ideas&epic=absent&task=no&status=unknown&pane=archive";
    browser.emit("popstate");
    expect(window.location.hash).toBe("#screen=ideas");
    expect(model.store).toMatchObject({ screen: "ideas", ideaStatus: "open", taskModalOpen: false, notice: null });
    cleanup();
  });

  test("Ideas reloads status and query in one history entry; Back restores each epic pane and query", () => {
    for (const [pane, view] of [["tools", "list"], ["tools", "kanban"], ["conversation", "list"], ["plan", "kanban"]]) {
      const browser = createMockWindow();
      globalThis.window = browser.window as unknown as Window & typeof globalThis;
      globalThis.localStorage = createMockStorage() as Storage;
      const data = createSnapshot();
      const model = createStore(data);
      const actions = createActions(model);
      const cleanup = syncUrlHash(model);
      actions.openEpic("epic-2");
      actions.setView(view);
      actions.updateSearch("task");
      actions.setPane(pane);
      if (pane === "conversation") actions.updateSearch("comment");
      actions.showIdeas();
      const previous = browser.calls.at(-2)!.url;
      expect(browser.calls.at(-1)).toEqual({ mode: "push", url: "/board#screen=ideas" });
      expect(model.getBoardState()).toMatchObject({ screen: "ideas", selectedEpicId: "epic-2", visibleTasks: [], selectedTaskId: null });
      actions.updateSearch("notes & draft");
      actions.setIdeaStatus("planned");
      actions.setIdeaStatus("archived");
      expect(browser.calls.slice(-3).map(call => call.mode)).toEqual(["replace", "replace", "replace"]);
      expect(window.location.hash).toBe("#screen=ideas&status=archived&search=notes+%26+draft");
      cleanup();
      const reload = createStore(data);
      const nav = createActions(reload);
      const stop = syncUrlHash(reload, { beforeRestore: nav.cancelPendingSearch });
      expect(reload.store).toMatchObject({ screen: "ideas", ideaStatus: "archived", search: "notes & draft" });
      nav.updateSearch("stale");
      window.location.hash = previous.slice(previous.indexOf("#"));
      browser.emit("popstate");
      nav.flushSearch();
      expect(reload.store).toMatchObject({ screen: "tasks", selectedEpicId: "epic-2", pane, view, search: "task",
        selectedTaskId: null, activitySearch: pane === "conversation" ? "comment" : "" });
      stop();
    }
  });

  test("flushing search before navigation persists and renders only the destination", () => {
    const model = createStore(createSnapshot());
    let renders = 0;
    let writes = 0;
    const actions = createBoardActions({
      model: { ...model, persist() { writes++; } },
      rerender() { renders++; },
    });
    const navigate = [
      () => actions.openEpic("epic-1"),
      () => actions.setPane("conversation"),
      () => actions.setView("list"),
      () => actions.selectTask("task-1"),
      () => actions.showEpics(),
    ];
    for (const [i, go] of navigate.entries()) {
      actions.updateSearch("draft " + i);
      go();
      expect(renders).toBe(i + 1);
      expect(writes).toBe(i + 1);
    }
    actions.openEpic("epic-1");
    expect(model.store).toMatchObject({ search: "draft 4", activitySearch: "draft 2" });
  });

  test("All epics and archive share pending search while each epic keeps its own task query", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    globalThis.window = createMockWindow().window as unknown as Window & typeof globalThis;
    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);
    actions.openEpic("epic-1");
    actions.updateSearch("Luna");
    actions.showEpics();
    expect(model.store.search).toBe("");
    actions.updateSearch("handbook");
    actions.setPane("archive");
    expect(model.store.search).toBe("handbook");
    expect(window.location.hash).toContain("search=handbook");
    actions.updateSearch("autumn");
    actions.showEpics();
    expect(model.store.search).toBe("autumn");
    actions.openEpic("epic-2");
    expect(model.store.search).toBe("");
    actions.openEpic("epic-1");
    expect(model.store.search).toBe("Luna");
    cleanup();
  });

  test("Back restores Activity and Board queries separately and cancels input for a different epic", async () => {
    const browser = createMockWindow();
    globalThis.window = browser.window as unknown as Window & typeof globalThis;
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model, { beforeRestore: actions.cancelPendingSearch });
    actions.openEpic("epic-1");
    actions.updateSearch("Task 1");
    actions.setPane("conversation");
    actions.updateSearch("stale");
    actions.updateSearch("Reopened & paused?");
    actions.selectTask("task-1");
    const results = browser.calls.at(-2)!;
    expect(results.mode).toBe("replace");
    expect(results.url).toContain("pane=activity&search=Task+1&activitySearch=Reopened+%26+paused%3F");
    actions.openEpic("epic-2");
    actions.setPane("conversation");
    expect(model.store.activitySearch).toBe("");
    actions.updateSearch("other");
    window.location.hash = results.url.slice(results.url.indexOf("#"));
    browser.emit("popstate");
    await new Promise(resolve => setTimeout(resolve, 220));
    expect(model.store).toMatchObject({ pane: "conversation", selectedTaskId: null, selectedEpicId: "epic-1",
      search: "Task 1", activitySearch: "Reopened & paused?" });
    actions.updateSearch("another");
    actions.clearSearch();
    expect(window.location.hash).toBe("#epic=epic-1&pane=activity&search=Task+1");
    actions.setView("list");
    expect(model.store.search).toBe("Task 1");
    cleanup();
  });

  test("Changed survives filters, windows, views and a deep-link reload until navigation out of the epic", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const browser = createMockWindow();
    globalThis.window = browser.window as unknown as Window & typeof globalThis;
    window.location.hash = "#epic=epic-2";
    const base = createSnapshot();
    const data = {
      ...base, repositoryId: "test",
      epics: base.epics.map(epic => ({ ...epic, progress: { phase: "current" } })),
      tasks: [...base.tasks, { ...base.tasks[1]!, id: "another" }].map(task => ({ ...task, version: 1, updatedAt: 200 })),
    };
    const model = createStore(data);
    const cleanup = syncUrlHash(model);
    const actions = createActions(model);
    expect(model.store.firstVisit).toBe(true);
    expect(model.store.changedTaskIds.size).toBe(0);
    const since = model.store.visitSince;
    model.applySnapshotDelta({ tasks: [{ ...data.tasks[1], version: 2 }] });
    expect(model.getBoardState().changedTaskIds).toEqual(new Set(["task-2"]));
    actions.setBoardOption("filter", "changed");
    actions.updateSearch("another");
    actions.setView("list");
    actions.selectTask("task-2");
    model.applySnapshotDelta({ tasks: [{ ...data.tasks[2], version: 2 }] });
    const expected = new Set(["task-2", "another"]);
    expect(model.store.changedTaskIds).toEqual(expected);
    actions.closeTask();
    for (const pane of ["conversation", "plan", "tools"]) {
      actions.setPane(pane);
      expect(model.getBoardState()).toMatchObject({ visitSince: since, changedTaskIds: expected });
    }
    actions.setView("kanban");
    cleanup();
    const reload = createStore(model.store.snapshot);
    const stop = syncUrlHash(reload);
    const nav = createActions(reload);
    expect(reload.store.changedTaskIds).toEqual(expected);
    nav.showEpics();
    expect(reload.store.changedTaskIds.size).toBe(0);
    nav.openEpic("epic-2");
    expect(reload.store.firstVisit).toBe(false);
    expect(reload.store.changedTaskIds.size).toBe(0);
    reload.applySnapshotDelta({ tasks: [{ ...data.tasks[0], version: 2 }, { ...data.tasks[1], version: 3 }] });
    expect(reload.store.changedTaskIds).toEqual(new Set(["task-2"]));
    nav.openEpic("epic-1");
    expect(reload.store.firstVisit).toBe(true);
    expect(reload.store.changedTaskIds.size).toBe(0);
    window.location.hash = "#epic=epic-2";
    browser.emit("popstate");
    expect(reload.store.changedTaskIds.size).toBe(0);
    stop();
  });

  test("round-trips selected epic overview separately from board view", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);

    expect(mockWindow.calls).toEqual([{ mode: "replace", url: "/board#screen=epics" }]);

    actions.openEpic("epic-1");
    expect(mockWindow.calls.at(-1)).toEqual({ mode: "push", url: "/board#epic=epic-1" });
    expect(model.getBoardState().screen).toBe("tasks");

    actions.showEpics();
    expect(mockWindow.calls.at(-1)).toEqual({ mode: "push", url: "/board#epic=epic-1&screen=epics" });
    expect(model.getBoardState().screen).toBe("epics");

    mockWindow.window.location.hash = "#epic=epic-1";
    mockWindow.emit("popstate");
    expect(model.getBoardState()).toMatchObject({
      screen: "tasks",
      selectedEpicId: "epic-1",
    });

    mockWindow.window.location.hash = "#epic=epic-1&screen=epics";
    mockWindow.emit("popstate");
    expect(model.getBoardState()).toMatchObject({
      screen: "epics",
      selectedEpicId: "epic-1",
    });

    cleanup();
  });

  test("debounced search updates sync into the URL", async () => {
    const searchInput = createMockSearchInput();
    const mockDocument = createMockDocument(searchInput);
    globalThis.document = mockDocument;
    globalThis.HTMLInputElement = searchInput.constructor as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);

    actions.openEpic("epic-1");
    setActiveElement(mockDocument, searchInput);
    actions.updateSearch("ship");
    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(model.getBoardState().search).toBe("ship");
    expect(mockWindow.calls.at(-1)).toEqual({
      mode: "replace",
      url: "/board#epic=epic-1&search=ship",
    });

    cleanup();
  });

  test("restored epic search can surface completed task matches", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    mockWindow.window.location.hash = "#epic=epic-1&search=archived";
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore({
      epics: [
        { id: "epic-1", title: "Epic 1", status: "todo", createdAt: 200 },
      ],
      tasks: [
        { id: "task-done", epicId: "epic-1", title: "Archived cleanup", status: "done", createdAt: 100, updatedAt: 100 },
      ],
      subtasks: [],
      dependencies: [],
    });
    const cleanup = syncUrlHash(model);

    expect(model.getBoardState()).toMatchObject({
      screen: "tasks",
      selectedEpicId: "epic-1",
      search: "archived",
    });
    expect(model.getBoardState().visibleTasks.map((task: { id: string }) => task.id)).toEqual(["task-done"]);

    cleanup();
  });

  test("keyboard navigation uses the pending results, including transitions to and from no matches", () => {
    globalThis.document = createMockDocument();
    globalThis.localStorage = createMockStorage() as Storage;
    const snapshot = createSnapshot();
    snapshot.tasks[1]!.epicId = "epic-1";
    const model = createStore(snapshot);
    let renders = 0;
    const actions = createActions(model, { rerender() { renders++; } });
    actions.openEpic("epic-1");
    const press = (key: string) => {
      renders = 0;
      actions.handleKeydown({ key, preventDefault() {} });
      expect(renders).toBe(1);
    };
    for (const key of ["ArrowDown", "ArrowUp", "j", "k", "Enter"]) {
      actions.updateSearch("Task 2");
      press(key);
      expect(model.store.selectedTaskId).toBe("task-2");
      actions.closeTask();
      actions.updateSearch("missing");
      press(key);
      expect(model.store.taskModalOpen).toBe(false);
      expect(model.getBoardState().visibleTasks).toEqual([]);
    }
  });

  test("debounced search does not steal focus back after blur", async () => {
    const searchInput = createMockSearchInput();
    let focusCalls = 0;
    searchInput.focus = () => {
      focusCalls += 1;
    };
    const otherButton = { id: "other-button" } as Element;
    const mockDocument = createMockDocument(searchInput);
    globalThis.document = mockDocument;
    globalThis.HTMLInputElement = searchInput.constructor as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);

    actions.openEpic("epic-1");
    setActiveElement(mockDocument, searchInput);
    actions.updateSearch("ship");
    setActiveElement(mockDocument, otherButton);

    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(model.getBoardState().search).toBe("ship");
    expect(focusCalls).toBe(0);

    cleanup();
  });

  test("movement actions and Show all tasks reconcile pending input with the URL", async () => {
    const input = createMockSearchInput();
    globalThis.document = createMockDocument(input);
    globalThis.window = createMockWindow().window as unknown as Window & typeof globalThis;
    globalThis.localStorage = createMockStorage() as Storage;
    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);
    const type = (value: string) => {
      input.value = value;
      actions.updateSearch(value);
    };
    actions.openEpic("epic-1");
    actions.setBoardOption("filter", "done");
    type("Fonts");
    actions.resetTaskFilter();
    expect([input.value, model.store.search, window.location.hash]).toEqual(["", "", "#epic=epic-1"]);

    actions.setBoardOption("filter", "done");
    actions.revealTask("task-1");
    type("Fonts");
    actions.finishMove(true);
    expect([input.value, model.store.search, model.store.boardOptions.filter]).toEqual(["", "", "done"]);
    actions.revealTask("task-1");
    actions.setPane("conversation");
    type("reopened");
    actions.finishMove(true);
    expect(model.store).toMatchObject({ search: "", activitySearch: "reopened", boardOptions: { filter: "done" } });
    expect(input.value).toBe("reopened");

    actions.revealTask("task-1", { locate: false });
    type("paused");
    actions.finishMove(false);
    await new Promise(resolve => setTimeout(resolve, 220));
    expect([input.value, model.store.activitySearch]).toEqual(["paused", "paused"]);
    expect(window.location.hash).toBe("#epic=epic-1&pane=activity&activitySearch=paused");
    cleanup();
  });

  test("escape cancels a pending debounced search before it reaches state or URL", async () => {
    const searchInput = createMockSearchInput();
    const mockDocument = createMockDocument(searchInput);
    globalThis.document = mockDocument;
    globalThis.HTMLInputElement = searchInput.constructor as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);

    actions.openEpic("epic-1");
    searchInput.value = "ship";
    setActiveElement(mockDocument, searchInput);
    actions.updateSearch("ship");

    let prevented = false;
    actions.handleKeydown({
      key: "Escape",
      preventDefault() {
        prevented = true;
      },
    } as KeyboardEvent);

    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(prevented).toBe(true);
    expect(searchInput.value).toBe("");
    expect(searchInput.blurred).toBe(true);
    expect(model.getBoardState().search).toBe("");
    expect(mockWindow.calls).toEqual([
      { mode: "replace", url: "/board#screen=epics" },
      { mode: "push", url: "/board#epic=epic-1" },
    ]);

    cleanup();
  });

  test("popstate restore cancels a stale pending debounced search", async () => {
    const searchInput = createMockSearchInput();
    const mockDocument = createMockDocument(searchInput);
    globalThis.document = mockDocument;
    globalThis.HTMLInputElement = searchInput.constructor as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    const actions = createActions(model);
    const cleanup = syncUrlHash(model, { beforeRestore: actions.cancelPendingSearch });

    actions.openEpic("epic-1");
    setActiveElement(mockDocument, searchInput);
    searchInput.value = "ship";
    actions.updateSearch("ship");

    mockWindow.window.location.hash = "#epic=epic-2";
    mockWindow.emit("popstate");

    await new Promise((resolve) => setTimeout(resolve, 220));

    expect(searchInput.value).toBe("");
    expect(model.getBoardState()).toMatchObject({
      screen: "tasks",
      selectedEpicId: "epic-2",
      search: "",
    });
    expect(mockWindow.calls).toEqual([
      { mode: "replace", url: "/board#screen=epics" },
      { mode: "push", url: "/board#epic=epic-1" },
    ]);

    cleanup();
  });

  test("escape closes nested disclosures before the active overlay", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;

    const model = createStore(createSnapshot());
    model.syncState({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
      selectedSubtaskId: null,
    });

    let prevented = false;
    let overlayClosed = false;
    let disclosuresClosed = 0;
    const actions = createActions(model, {
      closeActiveOverlay() {
        overlayClosed = true;
      },
      closeTopmostDisclosure() {
        disclosuresClosed += 1;
        return true;
      },
      hasOpenOverlay() {
        return true;
      },
    });

    actions.handleKeydown({
      key: "Escape",
      preventDefault() {
        prevented = true;
      },
    } as KeyboardEvent);

    expect(prevented).toBe(true);
    expect(disclosuresClosed).toBe(1);
    expect(overlayClosed).toBe(false);
    expect(model.getBoardState()).toMatchObject({
      selectedTaskId: "task-1",
      selectedSubtaskId: null,
    });
  });

  test("task-only deep links canonicalize to the owning epic board state", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    mockWindow.window.location.hash = "#task=task-1";
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    syncUrlHash(model);

    expect(model.getBoardState()).toMatchObject({
      screen: "tasks",
      selectedEpicId: "epic-1",
      selectedTaskId: "task-1",
      taskModalOpen: true,
    });
    expect(mockWindow.calls).toEqual([
      { mode: "replace", url: "/board#epic=epic-1&task=task-1" },
    ]);
  });

  test("deep-linking with #task= opens the task modal on boot", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    mockWindow.window.location.hash = "#task=task-1";
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const model = createStore(createSnapshot());
    syncUrlHash(model);

    // Acceptance: booting with #task=task-1 must render the TaskModal,
    // i.e. boardState.taskModalOpen MUST be true.
    expect(model.getBoardState().taskModalOpen).toBe(true);
    expect(model.store.taskModalOpen).toBe(true);
  });

  test("deep-linking with #subtask= opens the subtask modal on boot", () => {
    globalThis.document = createMockDocument();
    globalThis.HTMLInputElement = class {} as typeof HTMLInputElement;
    globalThis.localStorage = createMockStorage() as Storage;
    const mockWindow = createMockWindow();
    mockWindow.window.location.hash = "#task=task-1&subtask=subtask-1";
    globalThis.window = mockWindow.window as unknown as Window & typeof globalThis;

    const snapshot = {
      ...createSnapshot(),
      subtasks: [
        { id: "subtask-1", taskId: "task-1", title: "Subtask 1", status: "todo" },
      ],
    };
    const model = createStore(snapshot);
    syncUrlHash(model);

    expect(model.getBoardState().selectedTaskId).toBe("task-1");
    expect(model.getBoardState().selectedSubtaskId).toBe("subtask-1");
    expect(model.getBoardState().taskModalOpen).toBe(true);
    expect(model.getBoardState().subtaskModalOpen).toBe(true);
  });

  test("a fresh root ignores remembered selection while explicit links and history restore their own context", () => {
    globalThis.localStorage = createMockStorage({
      "trekoon-board-state": JSON.stringify({ lastCurrentEpicId: "epic-2", view: "list" }),
    }) as Storage;
    const browser = createMockWindow();
    let top = 0;
    globalThis.window = {
      ...browser.window,
      get scrollY() { return top; },
      scrollTo(options: ScrollToOptions) { top = options.top ?? 0; },
    } as unknown as Window & typeof globalThis;
    const snapshot = createSnapshot();
    snapshot.epics.push({ id: "older", title: "Older", status: "in_progress", createdAt: 80 });
    const data = {
      ...snapshot,
      epics: snapshot.epics.map(epic => ({
        ...epic, updatedAt: epic.id === "older" ? 999 : epic.createdAt,
        progress: { phase: "current" }, pilot: { tasks: [{ id: "task-1", submissionNumber: 3 }] },
      })),
      subtasks: [{ id: "child", taskId: "task-2", title: "Child", status: "todo" }],
    };
    const model = createStore(data);
    const actions = createActions(model);
    const cleanup = syncUrlHash(model);
    const lane = { dataset: { boardScroll: "accepted" }, scrollLeft: 0, scrollTop: 0 };
    const preserve = createBoardScroll({ scrollLeft: 0, scrollTop: 0, querySelectorAll: () => [lane] });
    const render = () => preserve(model.store)();
    render();
    model.subscribe(render);
    expect(window.location.hash).toBe("#epic=epic-1");
    actions.setView("list");
    actions.setBoardOption("filter", "changed");
    actions.updateSearch("first");
    top = 180;
    lane.scrollTop = 320;
    actions.selectEpic("epic-2");
    expect(lane.scrollTop).toBe(0);
    expect(model.store).toMatchObject({ view: "kanban", search: "", boardOptions: { filter: "all" } });
    lane.scrollTop = 110;
    actions.updateSearch("second");
    actions.openEpic("epic-1");
    expect(top).toBe(180);
    expect(lane.scrollTop).toBe(320);
    expect(window.location.hash).toBe("#epic=epic-1&search=first&view=list");
    expect(model.store.boardOptions.filter).toBe("changed");

    actions.selectTask("task-1", null, "tools", 2);
    const linked = window.location.hash;
    expect(linked).toContain("task=task-1&revision=2");
    const back = browser.calls.at(-2)!.url.slice("/board".length);
    const restore = (hash: string) => {
      window.location.hash = hash;
      browser.emit("popstate");
    };
    const count = browser.calls.length;
    restore(back);
    expect(model.store).toMatchObject({ selectedTaskId: null, selectedRevision: null, view: "list", search: "first" });
    restore(linked);
    expect(model.store).toMatchObject({ selectedTaskId: "task-1", selectedRevision: 2, taskModalOpen: true });
    expect(browser.calls).toHaveLength(count);
    actions.closeTask();
    actions.openEpic("epic-2");
    expect(lane.scrollTop).toBe(110);
    expect(model.store.search).toBe("second");
    restore("#subtask=child");
    expect(model.store).toMatchObject({ selectedEpicId: "epic-2", selectedTaskId: "task-2", subtaskModalOpen: true });
    restore("#pane=archive");
    expect(model.store).toMatchObject({ screen: "epics", pane: "archive", selectedEpicId: null });
    cleanup();

    window.location.hash = linked;
    const reload = createStore(data);
    syncUrlHash(reload);
    expect(reload.store).toMatchObject({
      selectedEpicId: "epic-1", selectedTaskId: "task-1", taskModalOpen: true, selectedRevision: 2,
      view: "list", search: "first", boardOptions: { filter: "changed" },
    });
  });

  test("stale or conflicting links never open unrelated work and a valid selection clears the warning", () => {
    globalThis.localStorage = createMockStorage() as Storage;
    const browser = createMockWindow();
    globalThis.window = browser.window as unknown as Window & typeof globalThis;
    window.location.hash = "#epic=gone&search=stale";
    const snapshot = createSnapshot();
    const model = createStore({
      ...snapshot,
      epics: snapshot.epics.map(epic => ({ ...epic, progress: { phase: "current" } })),
      subtasks: [{ id: "child", taskId: "task-2", title: "Child", status: "todo" }],
    });
    syncUrlHash(model);
    expect(model.store).toMatchObject({ screen: "epics", selectedEpicId: null, search: "", notice: { code: "invalid_link" } });
    expect(window.location.hash).toBe("#screen=epics");
    for (const hash of ["#epic=epic-2&task=task-1", "#epic=epic-2&task=missing", "#epic=epic-2&task=task-1&subtask=child"]) {
      window.location.hash = hash;
      browser.emit("popstate");
      expect(model.store).toMatchObject({
        selectedEpicId: "epic-2", selectedTaskId: null, taskModalOpen: false, subtaskModalOpen: false,
        notice: { code: "invalid_link" },
      });
      expect(window.location.hash).toBe("#epic=epic-2");
    }
    createActions(model).openEpic("epic-1");
    expect(model.store.notice).toBeNull();
  });
});
