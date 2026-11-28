import { escapeHtml } from "./helpers.js";

export function createConversationThread({ api }) {
  let host;
  let currentKey = "";
  return {
    mount(element) { host = element; return this; },
    async update(scope) {
      if (!scope) { currentKey = ""; host.replaceChildren(); return; }
      const { epic, task } = scope;
      const key = JSON.stringify([epic.id, task?.id, epic.conversationVersion, epic.pilot?.version]);
      if (key === currentKey) return;
      currentKey = key;
      host.textContent = "Loading conversation…";
      try {
        const { messages } = await api.readConversation(epic.id);
        if (key !== currentKey) return;
        const entries = messages.filter(message => !task || message.taskId === task.id);
        host.innerHTML = entries.length
          ? entries.map(message => `<article><strong>${escapeHtml(message.author)}</strong><p>${escapeHtml(message.text)}</p></article>`).join("")
          : `<p>No conversation recorded${task ? " on this task" : ""}.</p>`;
      } catch (error) {
        if (key !== currentKey) return;
        host.textContent = error.message;
        currentKey = "";
      }
    },
  };
}
