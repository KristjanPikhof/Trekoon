import type { BoardInbox } from "../domain/conversation";

export function formatBoardInbox(inbox: BoardInbox | undefined): string {
  if (!inbox) return "";
  const lines = inbox.questions.map(q => {
    const addressed = q.recipientKind === "lead" ? "lead" : "owner " + q.recipient;
    const route = q.delivery === "lead_fallback" ? "forwarded to lead after reassignment, originally for " : "addressed to ";
    return `[${q.id}] ${q.text} (${route}${addressed})`;
  });
  return ["", inbox.label, ...(lines.length ? lines : ["No board questions."]), ...(inbox.replyCommand ? [inbox.replyCommand] : [])].join("\n");
}
