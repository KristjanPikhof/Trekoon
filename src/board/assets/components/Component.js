/**
 * Base component utilities for the board UI.
 *
 * Each component is a factory function returning { mount, update, unmount }.
 * - mount(container) binds the component to a DOM element.
 * - update(props)    renders or patches DOM based on new props.
 * - unmount()        cleans up and removes content.
 */

const FORM_ROOT_SELECTOR = [
  "form",
  "[data-form-id]",
  "[data-task-form]",
  "[data-subtask-form]",
  "[data-create-subtask-form]",
  "[data-dependency-form]",
].join(", ");

// An optimistic render can temporarily make a draft look like the saved value.
const pendingEdits = new WeakSet();

function getFormRoot(el) {
  if (!el) return null;
  return el.matches(FORM_ROOT_SELECTOR) ? el : el.closest(FORM_ROOT_SELECTOR);
}

function getNamespacedFormIdentity(form) {
  if (!form) return "default-form";
  if (form.hasAttribute("data-form-id")) {
    return `form:${form.getAttribute("data-form-id")}`;
  }
  if (form.hasAttribute("data-task-form")) {
    return `task:${form.getAttribute("data-task-form")}`;
  }
  if (form.hasAttribute("data-subtask-form")) {
    return `subtask:${form.getAttribute("data-subtask-form")}`;
  }
  if (form.hasAttribute("data-create-subtask-form")) {
    return `create-subtask:${form.getAttribute("data-create-subtask-form")}`;
  }
  if (form.hasAttribute("data-dependency-form")) {
    return `dependency:${form.getAttribute("data-dependency-form")}`;
  }
  if (form.id) {
    return `id:${form.id}`;
  }
  return "anonymous-form";
}

function getManagedControls(root, cache) {
  if (cache) {
    const cached = cache.get(root);
    if (cached) return cached;
    const controls = Array.from(root.querySelectorAll("input, textarea, select"));
    cache.set(root, controls);
    return controls;
  }
  return Array.from(root.querySelectorAll("input, textarea, select"));
}

function getControlIdentity(el, form, cache) {
  const controlKey = el.getAttribute("data-control-id");
  if (controlKey) {
    return `control:${controlKey}`;
  }

  if (el.id) {
    return `id:${el.id}`;
  }

  const name = el.getAttribute("name");
  if (name) {
    const tagName = el.tagName.toLowerCase();
    const type = tagName === "input" ? (el.getAttribute("type") ?? "text") : tagName;
    const peers = getManagedControls(form, cache).filter((candidate) => candidate.getAttribute("name") === name);
    const index = peers.indexOf(el);
    return `name:${name}:${type}:${index}`;
  }

  const index = getManagedControls(form, cache).indexOf(el);
  return `index:${index}:${el.tagName.toLowerCase()}`;
}

function captureSelection(el) {
  if (typeof el.selectionStart !== "number") {
    return { selectionStart: null, selectionEnd: null };
  }

  return {
    selectionStart: el.selectionStart,
    selectionEnd: el.selectionEnd,
    selectionDirection: el.selectionDirection,
  };
}

function restoreSelection(el, { selectionStart, selectionEnd, selectionDirection }) {
  if (typeof selectionStart !== "number") {
    return;
  }

  try {
    el.setSelectionRange(selectionStart, selectionEnd ?? selectionStart, selectionDirection);
  } catch {
    // setSelectionRange is not supported on all controls
  }
}

/**
 * Capture the full state of every form input inside a container, execute a DOM
 * write, then restore edits and focus. Untouched fields follow live updates.
 *
 * It uses a hierarchical identity (closest [data-form-id] or [data-task-form] etc.
 * plus the input name/id) to ensure correct restoration even when multiple
 * forms with similar field names exist in the same container.
 *
 * @param {HTMLElement} container
 * @param {() => void}  writeFn
 */
export function preserveFormState(container, writeFn, options = {}) {
  const resetFormIds = new Set(options.resetFormIds ?? []);

  // Per-form cache for getManagedControls: avoids the O(n^2) re-query that
  // occurs when many controls share the same form root.
  const controlCache = new Map();
  const inputs = getManagedControls(container, controlCache);

  const activeElement = document.activeElement;
  let focusedIdentity = null;

  const savedStates = inputs.map((el) => {
    const form = getFormRoot(el);
    const formId = getNamespacedFormIdentity(form);
    const controlId = form ? getControlIdentity(el, form, controlCache) : null;
    const identity = controlId ? { formId, controlId } : null;

    if (activeElement === el) {
      focusedIdentity = identity;
    }

    const initialValue = el.options
      ? Array.from(el.options).find(option => option.defaultSelected)?.value ?? el.options[0]?.value
      : el.defaultValue;

    return {
      identity,
      value: el.value,
      edited: pendingEdits.has(el) || el.value !== initialValue,
      ...captureSelection(el),
    };
  }).filter(s => s.identity);

  writeFn();
  controlCache.clear();

  const formsByIdentity = new Map(
    Array.from(container.querySelectorAll(FORM_ROOT_SELECTOR)).map((form) => [
      getNamespacedFormIdentity(form),
      form,
    ]),
  );

  for (const state of savedStates) {
    const { formId, controlId } = state.identity;
    if (resetFormIds.has(formId)) {
      continue;
    }
    const form = formsByIdentity.get(formId) ?? container;
    const restored = getManagedControls(form, controlCache).find((control) => getControlIdentity(control, form, controlCache) === controlId);
    if (restored && state.edited) {
      if (restored.disabled) pendingEdits.add(restored);
      if (restored.value !== state.value) restored.value = state.value;
    }
    // A draft in a hidden pane can have a selection while another control has focus.
    if (restored && (state.edited || activeElement === container.ownerDocument?.body)) restoreSelection(restored, state);
  }

  if (focusedIdentity) {
    const { formId, controlId } = focusedIdentity;
    if (resetFormIds.has(formId)) {
      return;
    }
    const form = formsByIdentity.get(formId) ?? container;
    const restored = getManagedControls(form, controlCache).find((control) => getControlIdentity(control, form, controlCache) === controlId);
    if (restored) {
      restored.focus({ preventScroll: true });
      const focusedState = savedStates.find((state) => state.identity?.formId === formId && state.identity?.controlId === controlId);
      if (focusedState) {
        restoreSelection(restored, focusedState);
      }
    }
  }
}

/**
 * Capture open/closed state of all `<details>` elements and restore after a DOM write.
 *
 * @param {HTMLElement} container
 * @param {() => void}  writeFn
 */
export function preserveDetailsState(container, writeFn) {
  const details = Array.from(container.querySelectorAll("details"));
  const openStates = details.map((el, i) => ({
    index: i,
    key: el.dataset?.pilotSection,
    open: el.open,
  }));

  writeFn();

  const newDetails = Array.from(container.querySelectorAll("details"));
  for (const state of openStates) {
    const target = state.key ? newDetails.find(el => el.dataset?.pilotSection === state.key) : newDetails[state.index];
    if (target && target.open !== state.open) {
      target.open = state.open;
    }
  }
}

/**
 * Create a simple component from a render function.
 * Replaces innerHTML on every update. Suitable for components that don't
 * contain user-editable inputs.
 *
 * @param {(props: object) => string} renderFn
 * @returns {{ mount: (el: HTMLElement) => object, update: (props: object) => void, unmount: () => void }}
 */
export function createSimpleComponent(renderFn) {
  let container = null;
  let lastHtml = null;

  const component = {
    mount(el) {
      container = el;
      lastHtml = null;
      return component;
    },
    update(props) {
      if (!container) return;
      const html = renderFn(props);
      if (html !== lastHtml) {
        container.innerHTML = html;
        lastHtml = html;
      }
    },
    unmount() {
      if (container) container.innerHTML = "";
      container = null;
      lastHtml = null;
    },
  };

  return component;
}
