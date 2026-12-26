export async function copyTextToClipboard(value) {
  const text = typeof value === "string" ? value : String(value ?? "");

  if (!text) {
    throw new Error("Clipboard text is empty.");
  }

  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.top = "0";
  textarea.style.left = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  const active = document.activeElement;
  document.body.append(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    if (!document.execCommand("copy")) throw new Error("Clipboard API unavailable.");
  } finally {
    textarea.remove();
    active?.focus?.({ preventScroll: true });
  }
}
