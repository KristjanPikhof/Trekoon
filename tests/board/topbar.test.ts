import { afterEach, describe, expect, test } from "bun:test";

// @ts-expect-error Browser assets are plain JavaScript.
import { createBoardSearch, createEpicHeader, createRail, createTopBar } from "../../src/board/assets/components/TopBar.js";

const originalDocument = globalThis.document;

afterEach(() => {
  if (originalDocument) globalThis.document = originalDocument;
  else Reflect.deleteProperty(globalThis, "document");
});

describe("board navigation and scoped search", () => {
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
    const state = { screen: "tasks", selectedEpic: { title, progress }, pane, view };
    heading.update({ state, workspaceName: "Paper Studio" });
    const markup = target.innerHTML;
    expect(markup).toContain("Paper Studio");
    expect(markup).toContain("&lt;shared&gt; changes &amp; details");
    expect(markup.match(/<h1 /g)).toHaveLength(1);
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(phase.textContent).toBe(status);
    expect(count.textContent).toBe(`${completed}/${total} accepted`);
    expect(markup).not.toContain("frame-meter");
    expect(markup).toMatch(new RegExp(`aria-current="page"[^]*?</svg></span>${tab}</button>`));
    const rail = { innerHTML: "" };
    createRail().mount(rail).update(state);
    expect(rail.innerHTML).toMatch(new RegExp(`aria-current="page"[^>]+aria-label="Open ${tab}"`));
  }
});
