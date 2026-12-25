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
export function createSidebarDrawer({ sidebar, topbar, drawer, rail, divider, shell, content }, model) {
  const narrow = window.matchMedia("(max-width: 1080px)");
  const prefs = model.sidebar;
  const toggleButton = () => topbar.querySelector("[data-toggle-sidebar]");
  const direction = () => prefs.side === "left" ? 1 : -1;
  let gesture;
  let skipClick = false;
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
  function capture(event, handle, move, finish) {
    try {
      handle.setPointerCapture(event.pointerId);
    } catch (error) {
      // The pointer can disappear before the delegated handler runs.
      cancel();
      if (error.name !== "NotFoundError") console.warn("Sidebar pointer capture failed", error.name);
      return null;
    }
    gesture = new AbortController();
    const { signal } = gesture;
    signal.addEventListener("abort", () => {
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", next => {
      if (next.pointerId === event.pointerId) move(next);
    }, { signal });
    handle.addEventListener("pointerup", up => {
      if (up.pointerId !== event.pointerId) return;
      finish(up);
      cancel();
    }, { signal });
    const abort = next => {
      if (next.pointerId === event.pointerId) cancel();
    };
    handle.addEventListener("pointercancel", abort, { signal });
    handle.addEventListener("lostpointercapture", abort, { signal });
    return signal;
  }
  function movePanel(event) {
    const panel = drawer.open ? drawer : sidebar;
    const origin = panel.getBoundingClientRect().left;
    const travel = content.offsetWidth - (drawer.open ? drawer.offsetWidth : 0);
    const sign = direction();
    let across = false;
    // Capture on the permanent sidebar so live updates can replace its heading.
    const signal = capture(event, sidebar, move => {
      const distance = Math.min(travel, Math.max(0, sign * (move.clientX - event.clientX)));
      if (distance < 5 && !panel.hasAttribute("data-moving")) return;
      across = distance > travel / 2;
      panel.dataset.moving = "";
      panel.style.translate = sign * distance + "px";
      shell.style.setProperty("--drop-x", origin + (across ? sign * travel : 0) + "px");
    }, () => {
      if (across) switchSide();
    });
    signal?.addEventListener("abort", () => {
      delete panel.dataset.moving;
      panel.style.translate = "";
      shell.style.removeProperty("--drop-x");
    });
  }
  function pointerDown(event) {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    skipClick = false;
    const button = event.target.closest("[data-toggle-sidebar]");
    if (!button && event.target.closest("[data-move-sidebar]")) return movePanel(event);
    if (button && topbar.contains(button)) {
      let held = false;
      // A hold or an abandoned press must not also hide the panel on release.
      skipClick = true;
      const signal = capture(event, button, move => {
        if (Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) > 8) cancel();
      }, () => { skipClick = held; });
      if (!signal) return;
      const timer = setTimeout(() => {
        held = true;
        switchSide();
      }, 500);
      signal.addEventListener("abort", () => clearTimeout(timer));
      return;
    }
    if (event.target !== divider || narrow.matches) return;
    const start = sidebar.offsetWidth;
    let width = prefs.width;
    divider.dataset.resizing = "";
    divider.style.setProperty("--grip-y", event.clientY - divider.getBoundingClientRect().top + "px");
    capture(event, divider, move => {
      width = paint(start + direction() * (move.clientX - event.clientX), true);
    }, () => {
      if (width !== prefs.width) setWidth(width);
    });
  }
  function keydown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    if (gesture && event.key === "Escape") cancel();
    else if (event.key === "Enter" && event.shiftKey && event.target === toggleButton()) {
      if (!event.repeat) switchSide();
    } else if (event.target === divider && !gesture) {
      const { width, max } = sidebarSize(window.innerWidth, prefs.width);
      const step = direction() * (event.shiftKey ? 1 : 16);
      const widths = { ArrowLeft: width - step, ArrowRight: width + step, Home: MIN_WIDTH, End: max, Enter: null };
      if (!Object.hasOwn(widths, event.key)) return false;
      setWidth(widths[event.key]);
    } else return false;
    event.preventDefault();
    return true;
  }
  function update() {
    shell.dataset.sidebarSide = prefs.side;
    // Keep Tab order in sync without detaching focused controls on every update.
    if (!drawer.open && sidebar.previousElementSibling !== (prefs.side === "right" ? divider : rail)) {
      if (prefs.side === "right") content.after(divider, sidebar);
      else rail.after(sidebar, divider);
    }
    const button = toggleButton();
    if (!button) return;
    button.setAttribute("aria-expanded", String(!sidebar.hidden));
    button.title = "Toggle epic sidebar · Hold to move " + (prefs.side === "left" ? "right" : "left");
  }
  function switchSide() {
    prefs.side = prefs.side === "left" ? "right" : "left";
    model.persist();
    if (sidebar.hidden) toggle();
    else update();
  }
  function toggle(event) {
    if (event?.detail && skipClick) {
      skipClick = false;
      return;
    }
    if (drawer.open) return close();
    if (narrow.matches) {
      sidebar.hidden = false;
      drawer.append(sidebar);
      drawer.showModal();
      sidebar.querySelector('[data-open-epic][aria-current="page"]')?.scrollIntoView({ block: "nearest" });
    } else {
      sidebar.hidden = !sidebar.hidden;
      if (sidebar.hidden) toggleButton()?.focus();
    }
    update();
  }
  function close() {
    if (!drawer.open) return;
    drawer.close();
    sidebar.hidden = narrow.matches;
    update();
  }
  function reset() {
    cancel();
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
  reset();
  return {
    close, update, toggle, pointerDown, keydown,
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
  };
}
