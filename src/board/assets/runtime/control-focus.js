// Rendered buttons retain their delegated data attributes even when their DOM nodes change.
export function rememberControl(element) {
  const slot = element?.closest?.("[data-slot]");
  if (!slot) return null;
  const keys = [...element.attributes].filter(attr => attr.name.startsWith("data-") && attr.name !== "data-draggable-task");
  const formKey = element.type === "submit" && element.form?.attributes
    && [...element.form.attributes].find(attr => attr.name.startsWith("data-"));
  const selector = element.id ? "#" + CSS.escape(element.id)
    : element.localName === "h1" ? "h1"
    : keys.length ? keys.map(attr => `[${attr.name}="${CSS.escape(attr.value)}"]`).join("")
    : formKey ? `form[${formKey.name}="${CSS.escape(formKey.value)}"] [type="submit"]`
    : element.name ? `${element.localName}[name="${CSS.escape(element.name)}"]` : null;
  let fallback = null;
  if (element.hasAttribute("data-reset-task-filter")) fallback = '[data-board-option="filter"]';
  if (element.dataset.archiveEpic) fallback = `[data-open-epic="${CSS.escape(element.dataset.archiveEpic)}"]`;
  if (element.dataset.pilotOpener) fallback = `[data-pilot-opener][data-task-id="${CSS.escape(element.dataset.taskId)}"]`;
  const linkTop = element.dataset.threadLink ? element.getBoundingClientRect().top : null;
  return () => {
    if (element.isConnected) return element;
    const target = (selector && slot.querySelector(selector)) || (fallback && slot.querySelector(fallback)) || null;
    const feed = linkTop !== null && target?.closest(".thread-feed");
    if (feed) feed.scrollTop += target.getBoundingClientRect().top - linkTop;
    return target;
  };
}
