import { getEventListeners } from "node:events";

import { afterEach, expect, jest, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createSidebarDrawer } from "../../src/board/assets/runtime/sidebar.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";

const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;

afterEach(() => {
  jest.useRealTimers();
  if (originalWindow) globalThis.window = originalWindow;
  else Reflect.deleteProperty(globalThis, "window");
  if (originalStorage) globalThis.localStorage = originalStorage;
  else Reflect.deleteProperty(globalThis, "localStorage");
});

class Handle extends EventTarget {
  constructor(readonly name: string, public offsetWidth = 0) { super(); }
  hidden = false;
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  style = {
    translate: "",
    props: new Map<string, string>(),
    setProperty(key: string, value: string) { this.props.set(key, value); },
    removeProperty(key: string) { this.props.delete(key); },
  };
  setAttribute(key: string, value: string) { this.attrs[key] = String(value); }
  hasAttribute(key: string) { return key === "data-moving" && "moving" in this.dataset; }
  getBoundingClientRect() { return { left: 5, top: 44 }; }
  closest(selector: string) { return selector === this.name ? this : null; }
  captured: number | null = null;
  setPointerCapture(id: number) { this.captured = id; }
  hasPointerCapture(id: number) { return this.captured === id; }
  releasePointerCapture(id: number) { if (id === this.captured) this.captured = null; }
  pointer(type: string, clientX = 0, pointerId = 1) {
    this.dispatchEvent(Object.assign(new Event(type), { clientX, clientY: 72, pointerId }));
  }
}

function store(repositoryId: string) {
  return createStore({ repositoryId, epics: [], tasks: [], subtasks: [] });
}

function setup(narrow = false) {
  const values = new Map<string, string>();
  const media = Object.assign(new EventTarget(), { matches: narrow });
  const browser = Object.assign(new EventTarget(), { innerWidth: narrow ? 810 : 1280, matchMedia: () => media });
  Object.assign(globalThis, { window: browser, localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  const model = store("paper");
  const shell = new Handle("shell");
  const button = Object.assign(new Handle("[data-toggle-sidebar]"), { focused: false, focus() { this.focused = true; } });
  const topbar = { querySelector: (): Handle | null => button, contains: (node: Handle) => node === button };
  const heading = new Handle("[data-move-sidebar]");
  const divider = new Handle("divider");
  let body: Handle[];
  class Section extends Handle {
    after(...moved: Handle[]) {
      body = body.filter(node => !moved.includes(node));
      body.splice(body.indexOf(this) + 1, 0, ...moved);
    }
    get previousElementSibling() { return body[body.indexOf(this) - 1] ?? null; }
    querySelector() { return null; }
  }
  const rail = new Section("rail");
  const content = new Section("main", 800);
  const sidebar = new Section("sidebar", 222);
  body = [rail, sidebar, divider, content];
  const drawer = Object.assign(new Handle("drawer", 295), {
    open: false,
    append(node: Handle) { body = body.filter(child => child !== node); },
    showModal() { this.open = true; },
    close() { this.open = false; },
  });
  const api = createSidebarDrawer({ sidebar, topbar, drawer, rail, divider, shell, content }, model);
  const down = (target: Handle) => api.pointerDown({ target, pointerId: 1, button: 0, isPrimary: true, clientX: 0, clientY: 72 });
  const key = (target: Handle, key: string, modifiers: Partial<KeyboardEvent> = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ...modifiers });
    Object.defineProperty(event, "target", { value: target });
    expect(api.keydown(event)).toBe(event.defaultPrevented);
    return event.defaultPrevented;
  };
  return { api, browser, media, shell, sidebar, divider, button, topbar, heading, drawer, model, down, key,
    order: () => body.map(node => node.name), width: () => shell.style.props.get("--sidebar-width") };
}

const left = ["rail", "sidebar", "divider", "main"];
const right = ["rail", "main", "divider", "sidebar"];

test("drag previews width, persists on release and snaps to the responsive default", () => {
  const { divider, down, model, width, sidebar } = setup();
  down(divider);
  divider.pointer("pointermove", 120, 2);
  expect(width()).toBe("222px");
  divider.pointer("pointermove", 120);
  expect(width()).toBe("342px");
  expect(divider.attrs["aria-valuenow"]).toBe("342");
  expect(model.sidebar.width).toBeNull();
  divider.pointer("pointerup");
  expect(store("paper").sidebar.width).toBe(342);
  expect(divider.captured).toBeNull();
  sidebar.offsetWidth = 342;
  down(divider);
  divider.pointer("pointermove", -112);
  divider.pointer("pointerup");
  expect(width()).toBe("222px");
  expect(divider.attrs["aria-valuetext"]).toBe("Default · 222 px");
  expect(store("paper").sidebar.width).toBeNull();
});

test("capture failure leaves no resize, hold timer or stuck gesture", () => {
  jest.useFakeTimers();
  const { divider, sidebar, button, heading, down, order } = setup();
  for (const handle of [divider, sidebar, button]) {
    const capture = handle.setPointerCapture;
    handle.setPointerCapture = () => { throw new DOMException("Pointer ended", "NotFoundError"); };
    down(handle === sidebar ? heading : handle);
    handle.setPointerCapture = capture;
  }
  jest.advanceTimersByTime(500);
  expect(order()).toEqual(left);
  expect(divider.dataset.resizing).toBeUndefined();
  expect(divider.style.props.has("--grip-y")).toBeFalse();
  down(divider);
  expect(divider.captured).toBe(1);
  divider.pointer("pointerup");
});

test("Escape, blur, pointer cancellation and lost capture discard unfinished resizes", () => {
  const { browser, divider, down, key, width } = setup();
  for (const abort of [() => key(divider, "Escape"), () => browser.dispatchEvent(new Event("blur")),
    () => divider.pointer("pointercancel"), () => divider.pointer("lostpointercapture")]) {
    down(divider);
    divider.pointer("pointermove", 90);
    expect(width()).toBe("312px");
    abort();
    expect(divider.captured).toBeNull();
    expect(divider.dataset.resizing).toBeUndefined();
    expect(width()).toBe("222px");
    divider.pointer("pointerup");
    expect(store("paper").sidebar.width).toBeNull();
  }
});

test("holding for 500 ms switches sides and consumes only the release click", () => {
  jest.useFakeTimers();
  const { api, button, down, order, sidebar } = setup();
  down(button);
  jest.advanceTimersByTime(499);
  expect(order()).toEqual(left);
  jest.advanceTimersByTime(1);
  expect(order()).toEqual(right);
  button.pointer("pointerup");
  api.toggle({ detail: 1 });
  expect(sidebar.hidden).toBeFalse();
  api.toggle({ detail: 1 });
  expect(sidebar.hidden).toBeTrue();
  expect(button.focused).toBeTrue();
  down(button);
  button.pointer("pointerup");
  api.toggle({ detail: 1 });
  expect(sidebar.hidden).toBeFalse();
});

test("moving more than 8px aborts the hold and releases capture", () => {
  jest.useFakeTimers();
  const { api, button, down, order, sidebar } = setup();
  down(button);
  button.pointer("pointermove", 8);
  expect(button.captured).toBe(1);
  button.pointer("pointermove", 9);
  expect(button.captured).toBeNull();
  jest.advanceTimersByTime(500);
  api.toggle({ detail: 1 });
  expect(order()).toEqual(left);
  expect(sidebar.hidden).toBeFalse();
});

test("heading drags cross the midpoint in either direction and restore visual and Tab order", () => {
  const { down, heading, sidebar, order, shell } = setup();
  for (const [distance, expected] of [[400, left], [401, right], [-500, left]] as const) {
    down(heading);
    sidebar.pointer("pointermove", distance);
    expect(sidebar.style.translate).toBe(distance + "px");
    sidebar.pointer("pointerup");
    expect(order()).toEqual(expected);
    expect(sidebar.style.translate).toBe("");
    expect(shell.style.props.has("--drop-x")).toBeFalse();
  }
});

test("dragging an open drawer keeps it modal and closing restores the chosen order", () => {
  const { api, button, drawer, sidebar, down, heading, order } = setup(true);
  for (const [distance, expected] of [[260, right], [-260, left]] as const) {
    api.toggle();
    down(heading);
    sidebar.pointer("pointermove", distance);
    expect(drawer.style.translate).toBe(distance + "px");
    sidebar.pointer("pointerup");
    expect(drawer.open).toBeTrue();
    expect(order()).not.toContain("sidebar");
    expect(button.attrs["aria-expanded"]).toBe("true");
    drawer.dispatchEvent(new Event("cancel"));
    expect(drawer.open).toBeFalse();
    expect(sidebar.hidden).toBeTrue();
    expect(order()).toEqual(expected);
  }
});

test("leaving narrow mode paints the width and ARIA range without another resize", () => {
  const { api, browser, media, drawer, sidebar, divider, width } = setup(true);
  api.toggle();
  browser.innerWidth = 1400;
  media.matches = false;
  media.dispatchEvent(new Event("change"));
  expect(drawer.open).toBeFalse();
  expect(sidebar.hidden).toBeFalse();
  expect(width()).toBe("238px");
  expect(divider.attrs).toMatchObject({
    "aria-valuemin": "200", "aria-valuemax": "616", "aria-valuenow": "238", "aria-valuetext": "Default · 238 px",
  });
});

test("keyboard resize follows the side, ignores browser shortcuts and persists only in this repository", () => {
  const { api, button, divider, key, order, width, topbar } = setup();
  for (const modifier of ["altKey", "ctrlKey", "metaKey"]) {
    expect(key(divider, "ArrowLeft", { [modifier]: true })).toBeFalse();
  }
  expect(width()).toBe("222px");
  key(divider, "ArrowRight");
  expect(width()).toBe("238px");
  key(button, "Enter", { shiftKey: true });
  key(button, "Enter", { shiftKey: true, repeat: true });
  expect(order()).toEqual(right);
  key(divider, "ArrowLeft", { shiftKey: true });
  expect(store("paper").sidebar).toEqual({ side: "right", width: 239 });
  expect(store("ink").sidebar).toEqual({ side: "left", width: null });
  key(divider, "Home");
  expect(width()).toBe("200px");
  key(divider, "Enter");
  expect(width()).toBe("222px");
  key(divider, "End");
  expect(width()).toBe("563px");
  api.doubleClick({ target: divider });
  expect(width()).toBe("222px");
  topbar.querySelector = () => null;
  api.toggle();
});

test("unmount cancels the gesture and detaches all permanent and temporary listeners", () => {
  const { api, browser, media, divider, drawer, down } = setup();
  down(divider);
  api.unmount();
  expect(divider.captured).toBeNull();
  for (const [target, names] of [[browser, ["resize", "blur"]], [media, ["change"]], [drawer, ["cancel"]],
    [divider, ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]]] as const) {
    for (const name of names) expect(getEventListeners(target, name)).toHaveLength(0);
  }
});
