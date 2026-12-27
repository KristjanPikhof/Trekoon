import type { Database } from "bun:sqlite";
import { parseEpicFilePlan } from "../commands/epic-from-file";
import type { MutationService } from "../domain/mutation-service";
import { matchesIdeaSelection, resolveIdeaSources, type PilotPlan, type PilotTaskPlan } from "../planning/pilot-plan";
import type { PilotArgs } from "./actions";
import { notifyAssignment } from "./messages";
import { note, resetForRevision } from "./record";
import type { PilotRole } from "./role";
import { emptyWork, requireLead } from "./state";
import { meaningful } from "./submission";
import { currentPlan, effectivePlan, type Pilot } from "./workflow";

function edgeKey(source: string, target: string): string {
  return source + "/" + target;
}

function reconcileQuestions(p: Pilot, questions: PilotPlan["questions"], changed: Set<string>, preserveTasks = false) {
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
    for (const [i, question] of removed) {
      if (preserveTasks) throw Error("Keep existing questions when using --preserve-tasks.");
      if (p.state.answers[i]) invalidate(question.tasks);
    }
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
  const archived = !!db.query("SELECT 1 FROM epic_archives WHERE epic_id=?").get(p.row.epic_id);
  if (archived && !args.unarchive) {
    throw Error("Epic is archived on the board. Confirm you want to restore it, then pass --unarchive.");
  }
  const parsed = parseEpicFilePlan(JSON.stringify(args.input) ?? "null");
  if (!parsed.ok) throw Error(parsed.issues.map((i) => i.path + " " + i.message).join("\n"));
  const file = parsed.plan;
  const next = file.pilot;
  if (!next) throw Error("Include a pilot object in the replacement plan.");
  if ((next.ideas || args.expectIdeas !== undefined) && !matchesIdeaSelection(next.ideas, args.expectIdeas ?? "")) {
    throw Error("Pass --expect-ideas <id,id> matching the exact new ideas in this amendment.");
  }
  if (file.subtaskSpecs.length) {
    throw Error("Omit subtasks from the amendment. Plan subtasks at epic creation or add a task with verification criteria in this amendment. Existing subtasks on retained tasks keep their IDs and verification.");
  }
  const old = currentPlan(p.plan, p.state.tasks);
  const answers = p.state.answers;
  function checkPreserved(key: string) {
    if (args.preserveTasks && Object.hasOwn(old.tasks, key)) {
      throw Error("Cannot modify " + key + " with --preserve-tasks. Leave existing tasks, dependencies, constraints and decisions unchanged, and put new requirements on new tasks.");
    }
  }
  const additions = next.ideas;
  const priorIds = new Set(old.ideas?.selectedIds);
  if (additions?.selectedIds.some(id => priorIds.has(id))) {
    throw Error("Supply only new ideas. Original idea sources cannot be replaced.");
  }
  const oldEdges = new Map(old.deliverables.map((d) => [edgeKey(d.source, d.dependsOn), d]));
  const nextEdges = new Map(next.deliverables.map((d) => [edgeKey(d.source, d.dependsOn), d]));
  const changed = new Set<string>();
  if (JSON.stringify([old.constraints, old.decisions]) !== JSON.stringify([next.constraints, next.decisions])) {
    for (const key of Object.keys(old.tasks)) changed.add(key);
  }
  reconcileQuestions(p, next.questions, changed, args.preserveTasks);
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
    const id = prior?.id ?? mutations.createTask({
      epicId: p.row.epic_id, title: entry.title, description: entry.description,
    }).id;
    const instructionsChanged = instructions.get(id) !== entry.description;
    if (prior && (p.titles.get(id) !== entry.title || instructionsChanged)) {
      checkPreserved(key);
      mutations.updateTask(id, { title: entry.title, description: entry.description });
    }
    const work = p.state.tasks[id] ??= emptyWork();
    const spec = next.tasks[key]!;
    if (
      prior && (instructionsChanged || prior.outcome !== spec.outcome ||
        prior.independentReview !== spec.independentReview ||
        JSON.stringify(prior.criteria) !== JSON.stringify(spec.criteria))
    ) changed.add(key);
    specs.push([key, { ...spec, id, revision: work.criteriaRevision }]);
    p.titles.set(id, entry.title);
  }
  for (const [key, prior] of Object.entries(old.tasks)) {
    if (!Object.hasOwn(next.tasks, key)) {
      checkPreserved(key);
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
    checkPreserved(key);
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
  // A released idea no longer has live links, but its original task keys must still resolve.
  if (old.ideas) resolveIdeaSources(old.ideas, tasks);
  const ideas = old.ideas && additions ? {
    selectedIds: [...old.ideas.selectedIds, ...additions.selectedIds],
    sources: [...old.ideas.sources, ...additions.sources],
  } : old.ideas ?? additions;
  const revised: PilotPlan = { ...next, tasks, ...(ideas ? { ideas } : {}) };
  (p.state.planHistory ??= []).push({
    at: Date.now(), actor: who.name, reason: args.text, plan: old,
    ...(Object.keys(answers).length ? { answers } : {}),
    ...(p.state.featureProof ? { featureProof: p.state.featureProof, closure: p.state.closure } : {}),
  });
  p.state.featureProof = null;
  delete p.state.closure;
  p.plan = revised;
  if (additions) mutations.linkPlanIdeas(p.row.epic_id, effectivePlan(p), additions);
  if (archived) db.query("DELETE FROM epic_archives WHERE epic_id=?").run(p.row.epic_id);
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
