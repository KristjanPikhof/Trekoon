import { afterEach, describe, expect, test } from "bun:test";

// @ts-expect-error Browser assets are plain JavaScript.
import { createBoardSearch, createTopBar } from "../../src/board/assets/components/TopBar.js";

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
    search.update(first, "index", "Search epics", "ship", false);
    const [caption, input] = first.children[0]?.children ?? [];
    if (!caption || !input) throw new Error("Search did not mount its label and input");
    input.value = "ship draft";
    search.update(next, "index", "Search epics", "ship", true);
    expect(doc.activeElement).toBe(input);
    expect(input.value).toBe("ship draft");
    expect(first.children).toHaveLength(0);
    search.update(next, "archive", "Search completed epics", "", false);
    expect(input.value).toBe("");
    expect(caption.textContent).toBe("Search completed epics");
  });
});
