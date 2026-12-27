import { type CompactDependencySpec, type CompactSubtaskSpec, type CompactTaskSpec, DomainError } from "../domain/types";

export const proofKinds = ["file", "git", "external", "note"] as const;
export type ProofKind = typeof proofKinds[number];

export function isProofKind(value: unknown): value is ProofKind {
  return proofKinds.some(kind => kind === value);
}

/** Review and return must be able to pass the ID as the value of --criterion. */
export function validCriterionId(id: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(id) && !id.startsWith("--") && id !== "-h" && id !== "-v";
}

export interface PilotCriterion {
  readonly proofKind?: ProofKind;
  readonly id: string;
  readonly outcome: string;
  readonly proof: string;
}

export interface PilotTaskPlan {
  readonly id: string;
  readonly outcome: string;
  readonly criteria: readonly PilotCriterion[];
  readonly revision: number;
  readonly independentReview: boolean;
}

export interface IdeaSource {
  readonly ideaId: string;
  readonly revision: number;
  readonly taskKeys: readonly string[];
}

export interface IdeaSelection {
  readonly selectedIds: readonly string[];
  readonly sources: readonly IdeaSource[];
}

export function matchesIdeaSelection(ideas: IdeaSelection | undefined, expected: string): boolean {
  const selected = new Set(ideas?.selectedIds);
  const ids = expected.split(",").map(id => id.trim());
  return selected.size === ids.length && ids.every(id => selected.delete(id));
}

export interface PilotPlan {
  /** Original discussion revisions and task keys, preserved across amendments. */
  readonly ideas?: IdeaSelection;
  readonly presentBehavior: string;
  readonly outcome: string;
  readonly constraints: readonly string[];
  readonly decisions: readonly string[];
  readonly criteria: readonly PilotCriterion[];
  readonly questions: readonly { readonly text: string; readonly tasks: readonly string[] }[];
  readonly tasks: Readonly<Record<string, PilotTaskPlan>>;
  readonly deliverables: readonly { readonly source: string; readonly dependsOn: string; readonly result: string }[];
}

export interface PilotPlanInput extends Omit<PilotPlan, "tasks"> {
  readonly tasks: Readonly<Record<string, Omit<PilotTaskPlan, "id">>>;
}

/** Use only the enrolled task map: no subtask, existing UUID or inherited key can be a target. */
export function resolveIdeaSources(ideas: IdeaSelection, tasks: PilotPlan["tasks"]): (IdeaSource & { taskIds: string[] })[] {
  const missing = new Set(ideas.selectedIds);
  if (!missing.size || missing.size !== ideas.selectedIds.length) {
    throw new DomainError({ code: "invalid_input", message: "Select one or more distinct ideas." });
  }
  const sources = ideas.sources.map(source => {
    const { ideaId } = source;
    if (!missing.delete(ideaId)) {
      throw new DomainError({ code: "invalid_input", message: `Duplicate or unselected idea source: ${ideaId}.`, details: { ideaId } });
    }
    const taskIds = source.taskKeys.map(key => {
      if (!Object.hasOwn(tasks, key)) {
        throw new DomainError({ code: "invalid_input", message: `Unknown task key '${key}' for idea ${ideaId}.`, details: { ideaId, key } });
      }
      return tasks[key]!.id;
    });
    return { ...source, taskIds };
  });
  if (missing.size) {
    throw new DomainError({ code: "invalid_input", message: `Missing idea sources: ${[...missing].join(", ")}.`, details: { missingIdeaIds: [...missing] } });
  }
  return sources;
}

interface Issue {
  path: string;
  message: string;
}

// Quote unexpected field names so a pasted path or credential remains a separate value in diagnostics.
export function planFieldPath(path: string, key: string): string {
  return /^[\w.-]+$/u.test(key) ? `${path}.${key}` : `${path}['${key}']`;
}

interface PilotGraph {
  description: string;
  status: string | undefined;
  taskSpecs: readonly CompactTaskSpec[];
  subtaskSpecs: readonly CompactSubtaskSpec[];
  dependencySpecs: readonly CompactDependencySpec[];
}

export function parsePilotPlan(value: unknown, graph: PilotGraph, issues: Issue[]): PilotPlanInput {
  function issue(path: string, message: string): void {
    issues.push({ path, message });
  }

  function object(value: unknown, path: string, keys?: readonly string[]): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      issue(path, "Expected an object.");
      return {};
    }
    if (keys) {
      for (const key of Object.keys(value)) {
        if (!keys.includes(key)) issue(planFieldPath(path, key), "Unknown field.");
      }
    }
    return value as Record<string, unknown>;
  }

  function array(value: unknown, path: string): unknown[] {
    if (value === undefined) return [];
    if (Array.isArray(value)) return value;
    issue(path, "Expected an array.");
    return [];
  }

  function text(value: unknown, path: string, fallback = ""): string {
    if (value === undefined) return fallback;
    if (typeof value === "string") return value;
    issue(path, "Expected a string.");
    return "";
  }

  function strings(value: unknown, path: string): string[] {
    return array(value, path).map((item, index) => text(item, path + "[" + index + "]"));
  }

  function criteria(value: unknown, path: string): PilotCriterion[] {
    const ids = new Set<string>();
    return array(value, path).map((entry, index) => {
      const entryPath = path + "[" + index + "]";
      const criterion = object(entry, entryPath, ["id", "outcome", "proof", "proofKind"]);
      const id = text(criterion.id, entryPath + ".id");
      if (!validCriterionId(id) || ids.has(id)) {
        issue(entryPath + ".id", "Use a unique criterion ID with letters, numbers, dot, dash or underscore. Avoid CLI flags like --help.");
      }
      ids.add(id);
      const { proofKind } = criterion;
      if (proofKind !== undefined && !isProofKind(proofKind)) {
        issue(entryPath + ".proofKind", "Choose file, git, external or note.");
      }
      return {
        id, outcome: text(criterion.outcome, entryPath + ".outcome"), proof: text(criterion.proof, entryPath + ".proof"),
        ...(isProofKind(proofKind) ? { proofKind } : {}),
      };
    });
  }

  const plan = object(value, "$.pilot", ["presentBehavior", "outcome", "constraints", "decisions", "criteria", "questions", "tasks", "deliverables"]);
  const taskKeys = new Set(graph.taskSpecs.map(task => task.tempKey));
  const taskPlans = object(plan.tasks === undefined ? {} : plan.tasks, "$.pilot.tasks", [...taskKeys]);
  const tasks = Object.fromEntries(graph.taskSpecs.map(task => {
    const path = planFieldPath("$.pilot.tasks", task.tempKey);
    const spec = object(Object.hasOwn(taskPlans, task.tempKey) ? taskPlans[task.tempKey] : {}, path, ["outcome", "criteria", "independentReview"]);
    if (spec.independentReview !== undefined && typeof spec.independentReview !== "boolean") {
      issue(path + ".independentReview", "Expected a boolean.");
    }
    return [task.tempKey, {
      outcome: text(spec.outcome, path + ".outcome", task.description),
      revision: 1,
      criteria: criteria(spec.criteria, path + ".criteria"),
      independentReview: spec.independentReview === true,
    }];
  }));

  if (graph.status !== undefined && graph.status !== "todo") issue("$.status", "Pilot epics must start as todo.");
  for (const [i, task] of graph.taskSpecs.entries()) {
    if (task.status !== undefined && task.status !== "todo") issue("$.tasks[" + i + "].status", "Pilot tasks must start as todo.");
  }
  for (const [i, subtask] of graph.subtaskSpecs.entries()) {
    if (subtask.status !== undefined && subtask.status !== "todo") issue("$.subtasks[" + i + "].status", "Pilot subtasks must start as todo.");
    if (subtask.parent.kind !== "temp_key" || !taskKeys.has(subtask.parent.tempKey)) {
      issue("$.subtasks[" + i + "].parent", "Reference an imported task with @key.");
    }
  }

  const questions = array(plan.questions, "$.pilot.questions").map((entry, index) => {
    const path = "$.pilot.questions[" + index + "]";
    const question = object(entry, path, ["text", "tasks"]);
    const affected = strings(question.tasks, path + ".tasks");
    affected.forEach((key, i) => {
      if (!taskKeys.has(key)) issue(path + ".tasks[" + i + "]", "Unknown task key '" + key + "'.");
    });
    return { text: text(question.text, path + ".text"), tasks: affected };
  });

  const edges = new Map<string, {source: string; dependsOn: string; result: string}>();
  for (const [i, dependency] of graph.dependencySpecs.entries()) {
    const { source, dependsOn } = dependency;
    if (source.kind !== "temp_key" || dependsOn.kind !== "temp_key" || !taskKeys.has(source.tempKey) || !taskKeys.has(dependsOn.tempKey)) {
      issue("$.deps[" + i + "]", "Both ends of a pilot dependency must reference imported tasks with @key.");
      continue;
    }
    const key = source.tempKey + "/" + dependsOn.tempKey;
    if (edges.has(key)) issue("$.deps[" + i + "]", "Duplicate dependency.");
    edges.set(key, { source: source.tempKey, dependsOn: dependsOn.tempKey, result: "" });
  }
  const seen = new Set<string>();
  for (const [index, entry] of array(plan.deliverables, "$.pilot.deliverables").entries()) {
    const path = "$.pilot.deliverables[" + index + "]";
    const promise = object(entry, path, ["source", "dependsOn", "result"]);
    const source = text(promise.source, path + ".source");
    const dependsOn = text(promise.dependsOn, path + ".dependsOn");
    const key = source + "/" + dependsOn;
    const edge = edges.get(key);
    if (!edge || !taskKeys.has(source) || !taskKeys.has(dependsOn) || seen.has(key)) {
      issue(path, "Reference a declared dependency exactly once.");
      continue;
    }
    seen.add(key);
    edge.result = text(promise.result, path + ".result");
  }

  return {
    presentBehavior: text(plan.presentBehavior, "$.pilot.presentBehavior", graph.description),
    outcome: text(plan.outcome, "$.pilot.outcome"),
    constraints: strings(plan.constraints, "$.pilot.constraints"),
    decisions: strings(plan.decisions, "$.pilot.decisions"),
    criteria: criteria(plan.criteria, "$.pilot.criteria"),
    questions, tasks, deliverables: [...edges.values()],
  };
}

export interface PilotReadiness {
  readonly status: "draft" | "partial" | "ready";
  readonly holds: readonly string[];
  readonly tasks: Readonly<Record<string, readonly string[]>>;
}

function missing(value: string): boolean {
  const normalized = value.trim().replace(/[.!?]+$/u, "").trim();
  return !normalized || /^(?:it works|works|checked|tbd|todo|tba|n\/a|none|unknown|to be (?:determined|defined|decided)|placeholder|\.\.\.)$/iu.test(normalized);
}

export function pilotIssues(plan: PilotPlanInput) {
  const issues: (Issue & { task?: string })[] = [];
  function check(scope: Pick<PilotPlanInput, "criteria" | "outcome">, task?: string) {
    const path = task ? "$.pilot.tasks." + task : "$.pilot";
    function issue(field: string, message: string) {
      issues.push({ path: path + field, message, ...(task ? { task } : {}) });
    }
    if (missing(scope.outcome)) issue(".outcome", task ? "Define the task outcome." : "Define the intended feature outcome.");
    if (!scope.criteria.length) issue(".criteria", "Define at least one success criterion.");
    for (const [i, c] of scope.criteria.entries()) {
      if (missing(c.outcome)) issue(`.criteria[${i}].outcome`, "Define the outcome for criterion " + c.id + ".");
      if (missing(c.proof)) issue(`.criteria[${i}].proof`, "Define the expected proof for criterion " + c.id + ".");
    }
  }
  check(plan);
  if (missing(plan.presentBehavior)) issues.push({ path: "$.pilot.presentBehavior", message: "Describe the present behavior." });
  if (!Object.keys(plan.tasks).length) issues.push({ path: "$.tasks", message: "Define at least one task." });
  for (const [key, spec] of Object.entries(plan.tasks)) check(spec, key);
  for (const [i, edge] of plan.deliverables.entries()) {
    if (missing(edge.result)) issues.push({
      task: edge.source, path: `$.pilot.deliverables[${i}].result`, message: "Define the result supplied by " + edge.dependsOn + ".",
    });
  }
  return issues;
}

/** Decisions can hold dispatch even when the written plan is complete. */
export function pilotReadiness(plan: PilotPlanInput): PilotReadiness {
  const holds: string[] = [];
  const tasks: Record<string, string[]> = Object.fromEntries(Object.keys(plan.tasks).map(key => [key, []]));
  for (const issue of pilotIssues(plan)) (issue.task ? tasks[issue.task]! : holds).push(issue.message);
  for (const question of plan.questions) {
    const hold = missing(question.text) ? "Clarify the unresolved question." : question.text;
    if (question.tasks.length === 0) holds.push(hold);
    for (const key of question.tasks) tasks[key]!.push(hold);
  }
  const all = Object.values(tasks);
  const runnable = all.filter(local => local.length === 0).length;
  const status = holds.length || runnable === 0 ? "draft" : runnable === all.length ? "ready" : "partial";
  return { status, holds, tasks };
}
