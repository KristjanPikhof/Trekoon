import { MANUAL_TASK_STATUSES } from "./state";
import type { PilotOverview, readPilotBrief } from "./workflow";

type PilotBrief = NonNullable<ReturnType<typeof readPilotBrief>>;

function criterionLine(c: PilotOverview["criteria"][number]) {
  return `${c.id} · ${c.outcome} Proof${c.proofKind ? " (" + c.proofKind + ")" : ""} · ${c.proof}`;
}

export function pilotSections(pilot: PilotOverview) {
  return [
    { heading: "Goal", lines: [pilot.goal] },
    { heading: "Current behavior", lines: [pilot.presentBehavior] },
    { heading: "Constraints", lines: [...pilot.constraints] },
    { heading: "Decisions", lines: [...pilot.decisions] },
    { heading: "Open questions", lines: pilot.questions.map(q => q.text) },
    { heading: "Success criteria", lines: pilot.criteria.map(criterionLine) },
  ].filter(section => section.lines.length > 0);
}

export function taskLines(task: PilotOverview["tasks"][number]): string[] {
  const { review, submission, previousSubmission, submissionVerdict } = task;
  return [
    task.outcome,
    ...task.dependencies.map(d => `Needs ${d.title} to supply ${d.result}${d.availableAt ? " at " + d.availableAt : ""}`),
    ...task.holds.map(hold => "On hold · " + hold),
    ...task.criteria.map(c => criterionLine(c) + (submission?.evidence[c.id] ? " Submitted · " + submission.evidence[c.id] : "")),
    review.required ? "Independent review required before lead acceptance." : "Lead review required.",
    ...(review.decision ? [[review.actor, review.decision, review.criterion, review.reason].filter(Boolean).join(" · ")] : []),
    ...(submission ? ["Submission " + submission.id + " · " + submission.artifact] : []),
    ...(submission && submissionVerdict ? [[submissionVerdict.decision, submissionVerdict.criterion, submissionVerdict.reason].filter(Boolean).join(" · ")] : []),
    ...(previousSubmission ? ["Historical submission " + previousSubmission.id + " · " + previousSubmission.artifact] : []),
  ];
}

export function withBoardStatus<T extends { status: string }>(task: T, work?: { state: string; manualStatus?: string }):
  T & { manualStatus?: string; workflowState?: string } {
  if (!work?.manualStatus) return task;
  return { ...task, status: MANUAL_TASK_STATUSES.get(work.manualStatus) ?? task.status,
    manualStatus: work.manualStatus, workflowState: work.state };
}

export function withBoardStatuses<T extends { id: string; status: string }>(tasks: readonly T[], pilot: PilotOverview | null) {
  const states = new Map(pilot?.tasks.map(work => [work.id, work]));
  return tasks.map(task => withBoardStatus(task, states.get(task.id)));
}

export function statusLabel(task: { status: string; archived?: boolean; manualStatus?: string; workflowState?: string }): string {
  const status = reviewStatus(task.workflowState ?? task.status, task.manualStatus);
  return task.archived ? `archived (${status})` : status;
}

export function reviewStatus(state: string, manualStatus?: string): string {
  return manualStatus ? `${manualStatus} on board, ${state} in workflow` : state;
}

export function formatPilotOverview(pilot: PilotOverview): string {
  const sections = pilotSections(pilot).map(s => [s.heading, ...s.lines].join("\n"));
  const tasks = pilot.tasks.map(t => {
    const status = reviewStatus(t.state, t.manualStatus);
    return [`${t.title} (${status})`, ...taskLines(t)].join("\n");
  });
  return [pilot.title, ...sections, "Deliverables", ...tasks, "Epic ID " + pilot.epicId].join("\n\n");
}

export function formatPilotBrief(brief: PilotBrief, nextCommand?: string, summary = false): string {
  return [
    brief.title,
    ...(brief.archived ? ["Archived on the board."] : []),
    ...(brief.manualStatus ? [reviewStatus(brief.state, brief.manualStatus)] : []),
    `Feature goal: ${brief.intent}`,
    `Task outcome: ${brief.outcome}`,
    ...(brief.instructions ? [brief.instructions] : []),
    ...brief.sharedDecisions.map(d => "Decision  " + d),
    ...brief.openSubtasks.map(step => "Verify  " + step.title + " [" + step.id + "]  " + step.description),
    ...brief.decisions.map((d) => d.question + " " + d.answer),
    ...brief.constraints.map((c) => `Constraint: ${c}`),
    ...brief.criteria.map(criterionLine),
    ...brief.dependencies.filter((d) => !d.held).map((d) =>
      `Needs ${d.title}: ${d.result}${d.availableAt ? ` (${d.availableAt})` : ""}`
    ),
    ...brief.holds.map((hold) => `Waiting: ${hold}`),
    ...(brief.feedback ? [[brief.feedback.criterion, brief.feedback.reason, brief.latestArtifact].filter(Boolean).join("  ")] : []),
    ...brief.changes.map(change => change.action + "  " + change.detail),
    ...(nextCommand ? [`Next: ${nextCommand}`] : []),
    ...(summary ? [] : [
      ...(nextCommand ? [] : [`Submission and review history: ${brief.references.history}`]),
      `Feature decisions and scope: ${brief.references.plan}`,
      `Subtasks: ${brief.references.subtasks}`,
    ]),
  ].join("\n");
}
