import type { PilotOverview, readPilotBrief } from "./workflow";

type PilotBrief = NonNullable<ReturnType<typeof readPilotBrief>>;

/** Both the terminal and exported plan put intent and decisions ahead of tracker metadata. */
export function pilotSections(pilot: PilotOverview): { heading: string; lines: string[] }[] {
  return [
    { heading: "Current behavior", lines: [pilot.presentBehavior] },
    { heading: "Goal", lines: [pilot.goal] },
    { heading: "Constraints", lines: [...pilot.constraints] },
    { heading: "Decisions", lines: [...pilot.decisions] },
    { heading: "Open questions", lines: pilot.questions.map((q) => q.text) },
    { heading: "Success criteria", lines: pilot.criteria.map((c) => `${c.id} — ${c.outcome} Proof: ${c.proof}`) },
    {
      heading: "Deliverables",
      lines: pilot.tasks.flatMap((task) => [
        `${task.title} (${task.state}) — ${task.outcome}`,
        ...task.dependencies.map((d) => `  Needs ${d.title} to supply ${d.result}`),
        ...task.blockers.map((hold) => `  Waiting: ${hold}`),
      ]),
    },
  ].filter((section) => section.lines.length > 0);
}

export function formatPilotOverview(pilot: PilotOverview): string {
  const sections = pilotSections(pilot).map((s) => [s.heading, ...s.lines].join("\n"));
  return [pilot.title, ...sections, `Epic ID: ${pilot.epicId}`].join("\n\n");
}

export function formatPilotBrief(brief: PilotBrief, nextCommand?: string): string {
  return [
    brief.title,
    `Feature goal: ${brief.intent}`,
    `Task outcome: ${brief.outcome}`,
    ...brief.sharedDecisions.map(d => "Decision  " + d),
    ...brief.openSubtasks.map(step => "Verify  " + step.title + " [" + step.id + "]  " + step.description),
    ...brief.decisions.map((d) => d.question + " " + d.answer),
    ...brief.constraints.map((c) => `Constraint: ${c}`),
    ...brief.criteria.map((c) => `${c.id} — ${c.outcome} Proof: ${c.proof}`),
    ...brief.dependencies.filter((d) => !d.held).map((d) =>
      `Needs ${d.title}: ${d.result}${d.availableAt ? ` (${d.availableAt})` : ""}`
    ),
    ...brief.holds.map((hold) => `Waiting: ${hold}`),
    ...(brief.feedback ? [[brief.feedback.criterion, brief.feedback.reason, brief.latestArtifact].filter(Boolean).join("  ")] : []),
    ...brief.changes.map(change => change.action + "  " + change.detail),
    ...(nextCommand ? [`Next: ${nextCommand}`] : [
      `Next: ${brief.next}. Resume your assignment with trekoon pilot resume ${brief.epicId}.`,
      `Submission and review history: trekoon ${brief.references.history}`,
    ]),
    `Feature decisions and scope: trekoon ${brief.references.plan}`,
    `Subtasks: trekoon ${brief.references.subtasks}`,
  ].join("\n");
}
