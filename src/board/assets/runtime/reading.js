// Identify a paragraph by its submission, requirement, message or event, even
// when a newer revision quotes the exact same text.
const KEYS = ["data-reading-key", "data-message-id", "data-event-id", "data-pilot-section"];
const BLOCKS = KEYS.map(key => `[${key}]`).join(", ");

function locate(view, item) {
  const block = item.closest(BLOCKS);
  if (!block) return;
  const key = KEYS.find(name => block.hasAttribute(name));
  const selector = `[${key}="${CSS.escape(block.getAttribute(key))}"]`;
  const paragraph = item.closest("p");
  const text = paragraph?.textContent;
  return () => {
    const next = view.querySelector(selector);
    if (!next || !paragraph || next.matches("p")) return next;
    return [...next.querySelectorAll("p")].find(el => el.textContent === text) || next;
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

export function rememberParagraph(view) {
  if (!view.clientHeight) return;
  const selection = rememberSelection(view);
  if (!view.scrollTop) return selection;
  const bounds = view.getBoundingClientRect();
  const line = bounds.top + bounds.height / 2;
  const point = document.elementFromPoint(bounds.left + bounds.width / 2, line);
  const hit = point?.closest("p, " + BLOCKS);
  const item = hit && view.contains(hit) && hit.closest(BLOCKS) ? hit :
    [...view.querySelectorAll(BLOCKS)].findLast(el => {
      const rect = el.getBoundingClientRect();
      return rect.height && rect.top <= line && rect.bottom > bounds.top;
    });
  const locateItem = item && locate(view, item);
  const top = item?.getBoundingClientRect().top;
  return () => {
    const after = locateItem?.();
    if (after) view.scrollTop += after.getBoundingClientRect().top - top;
    selection?.();
  };
}
