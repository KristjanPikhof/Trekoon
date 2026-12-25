const MIN_WIDTH = 200;

export function sidebarSize(viewport, preferred, snap = false) {
  const normal = viewport <= 1190 ? 213 : Math.round(Math.max(222, Math.min(256, viewport * .17)));
  const max = Math.min(640, Math.floor(viewport * .44));
  const width = preferred == null || (snap && Math.abs(preferred - normal) <= 8)
    ? normal : Math.max(MIN_WIDTH, Math.min(max, Math.round(preferred)));
  return { width, normal, max };
}

// A narrow screen uses the same sidebar in a native modal drawer. The browser
// handles background inertness, focus containment and return on dismissal.
export function createSidebarDrawer({ sidebar, topbar, drawer, rail, divider, shell }, model) {
  const narrow = window.matchMedia("(max-width: 1080px)");
  const prefs = model.sidebar;
  const toggleButton = () => topbar.querySelector("[data-toggle-sidebar]");
  let gesture;
  function paint(preferred = prefs.width, snap = false) {
    if (narrow.matches) return preferred;
    const { width, normal, max } = sidebarSize(window.innerWidth, preferred, snap);
    const label = width === normal ? "Default" : width === MIN_WIDTH ? "Minimum" : width === max ? "Maximum" : "";
    shell.style.setProperty("--sidebar-width", width + "px");
    divider.setAttribute("aria-valuemin", MIN_WIDTH);
    divider.setAttribute("aria-valuemax", max);
    divider.setAttribute("aria-valuenow", width);
    divider.setAttribute("aria-valuetext", (label ? label + " · " : "") + width + " px");
    return width === normal ? null : width;
  }
  function setWidth(width) {
    prefs.width = paint(width);
    model.persist();
  }
  function cancel() {
    gesture?.abort();
    gesture = null;
    delete divider.dataset.resizing;
    divider.style.removeProperty("--grip-y");
    paint();
  }
  function pointerDown(event) {
    if (event.target !== divider || !event.isPrimary || event.button !== 0 || narrow.matches) return;
    const start = sidebar.offsetWidth;
    const top = divider.getBoundingClientRect().top;
    let width = prefs.width;
    gesture = new AbortController();
    const { signal } = gesture;
    divider.setPointerCapture(event.pointerId);
    divider.dataset.resizing = "";
    divider.style.setProperty("--grip-y", event.clientY - top + "px");
    divider.addEventListener("pointermove", move => {
      if (move.pointerId === event.pointerId) width = paint(start + move.clientX - event.clientX, true);
    }, { signal });
    divider.addEventListener("pointerup", up => {
      if (up.pointerId !== event.pointerId) return;
      if (width !== prefs.width) setWidth(width);
      cancel();
    }, { signal });
    divider.addEventListener("lostpointercapture", cancel, { signal });
  }
  function keydown(event) {
    if (gesture && event.key === "Escape") cancel();
    else if (event.target === divider && !gesture) {
      const { width, max } = sidebarSize(window.innerWidth, prefs.width);
      const step = event.shiftKey ? 1 : 16;
      const widths = { ArrowLeft: width - step, ArrowRight: width + step, Home: MIN_WIDTH, End: max, Enter: null };
      if (!Object.hasOwn(widths, event.key)) return false;
      setWidth(widths[event.key]);
    } else return false;
    event.preventDefault();
    return true;
  }
  function update() {
    toggleButton()?.setAttribute("aria-expanded", String(!sidebar.hidden));
  }
  function close() {
    if (!drawer.open) return;
    drawer.close();
    rail.after(sidebar);
    sidebar.hidden = narrow.matches;
    update();
  }
  function reset() {
    close();
    sidebar.hidden = narrow.matches;
    update();
  }
  function dismiss(event) {
    event.preventDefault();
    close();
  }
  narrow.addEventListener("change", reset);
  window.addEventListener("resize", cancel);
  window.addEventListener("blur", cancel);
  drawer.addEventListener("cancel", dismiss);
  paint();
  reset();
  return {
    close, update, pointerDown, keydown,
    doubleClick(event) {
      if (event.target === divider) setWidth(null);
    },
    unmount() {
      cancel();
      close();
      window.removeEventListener("resize", cancel);
      window.removeEventListener("blur", cancel);
      narrow.removeEventListener("change", reset);
      drawer.removeEventListener("cancel", dismiss);
    },
    toggle() {
      if (drawer.open) return close();
      if (narrow.matches) {
        sidebar.hidden = false;
        drawer.append(sidebar);
        drawer.showModal();
        sidebar.querySelector('[data-open-epic][aria-current="page"]')?.scrollIntoView({ block: "nearest" });
      } else {
        sidebar.hidden = !sidebar.hidden;
        if (sidebar.hidden) toggleButton().focus();
      }
      update();
    },
  };
}
