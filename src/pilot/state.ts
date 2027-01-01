import { randomUUID } from "node:crypto";
import { DomainError, type ValidStatus } from "../domain/types";
import { fingerprint, type PilotRole } from "./role";
import type { Criterion, Submission, Verdict } from "./submission";

export interface Assignment {
  id: string;
  name: string;
  hash: string;
}

// Reviewed choices and their ordinary board count buckets. The workflow retains its own state.
export const MANUAL_TASK_STATUSES: ReadonlyMap<string, ValidStatus> = new Map([
  ["ready", "todo"],
  ["in_progress", "in_progress"],
  ["blocked", "blocked"],
  ["review", "in_progress"],
  ["returned", "in_progress"],
  ["accepted", "done"],
  ["reopened", "in_progress"],
]);

export function assignmentHold(archived: boolean, manualStatus?: string): string | null {
  if (archived) return "Epic is archived. Restore it with pilot amend --unarchive before starting work.";
  if (manualStatus === "accepted" || manualStatus === "blocked" || manualStatus === "review") {
    return `Task marked ${manualStatus} on the board. Check its status before assigning work.`;
  }
  return null;
}

export interface Work {
  /** A board decision never satisfies the lead's review requirements. */
  manualStatus?: string;
  state: "ready" | "assigned" | "active" | "review" | "returned" | "accepted";
  revision: number;
  criteriaRevision: number;
  criteria?: Criterion[];
  worker: Assignment | null;
  reviewer: Assignment | null;
  review: {
    submissionId: string;
    actor: string;
    proof: string;
    // Older reviews contain only free text and need a new verdict.
    assignment?: string;
    decision?: "approve" | "request-changes";
    criterion?: string;
  } | null;
  superseded?: string;
  submissions: Submission[];
  verdicts: Verdict[];
  pause: string | null;
  /** Changed prerequisite IDs remain pending even after the producer resubmits. */
  rechecks?: Record<string, string>;
  disposition: Record<string, string>;
  availableAt: string | null;
  delivery?: import("./delivery").Delivery;
}

export interface Message {
  id: string;
  sender: string;
  from: string;
  to: string;
  kind: "question" | "instruction" | "handoff";
  text: string;
  answer: string | null;
  answeredBy: string | null;
  answeredAt?: number;
  readBy: string[];
  requestId: string;
  at: number;
}

export interface Workflow {
  requests?: Record<string, { signature: string; result: Record<string, unknown> }>;
  planHistory?: {
    at: number; actor: string; reason: string; plan: import("../planning/pilot-plan").PilotPlan;
    answers?: Record<string, string>;
    featureProof?: Record<string, string>; closure?: Workflow["closure"];
  }[];
  tasks: Record<string, Work>;
  messages: Message[];
  history: { actor: string; action: string; task: string | null; detail: string; at: number; relatedTaskId?: string; messageId?: string; previousStatus?: string }[];
  answers: Record<string, string>;
  featureProof: Record<string, string> | null;
  closure?: {
    version: number;
    revision: string;
    observed: string;
    verifiedBy: string;
    submissions: Record<string, string>;
    snapshots: Record<string, string>;
    external?: Submission["external"];
  };
}

export function newWorkflow(): Workflow {
  return { tasks: {}, messages: [], history: [], answers: {}, featureProof: null };
}

export function emptyWork(): Work {
  return {
    state: "ready",
    revision: 1,
    criteriaRevision: 1,
    worker: null,
    reviewer: null,
    review: null,
    submissions: [],
    verdicts: [],
    pause: null,
    disposition: {},
    availableAt: null,
  };
}

export function currentSubmission(work: Work): Submission | null {
  const last = work.submissions.at(-1);
  return last && last.id !== work.superseded && last.assignment === work.worker?.id && last.criteriaRevision === work.criteriaRevision
    ? last
    : null;
}

export function assign(name: string, hash: string): Assignment {
  return { id: randomUUID(), name, hash };
}

export function requireActor(
  epic: string,
  role: PilotRole | null,
  leadHash: string | null,
  leadName: string | null,
  state: Workflow,
) {
  if (role?.epicId === epic) {
    const hash = fingerprint(role.secret);
    if (role.kind === "lead" && leadHash === hash && leadName === role.name && role.taskId === null) return role;
    if (role.taskId && role.kind !== "lead") {
      const grant = state.tasks[role.taskId]?.[role.kind];
      if (grant && grant.hash === hash && grant.name === role.name) return role;
    }
  }
  throw new DomainError({
    code: "permission_denied",
    message:
      "Role is missing, revoked, or for another assignment. Point TREKOON_ROLE_FILE to your current role file and run pilot resume.",
  });
}

export function requireLead(role: PilotRole): void {
  if (role.kind !== "lead") {
    throw new DomainError({ code: "permission_denied", message: "This action needs the current epic lead." });
  }
}

export function requireAssignee(role: PilotRole, task: string, work: Work, leadName: string | null): void {
  if (role.kind === "worker" && role.taskId === task) return;
  if (role.kind === "lead" && work.worker?.name === leadName && work.worker.hash === "") return;
  throw new DomainError({
    code: "permission_denied",
    message: "Use the role issued to the current assignee of this task.",
  });
}
