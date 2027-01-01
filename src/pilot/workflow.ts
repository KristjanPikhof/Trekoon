import type { Database } from "bun:sqlite";
import { publicPilotData } from "../io/public-text";
import { type PilotPlan, pilotReadiness, type PilotTaskPlan } from "../planning/pilot-plan";
import { fileDeliveryHold } from "./delivery";
import { currentSubmission, emptyWork, newWorkflow, type Work, type Workflow } from "./state";
import { publicSubmission, type Criterion, type Verdict } from "./submission";

export interface PilotRow {
  epic_id: string;
  title: string;
  version: number;
  status: string;
  lead_hash: string | null;
  lead_name: string | null;
  plan: string;
  workflow: string | null;
}
export interface Pilot {
  row: PilotRow;
  archived: boolean;
  plan: PilotPlan;
  state: Workflow;
  titles: Map<string, string>;
}

export function loadPilot(db: Database, epicId: string): Pilot | null {
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pilot_epics'").get()) return null;
  const row = db.query<PilotRow, [string]>(`SELECT p.*,e.title,e.version,e.status FROM pilot_epics p
    JOIN epics e ON e.id=p.epic_id WHERE p.epic_id=?`).get(epicId);
  if (!row) return null;
  const plan = JSON.parse(row.plan) as PilotPlan;
  const state: Workflow = row.workflow ? JSON.parse(row.workflow) : newWorkflow();
  const titles = new Map(
    db.query<{ id: string; title: string }, [string]>("SELECT id,title FROM tasks WHERE epic_id=?").all(epicId).map(
      (t) => [t.id, t.title],
    ),
  );
  for (const spec of Object.values(plan.tasks)) state.tasks[spec.id] ??= emptyWork();
  const archived = !!db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='epic_archives'").get()
    && !!db.query("SELECT 1 FROM epic_archives WHERE epic_id=?").get(epicId);
  return { row, plan, state, titles, archived };
}
export function taskFor(p: Pilot, ref: string | undefined) {
  const pair = Object.entries(p.plan.tasks).find(([key, spec]) => key === ref || spec.id === ref);
  if (!pair) throw Error("Choose a task ID or key from this epic.");
  const [key, spec] = pair;
  return { key, spec, work: p.state.tasks[spec.id]! };
}
/** Include criteria revised since the last amendment, keeping all question indices intact. */
export function currentPlan(
  plan: PilotPlan,
  byId: Readonly<Record<string, { criteria?: readonly Criterion[]; criteriaRevision: number }>>,
): PilotPlan {
  return {
    ...plan,
    tasks: Object.fromEntries(Object.entries(plan.tasks).map(([key, spec]) => {
      const work = byId[spec.id]!;
      return [key, { ...spec, criteria: work.criteria ?? spec.criteria, revision: work.criteriaRevision }];
    })),
  };
}
export function effectivePlan(p: Pilot): PilotPlan {
  return {
    ...currentPlan(p.plan, p.state.tasks),
    questions: p.plan.questions.filter((_, i) => !Object.hasOwn(p.state.answers, String(i))),
  };
}
function paused(work: Work): boolean {
  return !!work.pause || Object.keys(work.rechecks ?? {}).length > 0;
}

function dependencies(p: Pilot, key: string) {
  return p.plan.deliverables.filter((d) => d.source === key).map((edge) => {
    const spec = p.plan.tasks[edge.dependsOn]!;
    const producer = p.state.tasks[spec.id]!;
    const accessIssue = fileDeliveryHold(producer.delivery);
    return {
      accessIssue,
      id: spec.id,
      title: p.titles.get(spec.id)!,
      result: edge.result,
      availableAt: producer.availableAt,
      accepted: producer.state === "accepted",
      submissionId: producer.state === "accepted" ? currentSubmission(producer)?.id ?? null : null,
      held: producer.state !== "accepted" || !producer.availableAt || !producer.delivery || paused(producer) || !!accessIssue,
    };
  });
}
export function taskReadiness(p: Pilot, key: string, work: Work, planning = pilotReadiness(effectivePlan(p))) {
  const edges = dependencies(p, key);
  const holds = [
    ...planning.holds,
    ...planning.tasks[key] ?? [],
    ...(work.pause ? [work.pause] : []),
    ...Object.values(work.rechecks ?? {}),
  ];
  const blockers = [...holds];
  for (const edge of edges) {
    if (edge.held) blockers.push(edge.accessIssue ?? edge.title + " must supply " + edge.result);
  }
  return { edges, holds, blockers };
}

export function currentState(work: Work, holds: readonly string[]): string {
  if (paused(work)) return "paused";
  if (holds.length) return "blocked";
  return work.state;
}
export interface QuestionRecipient {
  kind: "owner" | "lead";
  name: string;
}

export function questionRecipient(pilot: Pilot | null, taskId: string | null, ordinaryOwner: string | null = null): QuestionRecipient {
  let owner = ordinaryOwner;
  if (pilot) {
    const worker = taskId ? pilot.state.tasks[taskId]?.worker : null;
    owner = worker?.name ?? null;
    // A self-assignment uses the lead role. After transfer, accepted work
    // retains its historical owner but that owner no longer holds this role.
    if (worker?.hash === "" && worker.name !== pilot.row.lead_name) owner = null;
  }
  return owner ? { kind: "owner", name: owner } : { kind: "lead", name: "lead" };
}

type SubtaskVerification = { actor: string; text: string; at: number };

function subtaskVerifications(history: Workflow["history"]) {
  const byTask = new Map<string, Record<string, SubtaskVerification>>();
  for (const event of history) {
    if (event.action !== "verified subtask" || !event.task) continue;
    const split = event.detail.indexOf(" ");
    if (split <= 0) continue;
    const proofs = byTask.get(event.task) ?? Object.create(null) as Record<string, SubtaskVerification>;
    proofs[event.detail.slice(0, split)] = { actor: event.actor, text: event.detail.slice(split + 1), at: event.at };
    byTask.set(event.task, proofs);
  }
  return byTask;
}

export function reviewStatus(spec: PilotTaskPlan, work: Work) {
  const review = work.review;
  const current = review && review.submissionId === currentSubmission(work)?.id && review.decision;
  return {
    required: spec.independentReview,
    reviewer: work.reviewer?.name ?? null,
    decision: current || null,
    ...(current ? { actor: review.actor, criterion: review.criterion ?? null, reason: review.proof } : {}),
  };
}

export interface PilotOverview {
  epicId: string;
  title: string;
  presentBehavior: string;
  goal: string;
  constraints: readonly string[];
  readiness: ReturnType<typeof pilotReadiness>;
  questions: PilotPlan["questions"];
  decisions: readonly string[];
  criteria: readonly Criterion[];
  version: number;
  closure?: { at: number | null; verifiedBy: string; observed: string; revision: string; proof: Record<string, string> | null };
  tasks: {
    id: string;
    title: string;
    outcome: string;
    state: string;
    manualStatus?: string;
    workflowState?: string;
    revision: number;
    updatedAt?: number;
    publicReplyCount?: number;
    reopenReason?: string;
    recheckIds?: string[];
    criteria: readonly Criterion[];
    blockers: string[];
    holds: string[];
    worker: string | null;
    questionRecipient: QuestionRecipient;
    dependencies: {
      id: string;
      title: string;
      result: string;
      availableAt: string | null;
      accessIssue: string | null;
      accepted: boolean;
      held: boolean;
    }[];
    submission: ReturnType<typeof publicSubmission>;
    previousSubmission: ReturnType<typeof publicSubmission>;
    review: ReturnType<typeof reviewStatus>;
    submissionNumber: number;
    criteriaRevision: number;
    submissionVerdict: Verdict | null;
    feedbackHistory: { submissionNumber: number | null; actor: string; criterion: string | null; reason: string }[];
    subtaskVerifications: Record<string, SubtaskVerification>;
    feedback: string[];
  }[];
}
export function readPilotOverview(db: Database, epicId: string, includeHistory = false): PilotOverview | null {
  return db.transaction(() => {
    const p = loadPilot(db, epicId);
    if (!p) return null;
    const overview = buildPilotOverview(p);
    if (includeHistory) addPublicHistory(overview, p);
    return overview;
  })();
}

export function boardPilotState(task: PilotOverview["tasks"][number]): string {
  if (task.state === "active") return "in_progress";
  if (task.state === "returned" && !task.manualStatus && task.reopenReason) return "reopened";
  return task.state;
}

// The same workflow transitions supersede manual decisions in current state and in history.
export const STATUS_TRANSITIONS = new Set([
  "assign", "self", "claim", "submit", "accept", "return", "reopen", "criteria", "plan changed", "removed",
  "paused", "prerequisite reopened", "continue", "inherited assignment",
]);

export const PUBLIC_TASK_ACTIONS = new Set([
  ...STATUS_TRANSITIONS, "manual status", "reviewer", "review", "verified subtask", "delivered",
]);

// Keep role messages and access receipts out of the board, including its change timestamps.
function addPublicHistory(overview: PilotOverview, { plan, state }: Pilot): void {
  const tasks = new Map(overview.tasks.map(task => [task.id, task]));
  for (const [key, spec] of Object.entries(plan.tasks)) {
    const task = tasks.get(spec.id)!;

    // Historical findings belong to the selected task's review rounds only.
    task.feedbackHistory = [];
    task.feedback = [];
    if (!task.submission) task.submissionVerdict = null;
    const visible = task.submission ?? task.previousSubmission;
    if (visible) {
      delete visible.external;
      const files = state.tasks[task.id]?.submissions.at(-1)?.files ?? [];
      const label = (ref: string) => files.some(file => file.ref === ref) ? "[local file]" : ref;
      visible.artifact = label(visible.artifact);
      visible.evidence = Object.fromEntries(Object.entries(visible.evidence).map(([id, ref]) => [id, label(ref)]));
    }
    if (task.state === "paused") {
      const { pause, rechecks } = state.tasks[task.id]!;
      task.holds = pause ? [pause] : [];
      task.recheckIds = [];
      for (const [id, instruction] of Object.entries(rechecks ?? {})) {
        if (task.dependencies.some(edge => edge.id === id)) task.recheckIds.push(id);
        else task.holds.push(instruction);
      }
      task.holds.push(...overview.readiness.holds, ...overview.readiness.tasks[key] ?? []);
    }
    if (task.manualStatus) {
      task.workflowState = task.state;
      task.state = task.manualStatus;
    }
    for (const edge of task.dependencies) {
      const delivery = state.tasks[edge.id]?.delivery;
      if (edge.availableAt && delivery?.kind === "file") edge.availableAt = "[local file]";
    }
  }
  for (const event of state.history) {
    const task = event.task && tasks.get(event.task);
    if (!task || !PUBLIC_TASK_ACTIONS.has(event.action)) continue;
    task.updatedAt = event.at;
    if (["reopen", "criteria", "plan changed"].includes(event.action)) task.reopenReason = event.detail;
    if (event.action === "submit" || event.action === "return") delete task.reopenReason;
  }
  // Steering replies live in the pilot log, separately from ordinary board replies.
  for (const message of state.messages) {
    if (message.kind !== "instruction" || message.sender !== "board user" || message.to !== "lead" ||
      !message.from.startsWith("human/") || !message.answer || !message.answeredBy) continue;
    const task = tasks.get(message.from.slice("human/".length));
    if (!task) continue;
    task.publicReplyCount = (task.publicReplyCount ?? 0) + 1;
    task.updatedAt = Math.max(task.updatedAt ?? 0, message.answeredAt ?? 0);
  }
  if (state.closure) {
    const { verifiedBy, observed, revision, snapshots } = state.closure;
    const label = (ref: string) => Object.hasOwn(snapshots ?? {}, ref) ? "[local file]" : ref;
    overview.closure = { verifiedBy, observed, revision: label(revision),
      proof: state.featureProof && Object.fromEntries(Object.entries(state.featureProof).map(([id, ref]) => [id, label(ref)])),
      at: state.history.findLast(event => event.action === "close")?.at ?? null };
  }
}

export function buildPilotOverview(p: Pilot): PilotOverview {
  const plan = effectivePlan(p);
  const planning = pilotReadiness(plan);
  const verifications = subtaskVerifications(p.state.history);
  return {
    epicId: p.row.epic_id,
    title: p.row.title,
    presentBehavior: p.plan.presentBehavior,
    goal: p.plan.outcome,
    constraints: p.plan.constraints,
    readiness: planning,
    questions: plan.questions,
    decisions: [...p.plan.decisions, ...Object.values(p.state.answers)],
    criteria: p.plan.criteria,
    version: p.row.version,
    tasks: Object.entries(plan.tasks).map(([key, spec]) => {
      const work = p.state.tasks[spec.id]!;
      const { edges, holds, blockers } = taskReadiness(p, key, work, planning);
      const current = currentSubmission(work);
      const last = work.submissions.at(-1) ?? null;
      const numbers = new Map(work.submissions.map((submission, i) => [submission.id, i + 1]));
      return {
        id: spec.id,
        title: p.titles.get(spec.id)!,
        outcome: spec.outcome,
        state: currentState(work, blockers),
        ...(work.manualStatus && { manualStatus: work.manualStatus }),
        revision: work.revision,
        criteria: spec.criteria,
        blockers,
        holds,
        worker: work.worker?.name ?? null,
        questionRecipient: questionRecipient(p, spec.id),
        dependencies: edges,
        review: reviewStatus(spec, work),
        submission: publicSubmission(current),
        previousSubmission: current ? null : publicSubmission(last),
        submissionNumber: work.submissions.length,
        criteriaRevision: spec.revision,
        submissionVerdict: work.verdicts.findLast(verdict => verdict.submissionId === last?.id) ?? null,
        feedbackHistory: work.verdicts.filter(verdict => verdict.decision === "return").map(verdict => ({
          submissionNumber: numbers.get(verdict.submissionId) ?? null, actor: verdict.actor,
          criterion: verdict.criterion, reason: verdict.reason,
        })),
        subtaskVerifications: verifications.get(spec.id) ?? {},
        feedback: work.verdicts.filter((v) => v.decision === "return").map((v) => v.criterion + ": " + v.reason),
      };
    }),
  };
}
export function briefFor(db: Database, p: Pilot, key: string, spec: PilotTaskPlan, work: Work) {
  const { edges, blockers: holds } = taskReadiness(p, key, work);
  const state = currentState(work, holds);
  const instructions = db.query<{ description: string }, [string]>(
    "SELECT description FROM tasks WHERE id=?",
  ).get(spec.id)?.description;
  const openSubtasks = db.query<{ id: string; title: string; description: string }, [string]>(
    "SELECT id,title,description FROM subtasks WHERE task_id=? AND status!='done' ORDER BY id",
  ).all(spec.id);
  const last = currentSubmission(work);
  const feedback = work.verdicts.findLast(v => v.submissionId === last?.id) ?? null;
  return {
    epicId: p.row.epic_id,
    archived: p.archived,
    ...(work.manualStatus && { manualStatus: work.manualStatus }),
    intent: p.plan.outcome,
    taskId: spec.id,
    title: p.titles.get(spec.id),
    outcome: spec.outcome,
    ...(instructions && instructions !== spec.outcome ? { instructions } : {}),
    constraints: p.plan.constraints,
    criteria: work.criteria ?? spec.criteria,
    sharedDecisions: p.plan.decisions,
    openSubtasks,
    decisions: p.plan.questions.flatMap((question, index) => {
      const answer = p.state.answers[index];
      return answer && (!question.tasks.length || question.tasks.includes(key))
        ? [{ question: question.text, answer }]
        : [];
    }),
    criteriaRevision: work.criteriaRevision,
    revision: work.revision,
    dependencies: edges,
    state,
    holds,
    worker: work.worker?.name ?? null,
    review: reviewStatus(spec, work),
    feedback,
    latestArtifact: last?.artifact ?? null,
    ...(last ? { submissionId: last.id } : {}),
    changes: p.state.history.filter((h) =>
      h.task === spec.id &&
      ["criteria", "plan changed", "prerequisite reopened", "continue", "reopen"].includes(h.action)
    ).slice(-2),
    references: {
      plan: "trekoon --toon epic show " + p.row.epic_id,
      history: "trekoon --toon pilot history " + p.row.epic_id + " --task " + spec.id,
      subtasks: "trekoon --toon task show " + spec.id + " --all",
    },
  };
}
export function readPilotBrief(db: Database, epicId: string, taskId: string) {
  return db.transaction(() => {
    const p = loadPilot(db, epicId);
    if (!p) return null;
    const { key, spec, work } = taskFor(p, taskId);
    return publicPilotData(briefFor(db, p, key, spec, work));
  })();
}
