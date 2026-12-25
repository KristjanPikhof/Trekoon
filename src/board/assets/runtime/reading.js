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
  const hitAt = y => {
    const item = document.elementFromPoint(bounds.left + bounds.width / 2, y)?.closest(CONTEXT);
    return item && view.contains(item) ? item : null;
  };
  let hit = hitAt(line);
  // A date or a gap can cover the midpoint. Probe within the viewport only.
  for (let gap = 16; !hit && gap < bounds.height / 2; gap += 16) {
    hit = hitAt(line - gap) || hitAt(line + gap);
  }
  // Closed history entries have zero rects, breaking the order of paragraph tops.
  const items = view.querySelectorAll(`:is(${CONTEXT}):not(details:not([open]) *)`);
  let center = hit ? Array.prototype.indexOf.call(items, hit) : -1;
  if (center < 0) {
    // An overlay can cover every probe. Find the first item below the midpoint.
    let low = 0, high = items.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (items[mid].getBoundingClientRect().top <= line) low = mid + 1;
      else high = mid;
    }
    center = low;
  }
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
  return ({ restoreSelection = true } = {}) => {
    view.style.paddingBottom = "";
    for (const { find, top } of anchors) {
      const after = find()?.getBoundingClientRect();
      if (!after?.height) continue;
      // The old screen position can be outside the pane after a phone rotates.
      const bounds = view.getBoundingClientRect();
      const visible = top < bounds.bottom && top + after.height > bounds.top;
      const position = visible ? top : bounds.top + Math.max(0, (bounds.height - after.height) / 2);
      const target = view.scrollTop + after.top - position;
      // Acceptance removes the instruction form. Allow just enough room to
      // keep reading even when the new end would clamp the scroll position.
      const missing = Math.round(target) - (view.scrollHeight - view.clientHeight);
      if (missing > 0) view.style.paddingBottom = `${parseFloat(getComputedStyle(view).paddingBottom) + missing}px`;
      view.scrollTop = target;
      break;
    }
    if (restoreSelection) selection?.();
  };
}
