// Identify a paragraph by its submission, requirement, message or event, even
// when a newer revision quotes the exact same text.
const KEYS = ["data-reading-key", "data-message-id", "data-event-id", "data-pilot-section"];
const BLOCKS = KEYS.map(key => `[${key}]`).join(", ");
const PARAGRAPHS = "p, dd";
const CONTEXT = PARAGRAPHS + ", " + BLOCKS;

function locate(view, item) {
  const block = item.closest(BLOCKS);
  if (!block) return;
  const key = KEYS.find(name => block.hasAttribute(name));
  const selector = `[${key}="${CSS.escape(block.getAttribute(key))}"]`;
  const paragraph = item.closest(PARAGRAPHS);
  const text = paragraph?.textContent;
  return () => {
    const next = view.querySelector(selector);
    if (!next || !paragraph || next.matches(PARAGRAPHS)) return next;
    return [...next.querySelectorAll(PARAGRAPHS)].find(el => el.textContent === text);
  };
}

function rememberSelection(view) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  function endpoint(node, offset) {
    if (node?.nodeType !== Node.TEXT_NODE || !view.contains(node)) return;
    const find = locate(view, node.parentElement);
    const value = node.data;
    return () => {
      const block = find?.();
      if (!block) return;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (walker.currentNode.data === value) return [walker.currentNode, offset];
      }
    };
  }
  const anchor = endpoint(selection.anchorNode, selection.anchorOffset);
  const focus = endpoint(selection.focusNode, selection.focusOffset);
  if (!anchor || !focus) return;
  return () => {
    const start = anchor();
    const end = focus();
    if (start && end) selection.setBaseAndExtent(...start, ...end);
  };
}

function visibleAnchors(view) {
  const bounds = view.getBoundingClientRect();
  const line = bounds.top + bounds.height / 2;
  const hitAt = y => document.elementFromPoint(bounds.left + bounds.width / 2, y)?.closest(CONTEXT);
  let hit = hitAt(line);
  // A date or a gap can cover the midpoint. Probe within the viewport only.
  for (let gap = 16; !hit && gap < bounds.height / 2; gap += 16) {
    hit = hitAt(line - gap) || hitAt(line + gap);
  }
  if (!hit) return [];
  const items = [...view.querySelectorAll(CONTEXT)];
  const center = items.indexOf(hit);
  if (center < 0) return [];
  // Measure outward from the center, stopping at the edges of a long history.
  const anchors = [];
  for (const step of [1, -1]) {
    for (let i = step > 0 ? center : center - 1; items[i]; i += step) {
      const item = items[i];
      const rect = item.getBoundingClientRect();
      if (!rect.height) continue;
      if (step > 0 ? rect.top >= bounds.bottom : rect.bottom <= bounds.top) break;
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
      const find = locate(view, item);
      if (!find) continue;
      const distance = item.matches(PARAGRAPHS)
        ? Math.max(0, rect.top - line, line - rect.bottom) : Math.abs(rect.top - line);
      anchors.push({ find, top: rect.top, distance });
    }
  }
  return anchors.sort((a, b) => a.distance - b.distance);
}

export function rememberParagraph(view) {
  if (!view.clientHeight) return;
  const selection = rememberSelection(view);
  const anchors = view.scrollTop ? visibleAnchors(view) : [];
  return () => {
    view.style.paddingBottom = "";
    for (const { find, top } of anchors) {
      const after = find()?.getBoundingClientRect();
      if (!after?.height) continue;
      const target = view.scrollTop + after.top - top;
      // Acceptance removes the instruction form. Allow just enough room to
      // keep reading even when the new end would clamp the scroll position.
      const missing = Math.round(target) - (view.scrollHeight - view.clientHeight);
      if (missing > 0) view.style.paddingBottom = `${parseFloat(getComputedStyle(view).paddingBottom) + missing}px`;
      view.scrollTop = target;
      break;
    }
    selection?.();
  };
}
