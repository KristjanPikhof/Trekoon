// Record the old DOM before a render replaces its scroll containers.
export function createBoardScroll(root) {
  const positions = new Map();
  let current;

  function containers() {
    const elements = new Map([["root", root]]);
    for (const el of root.querySelectorAll("[data-board-scroll]")) {
      elements.set(el.dataset.boardScroll, el);
    }
    return elements;
  }

  return function preserveScroll(state) {
    if (current) {
      const offsets = new Map();
      for (const [key, el] of containers()) offsets.set(key, [el.scrollLeft, el.scrollTop]);
      positions.set(current, { top: window.scrollY, offsets });
    }
    const next = state.screen === "tasks"
      ? JSON.stringify([state.selectedEpicId, state.pane, state.view, Boolean(state.move?.prior)]) : null;
    const switching = current !== next;
    current = next;
    return () => {
      if (!next) return;
      const saved = positions.get(next);
      for (const [key, el] of containers()) {
        [el.scrollLeft, el.scrollTop] = saved?.offsets.get(key) ?? [0, 0];
      }
      if (switching) window.scrollTo({ top: saved?.top ?? 0, behavior: "instant" });
    };
  };
}
