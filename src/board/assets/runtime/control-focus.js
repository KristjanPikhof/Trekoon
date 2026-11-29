// Rendered buttons retain their delegated data attributes even when their DOM nodes change.
export function rememberControl(element) {
  const slot = element?.closest?.("[data-slot]");
  if (!slot) return null;
  const keys = [...element.attributes].filter(attr => attr.name.startsWith("data-") && attr.name !== "data-draggable-task");
  const formKey = element.type === "submit" && element.form?.attributes
    && [...element.form.attributes].find(attr => attr.name.startsWith("data-"));
  const selector = element.id ? "#" + CSS.escape(element.id)
    : keys.length ? keys.map(attr => `[${attr.name}="${CSS.escape(attr.value)}"]`).join("")
    : formKey ? `form[${formKey.name}="${CSS.escape(formKey.value)}"] [type="submit"]`
    : element.name ? `${element.localName}[name="${CSS.escape(element.name)}"]` : null;
  let fallback = null;
  if (element.hasAttribute("data-reset-task-filter")) fallback = "[data-toggle-task-status-filter]";
  if (element.hasAttribute("data-load-more-done-tasks")) fallback = ".board-recent-done [data-task-id]:last-child";
  if (element.dataset.pilotOpener) fallback = `[data-pilot-opener][data-task-id="${CSS.escape(element.dataset.taskId)}"]`;
  return () => {
    if (element.isConnected) return element;
    return (selector && slot.querySelector(selector)) || (fallback && slot.querySelector(fallback)) || null;
  };
}
