import type { Database } from "bun:sqlite";

import { publicPilotData } from "../io/public-text";
import { STATUS_TRANSITIONS } from "../pilot/record";
import { loadPilot, type Pilot, PUBLIC_TASK_ACTIONS } from "../pilot/workflow";
import { publicCheckReason } from "./public-text";

const SUBMISSION_ACTIONS = new Set(["submit", "review", "accept", "return"]);

export interface BoardStatusChange {
  readonly id: string;
  readonly taskId: string | null;
  readonly status: string;
  readonly createdAt: number;
  readonly actor?: string;
  readonly manual?: boolean;
  readonly previousStatus?: string;
  readonly assignee?: string;
  readonly decision?: string;
  readonly criterion?: string;
  readonly checks?: Readonly<Record<string, string>>;
  readonly reason: string | null;
  readonly relatedTaskId?: string;
  readonly submissionNumber?: number;
  readonly progress?: { before: number; after: number; total: number; previousTotal?: number };
}

/** Only report a transition when the retained event history contains both states. */
export function readConversationActivity(db: Database, epicId: string): BoardStatusChange[] {
  // In a reviewed epic, claim/accept/close already describe the raw status writes.
  // Never infer a lead decision from a task's done flag.
  const pilot = loadPilot(db, epicId);
  if (pilot) return publicPilotData(pilotActivity(pilot));

  return db.query<BoardStatusChange & { oldStatus: string | null; changedBy: string | null }, [string, string]>(`
    WITH scoped AS (
      SELECT id, entity_id, entity_kind, created_at, json_extract(payload, '$.fields.status') AS status,
             json_extract(payload, '$.manualStatus.previousStatus') AS oldStatus,
             json_extract(payload, '$.manualStatus.actor') AS changedBy
      FROM events
      WHERE ((entity_kind = 'epic' AND entity_id = ?)
          OR (entity_kind = 'task' AND entity_id IN (SELECT id FROM tasks WHERE epic_id = ?)))
        AND operation IN ('epic.created', 'epic.updated', 'task.created', 'task.updated')
        AND json_valid(payload)
    ), history AS (
      SELECT *, lag(status) OVER (PARTITION BY entity_id ORDER BY created_at, id) AS previous
      FROM scoped WHERE typeof(status) = 'text'
    )
    SELECT id, CASE WHEN entity_kind = 'task' THEN entity_id END AS taskId,
           status, created_at AS createdAt, NULL AS reason, oldStatus, changedBy
    FROM history WHERE coalesce(oldStatus, previous) != status
    ORDER BY created_at, id
  `).all(epicId, epicId).map(({ oldStatus, changedBy, ...event }) => oldStatus && changedBy
    ? { ...event, manual: true, previousStatus: oldStatus, actor: changedBy } : event);
}

export function pilotActivity(pilot: Pilot): BoardStatusChange[] {
  const { state, row, plan } = pilot;
  const changes: BoardStatusChange[] = [];
  const submissions = new Map(Object.entries(state.tasks).flatMap(([taskId, work]) => work.submissions
    .map((submission, index) => [submission.id, { taskId, number: index + 1, summary: submission.summary }] as const)));
  const verdicts = new Map(Object.values(state.tasks).flatMap(work => work.verdicts.map(v => [v.submissionId, v] as const)));
  const firstSeen = new Map<string, number>();
  for (const [index, event] of state.history.entries()) {
    if (!SUBMISSION_ACTIONS.has(event.action)) continue;
    const id = event.detail.split(" ", 1)[0]!;
    if (submissions.get(id)?.taskId === event.task && !firstSeen.has(id)) firstSeen.set(id, index);
  }
  const latest = new Map<string, { number: number; action: string }>();
  const instructions = state.messages.filter(message => message.kind === "instruction" && message.sender === "board user" &&
    message.to === "lead" && message.from.startsWith("human/"));
  const accepted = new Set<string>();
  // An accepted consumer stops counting until the lead clears its final recheck.
  const suspended = new Map<string, Set<string>>();
  const manualAccepted = new Set<string>();
  const completed = () => accepted.size - suspended.size + manualAccepted.size;
  const plans = [...(state.planHistory ?? []).map(entry => entry.plan), plan];
  let revision = 0;
  let total = Object.keys(plans[0]!.tasks).length;
  // Board changes can precede the first lead. A missing lead entry after assignment means history is incomplete.
  const first = state.history.find(event => event.action !== "manual status");
  const complete = (first ? first.action === "lead" : !row.lead_hash) &&
    state.history.filter(event => event.action === "accept").length ===
      Object.values(state.tasks).reduce((n, work) => n + work.verdicts.filter(v => v.decision === "accept").length, 0);

  for (const [index, event] of state.history.entries()) {
    const { task: taskId, detail, action, actor, at: createdAt } = event;
    if (taskId ? !PUBLIC_TASK_ACTIONS.has(action) : !["close", "amend", "resolve"].includes(action)) continue;
    const before = completed();
    const previousTotal = total;
    let id = `review/${row.epic_id}/${String(index).padStart(10, "0")}`;
    let status = action;
    let reason: string | null = detail || null;
    let relatedTaskId = event.relatedTaskId;
    let assignee, decision, criterion, submissionNumber;
    let checks: BoardStatusChange["checks"];
    if (taskId && STATUS_TRANSITIONS.has(action)) manualAccepted.delete(taskId);
    if (taskId && action === "manual status") {
      status = detail;
      reason = null;
      if (status === "accepted") {
        // A paused acceptance still needs its original rechecks after the override ends.
        manualAccepted.add(taskId);
      } else {
        manualAccepted.delete(taskId);
        accepted.delete(taskId);
        suspended.delete(taskId);
      }
    } else if (taskId && SUBMISSION_ACTIONS.has(action)) {
      // Only the recorded submission ID identifies a particular revision.
      const [id, ...parts] = detail.split(" ");
      const candidate = submissions.get(id!);
      const submission = candidate?.taskId === taskId ? candidate : undefined;
      submissionNumber = submission?.number;
      if (submission) latest.set(taskId, { number: submission.number, action });
      else latest.delete(taskId);
      if (action === "review" && ["approve", "request-changes"].includes(parts[0]!)) {
        decision = parts.shift();
        if (decision === "request-changes") criterion = parts.shift();
      }
      reason = action === "submit" ? submission?.summary ?? null : parts.join(" ") || null;
      // Only split a recorded verdict. Free text can also contain lines that look like checks.
      const verdict = submission && verdicts.get(id!);
      if (verdict?.decision === action && verdict.reason === reason) {
        // Return events carry no criterion label. Use the verdict before discarding that context.
        reason = publicCheckReason(reason, verdict);
        const rows = Object.entries(verdict.checks ?? {})
          .filter(([, check]) => action === "accept" || "fix" in check)
          .map(([key, check]) => [key, "fix" in check ? check.fix : check.pass]);
        if (rows.length) checks = Object.fromEntries(rows);
      }
      if (action === "accept") accepted.add(taskId);
    } else if (taskId && ["reopen", "criteria", "plan changed", "removed"].includes(action)) {
      // If the next submission disappeared from history, this reversal could belong
      // to it. Require a later event for that submission in tracker order.
      const prior = latest.get(taskId);
      const next = prior && state.tasks[taskId]?.submissions[prior.number];
      if (action !== "reopen" || (prior?.action === "accept" && (!next || (firstSeen.get(next.id) ?? -1) > index))) {
        submissionNumber = prior?.number;
      }
      latest.delete(taskId);
      accepted.delete(taskId);
      suspended.delete(taskId);
    } else if (action === "paused") {
      // The public steering message and this action should appear once in a merged timeline.
      const matches = instructions.filter(message => message.from === "human/" + taskId && message.text === detail &&
        (!event.messageId || message.id === event.messageId));
      if (matches.length === 1) id = matches[0]!.id;
    } else if (action === "prerequisite reopened") {
      status = "paused";
      // Before related IDs were recorded only a unique matching result is safe.
      if (!relatedTaskId) {
        const current = plans[revision]!;
        const matches = current.deliverables.filter(edge => current.tasks[edge.source]?.id === taskId &&
          detail === "Recheck " + edge.result + " after " + pilot.titles.get(current.tasks[edge.dependsOn]!.id) + " was reopened.");
        if (matches.length === 1) relatedTaskId = current.tasks[matches[0]!.dependsOn]!.id;
      }
      if (taskId && accepted.has(taskId)) {
        const holds = suspended.get(taskId) ?? new Set<string>();
        holds.add(relatedTaskId ?? detail);
        suspended.set(taskId, holds);
      }
    } else if (action === "continue") {
      const first = detail.split(" ", 1)[0]!;
      if (Object.hasOwn(state.tasks, first)) {
        relatedTaskId = first;
        if (taskId && suspended.get(taskId)?.delete(first) && !suspended.get(taskId)?.size) suspended.delete(taskId);
        reason = detail.slice(first.length + 1) || null;
      }
    } else if (action === "amend") {
      if (revision + 1 < plans.length) total = Object.keys(plans[++revision]!.tasks).length;
    } else if (action === "verified subtask") {
      reason = detail.slice(detail.indexOf(" ") + 1) || null;
    } else if (["assign", "reviewer", "self", "claim", "inherited assignment", "delivered", "close"].includes(action)) {
      if (["assign", "self", "reviewer"].includes(action)) assignee = detail;
      reason = null;
    }
    changes.push({
      id, taskId, status, actor, createdAt, reason,
      ...(action === "manual status" && { manual: true, previousStatus: event.previousStatus }),
      ...(checks && { checks }),
      ...(assignee && { assignee }), ...(decision && { decision }), ...(criterion && { criterion }),
      ...(relatedTaskId && { relatedTaskId }), ...(submissionNumber && { submissionNumber }),
      ...(complete && (action === "accept" || before !== completed() || previousTotal !== total) && {
        progress: { before, after: completed(), total, ...(previousTotal !== total && { previousTotal }) },
      }),
    });
  }
  return changes.sort((a, b) => a.createdAt - b.createdAt);
}
