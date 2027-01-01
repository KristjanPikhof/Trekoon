import type { BoardInbox } from "../domain/conversation";
import { formatBoardInbox } from "../io/board-inbox";
import { formatPilotBrief, reviewStatus } from "./presentation";
import type { readPilotBrief } from "./workflow";

type Brief = NonNullable<ReturnType<typeof readPilotBrief>>;
function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((v) => v && typeof v === "object") : [];
}
function item(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}
function proofLines(submission: Record<string, unknown>): string[] {
  if (!submission.id) return [];
  return [
    "Submission " + submission.id,
    String(submission.summary),
    "Artifact  " + submission.artifact,
    ...Object.entries(item(submission.evidence)).map(([id, ref]) => "  " + id + "  " + ref),
    ...((submission.commits as string[] | undefined) ?? []).map((commit) => "  Commit  " + commit),
    ...((submission.gaps as string[] | undefined) ?? []).map((gap) => "  Gap  " + gap),
  ];
}

export function formatPilotAction(action: string, data: unknown, summary = false): string {
  const d = item(data);
  const guide = item(d.guidance);
  const guidance = d.guidance ? [
    [guide.actor, guide.reason].join("  "),
    [guide.command, ...(Array.isArray(guide.inputs) ? guide.inputs : [])].filter(Boolean).join(" "),
    String(guide.expected),
    ...(Array.isArray(d.steps) ? d.steps.map((step, i) => (i + 1) + ". " + step) : []),
    ...(d.template ? [JSON.stringify(d.template, null, 2)] : []),
  ].filter(Boolean) : [];
  const board = formatBoardInbox(d.boardInbox as BoardInbox | undefined);
  const inbox = rows(d.inbox).map((m) => "From " + m.sender + "  " + (m.answer ?? m.text) + " [" + m.id + "]");
  if (d.taskId && Array.isArray(d.criteria)) {
    const review = item(d.review);
    const blockers = Array.isArray(d.acceptanceBlockers) ? d.acceptanceBlockers : [];
    return [
      formatPilotBrief(d as unknown as Brief, undefined, summary),
      ...proofLines(item(d.submission)),
      ...(review.required || review.reviewer || review.decision
        ? ["Independent review  " + (review.required ? "required" : "optional") + "  " + (review.reviewer ?? "unassigned")] : []),
      ...(review.decision ? [[review.actor, review.decision, review.criterion, review.reason].filter(Boolean).join("  ")] : []),
      ...blockers.map((b) => "Cannot accept  " + b),
      ...guidance, ...inbox,
    ].join("\n") + board;
  }
  if (action === "resume") {
    return [
      String(d.goal),
      "Lead  " + d.lead,
      "Version  " + d.version,
      ...rows(d.featureCriteria).map(c => [c.id, c.outcome, c.proof].join("  ")),
      ...(d.closure ? ["Verified  " + item(d.closure).revision + "  " + item(d.closure).observed] : []),
      "Next  " + guide.action,
      "",
      ...rows(d.tasks).map((t) => reviewStatus(String(t.state), t.manualStatus as string | undefined) + "  " + t.title + (t.worker ? "  " + t.worker : "") + "  [" + t.id + "]"),
      ...rows(d.returns).map((t) => "Returned  " + item(t.verdict).reason + "  [" + t.artifact + "]"),
      ...rows(d.questions).map((q) => "Decision needed  " + q.text + "  [" + q.ref + "]"),
      ...rows(d.pendingQuestions).map((q) => "Question  " + q.text + "  [" + q.id + "]"),
      ...guidance, ...inbox,
    ].join("\n") + board;
  }
  if (action === "history") {
    return [
      ...rows(d.history).map((h) =>
        new Date(Number(h.at)).toISOString() + "  " + h.actor + "  " + h.action + "  " + h.detail
      ),
      ...rows(d.submissions).flatMap(proofLines),
    ].join("\n") || "No recorded actions.";
  }
  const details = Object.entries(d).filter(([k, v]) =>
    k !== "next" && k !== "inbox" && (typeof v === "string" || typeof v === "number")
  );
  const message = item(d.message);
  return [
    action,
    ...details.map(([k, v]) => k + "  " + v),
    ...(message.id ? ["Message " + message.id + " to " + message.to] : []),
    ...(d.next ? ["Next  " + d.next] : []),
    ...inbox,
  ].join("\n");
}
