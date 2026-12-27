import { afterEach, describe, expect, test } from "bun:test";

// @ts-expect-error Browser assets are plain JavaScript.
import { boardViewTitle, createBoardSearch, createEpicHeader, createRail, createTopBar } from "../../src/board/assets/components/TopBar.js";
// @ts-expect-error Browser assets are plain JavaScript.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
// @ts-expect-error Browser assets are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";

const originalDocument = globalThis.document;

afterEach(() => {
  if (originalDocument) globalThis.document = originalDocument;
  else Reflect.deleteProperty(globalThis, "document");
});

describe("board navigation and scoped search", () => {
  test("keeps the same four shortcuts and only offers the last epic while it exists", () => {
    const epics = ["a", "b"].map(id => ({ id, title: id, progress: { phase: "planned" } }));
    const model = createStore({ epics });
    const actions = createBoardActions({ model, rerender() {} });
    const container = { innerHTML: "" };
    const rail = createRail().mount(container);
    function checkRail(active: string, lastEpic: string | null) {
      rail.update(model.getBoardState());
      const buttons = container.innerHTML.match(/<button[^>]*>/g) ?? [];
      const label = (button: string) => button.match(/aria-label="([^"]+)"/)?.[1];
      expect(buttons.map(label)).toEqual(["All epics", "Last opened epic", "Ideas", "Archive"]);
      expect(buttons.filter(button => button.includes('aria-current="page"')).map(label)).toEqual([active]);
      const shortcut = buttons[1] ?? "";
      expect(shortcut.includes("disabled")).toBe(lastEpic === null);
      const target = shortcut.match(/data-open-epic="([^"]+)"/)?.[1] ?? null;
      expect(target).toBe(lastEpic);
      return target;
    }

    checkRail("All epics", null);
    actions.openEpic("a");
    checkRail("Last opened epic", "a");
    // Back restores the directory's original URL, which may have no epic or an older one.
    model.syncState({ screen: "epics", selectedEpicId: null });
    checkRail("All epics", "a");
    actions.openEpic("b");
    for (const change of [() => actions.setPane("plan"), () => actions.setView("list"),
      () => actions.setView("kanban"), () => actions.setPane("conversation")]) {
      change();
      checkRail("Last opened epic", "b");
    }
    model.syncState({ screen: "epics", selectedEpicId: "a" });
    checkRail("All epics", "b");
    actions.showIdeas();
    checkRail("Ideas", "b");
    actions.setPane("archive");
    checkRail("Archive", "b");
    actions.showEpics();
    actions.openEpic(checkRail("All epics", "b"));
    expect(model.getBoardState()).toMatchObject({ screen: "tasks", selectedEpicId: "b" });
    actions.showIdeas();
    model.replaceSnapshot({ epics: epics.slice(0, 1) });
    checkRail("Ideas", null);
    actions.showEpics();
    checkRail("All epics", null);
  });

  test("shares the current heading with the browser tab", () => {
    const selectedEpic = { title: "Ship <paper> & ink" };
    expect(boardViewTitle({ screen: "epics", selectedEpic })).toBe("All epics");
    expect(boardViewTitle({ screen: "epics", pane: "archive" })).toBe("Archived epics");
    expect(boardViewTitle({ screen: "ideas", selectedEpic })).toBe("Ideas");
    expect(boardViewTitle({ screen: "tasks", selectedEpic })).toBe(selectedEpic.title);
  });

  test("uses the README logo for both the All epics button and favicon", async () => {
    const container = { innerHTML: "" };
    createTopBar().mount(container).update({ theme: "light" });
    expect(container.innerHTML).toMatch(/data-nav="epics"[^>]*><img src="\.\/trekoon\.svg"/);
    expect(await Bun.file("src/board/assets/index.html").text()).toContain('rel="icon" type="image/svg+xml" href="./trekoon.svg"');
    expect(await Bun.file("src/board/assets/trekoon.svg").text()).toBe(await Bun.file("docs/images/trekoon.svg").text());
  });

  test("keeps navigation and theme available independently of search", () => {
    const container = { innerHTML: "" };
    createTopBar().mount(container).update({ theme: "light", workspaceName: "Editorial" });
    expect(container.innerHTML).toContain('data-nav="epics"');
    expect(container.innerHTML).toContain('data-nav="ideas"');
    expect(container.innerHTML).toContain('data-action="toggle-theme"');
    expect(container.innerHTML).toContain("data-skip-content");
    expect(container.innerHTML).not.toContain("board-search-input");
  });

  test("keeps pending input on a live update and resets it when the active scope changes", () => {
    class Node {
      children: Node[] = [];
      parentElement: Node | null = null;
      value = "";
      textContent = "";
      append(...children: Node[]) {
        for (const node of children) {
          node.remove();
          node.parentElement = this;
          this.children.push(node);
        }
      }
      remove() {
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(node => node !== this);
        this.parentElement = null;
      }
      focus() { doc.activeElement = this; }
    }
    const doc = { createElement: () => new Node(), activeElement: null as Node | null };
    globalThis.document = doc as unknown as Document;
    const search = createBoardSearch();
    const first = new Node(), next = new Node();
    const state = { screen: "tasks", pane: "tools", selectedEpicId: "e", search: "ship", activitySearch: "reopened" };
    search.update(first, state, false);
    const [caption, input] = first.children[0]?.children ?? [];
    if (!caption || !input) throw new Error("Search did not mount its label and input");
    input.value = "ship draft";
    search.update(next, state, true);
    expect(doc.activeElement).toBe(input);
    expect(input.value).toBe("ship draft");
    expect(first.children).toHaveLength(0);
    search.update(next, { ...state, pane: "conversation" }, false);
    expect(input.value).toBe("reopened");
    expect(caption.textContent).toBe("Search activity");
    search.update(next, { screen: "epics", pane: "archive", search: "" }, false);
    expect(input.value).toBe("");
    expect(caption.textContent).toBe("Search completed epics");
    search.update(next, { screen: "ideas", search: "" }, false);
    expect(caption.textContent).toBe("Search ideas");
    input.value = "pending";
    search.update(next, { screen: "ideas", search: "", ideaStatus: "planned" }, true);
    expect(input.value).toBe("pending");
    expect(doc.activeElement).toBe(input);
  });
});

test("keeps one live count and one selected tab as progress, total and closure change", () => {
  const phase = { dataset: {}, textContent: "" };
  const count = { textContent: "" };
  const target = { innerHTML: "", querySelector: () => ({ children: [phase, count] }) };
  const heading = createEpicHeader().mount(target);
  const title = "A long epic title with <shared> changes & details".repeat(4);
  for (const [pane, view, tab, completed, total, status] of [
    ["tools", "kanban", "Board", 6, 13, "In progress"],
    ["tools", "list", "List", 5, 13, "In progress"],
    ["conversation", "kanban", "Activity", 5, 14, "In progress"],
    ["plan", "kanban", "Overview", 13, 13, "Awaiting lead closure"],
    ["plan", "kanban", "Overview", 13, 13, "Closed"],
  ] as const) {
    const progress = { phase: status === "Closed" ? "completed" : "current", completed, total, unit: "accepted" };
    const id = "9c2621eb-90ad-4b3b-b082-b98869a8b390";
    const state = { screen: "tasks", selectedEpic: { id, title, progress }, pane, view };
    heading.update({ state, workspaceName: "Paper Studio" });
    const markup = target.innerHTML;
    expect(markup).toContain("Paper Studio");
    expect(markup).toContain("&lt;shared&gt; changes &amp; details");
    expect(markup.match(/<h1 /g)).toHaveLength(1);
    expect(markup.match(/data-copy-epic-id=/g)).toHaveLength(1);
    expect(markup).toContain(`data-copy-epic-id="${id}"`);
    expect(markup).toContain('aria-label="Copy epic ID for A long epic title with &lt;shared&gt;');
    expect(markup.indexOf("data-copy-epic-id")).toBeLessThan(markup.indexOf("frame-progress"));
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(phase.textContent).toBe(status);
    expect(count.textContent).toBe(`${completed}/${total} accepted`);
    expect(markup).not.toContain("frame-meter");
    expect(markup).toMatch(new RegExp(`aria-current="page"[^]*?</svg></span>${tab}</button>`));
    expect([...markup.matchAll(/<\/svg><\/span>(\w+)<\/button>/g)].map(match => match[1]))
      .toEqual(["Overview", "List", "Board", "Activity"]);
  }
});
