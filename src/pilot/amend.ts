import type { Database } from "bun:sqlite";
import { parseEpicFilePlan } from "../commands/epic-from-file";
import type { MutationService } from "../domain/mutation-service";
import type { PilotPlan, PilotTaskPlan } from "../planning/pilot-plan";
import type { PilotArgs } from "./actions";
import { notifyAssignment } from "./messages";
import { note, resetForRevision } from "./record";
import type { PilotRole } from "./role";
import { emptyWork, requireLead } from "./state";
import { meaningful } from "./submission";
import { type Pilot } from "./workflow";

function edgeKey(source: string, target: string): string {
  return source + "/" + target;
}

function reconcileQuestions(p: Pilot, questions: PilotPlan["questions"], changed: Set<string>) {
  // Consume each old answer once, even if a question is duplicated or moved.
  const key = (q: PilotPlan["questions"][number]) => JSON.stringify([q.text, [...q.tasks].sort()]);
  const previous = Map.groupBy(p.plan.questions.entries(), ([, q]) => key(q));
  const invalidate = (keys: readonly string[]) => {
    for (const task of keys.length ? keys : Object.keys(p.plan.tasks)) {
      if (Object.hasOwn(p.plan.tasks, task)) changed.add(task);
    }
  };
  const answers: Record<string, string> = {};
  for (const [i, question] of questions.entries()) {
    const match = previous.get(key(question))?.shift();
    if (!match) invalidate(question.tasks);
    else {
      const answer = p.state.answers[match[0]];
      if (answer) answers[i] = answer;
    }
  }
  for (const removed of previous.values()) {
    for (const [i, question] of removed) if (p.state.answers[i]) invalidate(question.tasks);
  }
  p.state.answers = answers;
}

/** Replace the agreed plan under the version the lead actually reviewed. Task keys preserve assignment identity. */
export function amendPlan(db: Database, p: Pilot, who: PilotRole, args: PilotArgs, mutations: MutationService) {
  requireLead(who);
  if (args.ref !== String(p.row.version)) {
    throw Error("The plan changed. Read epic show and pass its version with --ref.");
  }
  if (!meaningful(args.text)) throw Error("Record why the plan changed and who approved any change to scope.");
  const parsed = parseEpicFilePlan(JSON.stringify(args.input) ?? "null");
  if (!parsed.ok) throw Error(parsed.issues.map((i) => i.path + " " + i.message).join("\n"));
  const file = parsed.plan;
  const next = file.pilot;
  if (!next) throw Error("Include a pilot object in the replacement plan.");
  if (next.ideas) throw Error("Omit ideas from the amendment. The original idea links are preserved.");
  if (file.subtaskSpecs.length) {
    throw Error("Omit subtasks from the amendment. Plan subtasks at epic creation or add a task with verification criteria in this amendment. Existing subtasks on retained tasks keep their IDs and verification.");
  }
  const old = p.plan;
  const oldEdges = new Map(old.deliverables.map((d) => [edgeKey(d.source, d.dependsOn), d]));
  const nextEdges = new Map(next.deliverables.map((d) => [edgeKey(d.source, d.dependsOn), d]));
  const changed = new Set<string>();
  if (JSON.stringify([old.constraints, old.decisions]) !== JSON.stringify([next.constraints, next.decisions])) {
    for (const key of Object.keys(old.tasks)) changed.add(key);
  }
  reconcileQuestions(p, next.questions, changed);
  for (const [id, edge] of oldEdges) {
    if (nextEdges.get(id)?.result !== edge.result) changed.add(edge.source);
    if (!nextEdges.has(id)) mutations.removeDependency(old.tasks[edge.source]!.id, old.tasks[edge.dependsOn]!.id);
  }
  // Guided workers also follow task descriptions when an explicit outcome is present.
  const instructions = new Map(db.query<{ id: string; description: string }, [string]>(
    "SELECT id, description FROM tasks WHERE epic_id=?",
  ).all(p.row.epic_id).map(task => [task.id, task.description]));
  const specs: [string, PilotTaskPlan][] = [];
  for (const entry of file.taskSpecs) {
    const key = entry.tempKey;
    const prior = Object.hasOwn(old.tasks, key) ? old.tasks[key] : undefined;
    const task = prior
      ? mutations.updateTask(prior.id, { title: entry.title, description: entry.description })
      : mutations.createTask({ epicId: p.row.epic_id, title: entry.title, description: entry.description });
    const work = p.state.tasks[task.id] ??= emptyWork();
    const spec = next.tasks[key]!;
    if (
      prior && (instructions.get(prior.id) !== entry.description || prior.outcome !== spec.outcome ||
        prior.independentReview !== spec.independentReview ||
        JSON.stringify(work.criteria ?? prior.criteria) !== JSON.stringify(spec.criteria))
    ) changed.add(key);
    specs.push([key, { ...spec, id: task.id, revision: work.criteriaRevision }]);
    p.titles.set(task.id, task.title);
  }
  for (const [key, prior] of Object.entries(old.tasks)) {
    if (!Object.hasOwn(next.tasks, key)) {
      // Keep prior submissions and verdicts in workflow history; revoke every grant for the removed unit.
      const work = p.state.tasks[prior.id]!;
      work.worker = null;
      work.reviewer = null;
      mutations.deleteTask(prior.id);
      note(p, who.name, "removed", prior.id, args.text);
    }
  }
  const tasks = Object.fromEntries(specs);
  for (const [id, edge] of nextEdges) {
    if (!oldEdges.has(id)) {
      mutations.addDependency(tasks[edge.source]!.id, tasks[edge.dependsOn]!.id);
      changed.add(edge.source);
    }
  }
  // A changed producer invalidates any consumer that relied on its earlier result.
  const queue = [...changed];
  for (let i = 0; i < queue.length; i++) {
    for (const edge of next.deliverables.filter((d) => d.dependsOn === queue[i])) {
      if (!changed.has(edge.source)) {
        changed.add(edge.source);
        queue.push(edge.source);
      }
    }
  }
  for (const key of changed) {
    const spec = tasks[key];
    if (!spec) continue;
    const work = p.state.tasks[spec.id]!;
    resetForRevision(mutations, spec.id, work, who.name);
    work.rechecks = {};
    work.disposition = {};
    delete work.criteria;
    work.criteriaRevision++;
    tasks[key] = { ...spec, revision: work.criteriaRevision };
    notifyAssignment(p, who.name, spec.id, "amend", args.text);
    note(p, who.name, "plan changed", spec.id, args.text);
  }
  const revised: PilotPlan = { ...next, tasks, ...(old.ideas ? { ideas: old.ideas } : {}) };
  (p.state.planHistory ??= []).push({ at: Date.now(), actor: who.name, reason: args.text, plan: old });
  p.state.featureProof = null;
  delete p.state.closure;
  p.plan = revised;
  db.query("UPDATE pilot_epics SET plan=? WHERE epic_id=?").run(JSON.stringify(revised), p.row.epic_id);
  mutations.updateEpic(p.row.epic_id, {
    title: file.title,
    description: file.description,
    ...(p.row.status === "done" ? { status: "in_progress" } : {}),
  });
  note(p, who.name, "amend", null, args.text);
  return {
    epicId: p.row.epic_id,
    changedTasks: [...changed].filter((k) => Object.hasOwn(tasks, k)),
    next: "resume",
  };
}
