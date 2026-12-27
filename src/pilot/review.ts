import { isDeepStrictEqual } from "node:util";
import type { Database } from "bun:sqlite";
import { isProofKind, type PilotTaskPlan, pilotReadiness, validCriterionId } from "../planning/pilot-plan";
import { DomainError } from "../domain/types";
import type { MutationService } from "../domain/mutation-service";
import { verifyConsumerAccess, verifyDelivery } from "./delivery";
import type { PilotArgs } from "./actions";
import { orientation } from "./guidance";
import { notifyAssignment } from "./messages";
import { note, resetForRevision } from "./record";
import type { PilotRole } from "./role";
import { type Work, currentSubmission, requireAssignee, requireLead } from "./state";
import {
  checkCommits,
  checkCoverage,
  checkSubmittedFiles,
  externalReceipt,
  type Criterion,
  type Submission,
  makeSubmission,
  leadChecks,
  requiredText,
  objectInput,
  proofMap,
  verifyReferences,
} from "./submission";
import { effectivePlan, type Pilot, taskFor, taskReadiness } from "./workflow";

export function acceptanceBlockers(db: Database, cwd: string, spec: PilotTaskPlan, work: Work, last: Submission) {
  const blockers: string[] = [];
  if (work.state === "accepted" && !work.verdicts.at(-1)?.checks) {
    blockers.push("Reopen this earlier acceptance and verify every criterion.");
  }
  for (const check of [
    () => checkCoverage(work.criteria ?? spec.criteria, last.evidence),
    () => checkCommits(cwd, last.commits),
    () => checkSubmittedFiles(cwd, last, work.criteria ?? spec.criteria),
  ]) {
    try { check(); } catch (error) {
      if (!(error instanceof Error)) throw error;
      blockers.push(error.message);
    }
  }
  for (const gap of last.gaps) blockers.push("Resolve the submitted gaps: " + gap);
  if (work.review?.submissionId === last.id && work.review.decision === "request-changes") {
    blockers.push("Return the requested changes for " + work.review.criterion + ".");
  } else if (spec.independentReview && (!work.reviewer || work.review?.submissionId !== last.id ||
    work.review.decision !== "approve" || work.review.assignment !== work.reviewer.id)) {
    blockers.push("Await independent review of this exact submission.");
  }
  const open = db.query<{ id: string; title: string }, [string]>(
    "SELECT id,title FROM subtasks WHERE task_id=? AND status!='done' ORDER BY id",
  ).all(spec.id);
  for (const child of open) blockers.push("Verify open subtask " + child.title + " [" + child.id + "].");
  return blockers;
}

function revisedCriteria(value: unknown): Criterion[] {
  if (!Array.isArray(value) || !value.length) throw Error("Supply a non-empty list of criteria.");
  const ids = new Set<string>();
  return value.map((entry) => {
    const c = objectInput(entry);
    const id = requiredText(c.id, "a criterion ID");
    if (!validCriterionId(id) || ids.has(id)) throw Error("Use a unique criterion ID. Avoid CLI flags like --help.");
    ids.add(id);
    if (c.proofKind !== undefined && !isProofKind(c.proofKind)) throw Error("Choose proofKind file, git, external or note.");
    return {
      id, outcome: requiredText(c.outcome, "an observable outcome"), proof: requiredText(c.proof, "expected proof"),
      ...(isProofKind(c.proofKind) ? { proofKind: c.proofKind } : {}),
    };
  });
}
function flagConsumers(p: Pilot, source: string, actor: string, visited = new Set<string>()): void {
  if (visited.has(source)) return;
  visited.add(source);
  for (const edge of p.plan.deliverables.filter((d) => d.dependsOn === source)) {
    const consumer = taskFor(p, edge.source);
    const producer = taskFor(p, source);
    delete consumer.work.disposition[producer.spec.id];
    if (consumer.work.state !== "ready") {
      const reason = "Recheck " + edge.result + " after " + p.titles.get(producer.spec.id) + " was reopened.";
      (consumer.work.rechecks ??= {})[producer.spec.id] = reason;
      consumer.work.revision++;
      notifyAssignment(p, actor, consumer.spec.id, "prerequisite", reason);
      note(p, actor, "prerequisite reopened", consumer.spec.id, reason, { relatedTaskId: producer.spec.id });
      flagConsumers(p, edge.source, actor, visited);
    }
  }
}
function reopenWork(p: Pilot, key: string, actor: string, mutations: MutationService): void {
  const { spec, work } = taskFor(p, key);
  if (work.state === "accepted") {
    if (p.row.status === "done") mutations.updateEpic(p.row.epic_id, { status: "in_progress" });
    flagConsumers(p, key, actor);
  }
  const last = currentSubmission(work);
  if (last) work.superseded = last.id;
  resetForRevision(mutations, spec.id, work, p.row.lead_name ?? actor);
  p.state.featureProof = null;
  delete p.state.closure;
}

/** Keep the lead's actual decision and evidence independent of the status shown on the board. */
export function setManualPilotStatus(p: Pilot, mutations: MutationService, id: string, actor: string,
  previousStatus: string, status: string): void {
  if (!["ready", "in_progress", "blocked", "review", "returned", "accepted", "reopened"].includes(status)) {
    throw new DomainError({ code: "invalid_input", message: "Choose a valid reviewed task status." });
  }
  const { key, work } = taskFor(p, id);
  if (work.state === "accepted" && status !== "accepted") {
    reopenWork(p, key, actor, mutations);
  } else {
    work.revision++;
  }
  work.manualStatus = status;
  note(p, actor, "manual status", id, status, { previousStatus });
}

export function reviewAction(
  p: Pilot,
  who: PilotRole,
  action: string,
  args: PilotArgs,
  mutations: MutationService,
  db: Database,
  cwd: string,
): Record<string, unknown> {
  if (action === "close") {
    requireLead(who);
    const previous = p.state.closure;
    const submits: Record<string, string> = Object.create(null);
    if (!p.state.featureProof) {
      const readiness = pilotReadiness(effectivePlan(p));
      if (readiness.holds.length) throw Error("Resolve the plan before closing: " + readiness.holds.join(" / "));
      for (const [key, spec] of Object.entries(p.plan.tasks)) {
        const work = p.state.tasks[spec.id]!;
        const last = currentSubmission(work);
        const { blockers: holds } = taskReadiness(p, key, work, readiness);
        if (!last || work.state !== "accepted" || holds.length || work.verdicts.at(-1)?.submissionId !== last.id ||
          work.verdicts.at(-1)?.decision !== "accept") {
          throw Error("Resolve and accept every promised result. Check " + key + ". " + holds.join(" / "));
        }
        const blockers = acceptanceBlockers(db, cwd, spec, work, last);
        if (blockers.length) throw Error(key + " cannot close. " + blockers.join(" / "));
        submits[key] = last.id;
      }
    }
    const input = objectInput(args.input);
    if (p.state.featureProof && !previous) throw Error("Already closed with historical proof. Resume to inspect it.");
    if (input.proof == null) {
      const fields = p.plan.criteria.map(c => "proof." + c.id).join(", ");
      throw Error("Supply version, revision, observed and " + fields +
        ". Get the template with trekoon --toon pilot resume " + p.row.epic_id + " --view guided.");
    }
    const proof = proofMap(input.proof, p.plan.criteria, "proof");
    checkCoverage(p.plan.criteria, proof);
    if (p.state.featureProof && previous) {
      if (previous.version !== input.version || previous.revision !== requiredText(input.revision, "revision") ||
        previous.observed !== requiredText(input.observed, "observed") || !isDeepStrictEqual({ ...p.state.featureProof }, { ...proof }) ||
        Object.entries(previous.external ?? {}).some(([ref, receipt]) =>
          !isDeepStrictEqual(receipt, externalReceipt(input.external, ref, "closure")))) {
        throw Error("Already closed with different or historical proof. Resume to inspect it.");
      }
      return { state: "accepted", proof, closure: previous, next: "complete" };
    }
    if (input.version !== p.row.version) throw Error("Refresh pilot resume and verify the current version before closing.");
    const revision = requiredText(input.revision, "revision of the integrated run");
    const observed = requiredText(input.observed, "observed results of the integrated run");
    const { files = [], external } = verifyReferences(cwd, p.plan.criteria, proof, input.external, { revision });
    if (!files.length && !external && !/^(?:git:)?(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(revision)) {
      throw Error("Pin the integrated run to a file, verified external reference or full Git revision.");
    }
    const closure = {
      version: p.row.version, revision, observed, verifiedBy: who.name, submissions: submits,
      snapshots: Object.fromEntries(files.map(file => [file.ref, file.sha256])),
      ...(external ? { external } : {}),
    };
    p.state.featureProof = proof;
    p.state.closure = closure;
    mutations.updateEpic(p.row.epic_id, { status: "done" });
    note(p, who.name, "close", null, "Verified the integrated feature at " + revision);
    return { state: "accepted", proof, closure, next: "complete" };
  }
  const { spec, key, work } = taskFor(p, args.task ?? who.taskId ?? undefined);
  const criteria = work.criteria ?? spec.criteria;
  const last = currentSubmission(work);
  if (action === "reopen" || action === "criteria") {
    requireLead(who);
    const reason = requiredText(args.text, "the reason for this change");
    reopenWork(p, key, who.name, mutations);
    if (action === "criteria") {
      work.criteria = revisedCriteria(args.input);
      work.criteriaRevision++;
    }
    notifyAssignment(p, who.name, spec.id, action, reason);
    note(p, who.name, action, spec.id, reason);
    return { task: spec.id, state: work.state, criteriaRevision: work.criteriaRevision, next: "resume" };
  }
  if (action === "continue") {
    requireLead(who);
    const reason = requiredText(args.text, "the lead's disposition");
    if (args.ref) {
      const source = taskFor(p, args.ref);
      if (!work.rechecks || !Object.hasOwn(work.rechecks, source.spec.id)) {
        throw Error("Choose a prerequisite awaiting recheck.");
      }
      if (source.work.state !== "accepted" || !source.work.delivery || taskReadiness(p, source.key, source.work).blockers.length) {
        throw Error("Accept and deliver " + source.key + " before recording the recheck.");
      }
      verifyConsumerAccess(cwd, source.work.delivery);
      delete work.rechecks[source.spec.id];
      work.disposition[source.spec.id] = reason;
      note(p, who.name, "continue", spec.id, source.spec.id + " " + reason);
    } else {
      if (!work.pause) throw Error("Choose the pending prerequisite with --ref, or resume to see current holds.");
      work.pause = null;
      note(p, who.name, "continue", spec.id, reason);
    }
    work.revision++;
    return { state: work.state, next: "resume" };
  }
  if (action === "deliver") {
    requireLead(who);
    if (work.state !== "accepted" || !last || args.ref !== last.id) {
      throw Error("Identify the currently accepted submission with --ref.");
    }
    checkCommits(cwd, last.commits);
    checkSubmittedFiles(cwd, last, criteria);
    const target = requiredText(args.target, "the consumer-accessible commit or fixture location");
    const delivery = verifyDelivery(cwd, target, last, args.input);
    if (work.delivery?.kind === "file" && (delivery.kind !== "file" || delivery.sha256 !== work.delivery.sha256)) {
      throw Error("Restore the accepted bytes or reopen this task for a new delivery.");
    }
    work.delivery = delivery;
    work.availableAt = target;
    work.revision++;
    note(p, who.name, "delivered", spec.id, work.availableAt);
    return { availableAt: work.availableAt, next: "resume" };
  }
  const { blockers: holds } = taskReadiness(p, key, work);
  if (holds.length) throw Error("Task is held: " + holds.join(" / "));
  if (action === "subtask" || action === "submit") {
    requireAssignee(who, spec.id, work, p.row.lead_name);
    if (!["active", "returned", ...(action === "submit" ? ["review"] : [])].includes(work.state)) {
      throw Error("Claim the assigned task before working on it.");
    }
    let next: string;
    if (action === "subtask") {
      const id = requiredText(args.ref, "a subtask ID");
      const child = db.query<{ status: string }, [string, string]>(
        "SELECT status FROM subtasks WHERE task_id=? AND id=?",
      ).get(spec.id, id);
      if (!child) throw Error("Choose an ordinary subtask from this assignment.");
      const evidence = requiredText(args.text, "the subtask verification");
      if (child.status === "done") return { id, state: "done" };
      if (child.status !== "in_progress") mutations.updateSubtask(id, { status: "in_progress" });
      mutations.updateSubtask(id, { status: "done" });
      note(p, who.name, "verified subtask", spec.id, id + " " + evidence);
      next = orientation(who, p.row.epic_id, spec.id);
    } else {
      const submitted = makeSubmission(cwd, args.input, criteria, work.criteriaRevision, work.worker!.id, who.name);
      // Later amendments can replace the criteria and the review requirement.
      submitted.requirements = { criteria, independentReview: spec.independentReview };
      work.submissions.push(submitted);
      work.state = "review";
      work.review = null;
      note(p, who.name, "submit", spec.id, submitted.id);
      if (who.kind === "lead") next = orientation(who, p.row.epic_id, spec.id);
      else next = spec.independentReview ? "await independent review" : "await lead review";
    }
    work.revision++;
    return {
      task: spec.id,
      state: work.state,
      ...(action === "submit" ? { submission: work.submissions.at(-1)!.id } : {}),
      next,
    };
  }
  if (action !== "review") requireLead(who);
  if (
    !last || last.id !== args.ref || last.criteriaRevision !== work.criteriaRevision ||
    last.assignment !== work.worker?.id
  ) {
    throw new DomainError({
      code: "precondition_failed",
      message: "Submission is stale. Inspect the current submission: " + (last?.id ?? "none"),
      details: {
        currentSubmission: last?.id ?? null,
        next: "trekoon --toon pilot brief " + p.row.epic_id + " --task " + spec.id,
      },
    });
  }
  const deciding = action === "verify" || action === "accept";
  if (deciding && args.input === undefined) {
    const blockers = acceptanceBlockers(db, cwd, spec, work, last);
    if (blockers.length) throw Error(blockers.join(" / "));
    throw Error("Use --file checks.json. Fill the lead brief template for every criterion before accepting.");
  }
  const verified = deciding ? leadChecks(args.input, last.id, criteria) : null;
  let criterion = args.criterion;
  let text = args.text;
  if (verified) {
    const { checks, fixes } = verified;
    if (action === "accept" && fixes.length) throw Error("Checks require corrections. Use pilot verify to return them.");
    action = fixes.length ? "return" : "accept";
    criterion = fixes[0];
    text = (fixes.length ? fixes : Object.keys(checks)).map(id => {
      const result = checks[id]!;
      return id + ": " + ("fix" in result ? result.fix : result.pass);
    }).join("\n");
  }
  if (action === "accept" && work.state === "accepted") {
    if (verified && !isDeepStrictEqual({ ...verified.checks }, work.verdicts.at(-1)?.checks)) {
      throw Error("Already accepted with different checks. Reopen to review again.");
    }
    return { state: "accepted", submission: last.id, next: "resume" };
  }
  if (work.state !== "review") throw Error("This submission is no longer awaiting review.");
  const reason = requiredText(text, "the review finding");
  if (action === "review") {
    if (who.kind !== "reviewer" || who.taskId !== spec.id || who.name === last.author) {
      throw Error("This review requires the assigned independent reviewer.");
    }
    const decision = args.decision;
    if (decision !== "approve" && decision !== "request-changes") {
      throw Error("Use --decision approve or --decision request-changes --criterion <id> with --text.");
    }
    if (decision === "request-changes" && !criteria.some((c) => c.id === args.criterion)) {
      throw Error("Name the unmet criterion with --criterion.");
    }
    if (work.review?.submissionId === last.id && work.review.decision) {
      throw Error("This submission already has a decision. Return it for a new revision.");
    }
    work.review = {
      submissionId: last.id, actor: who.name, assignment: work.reviewer!.id, proof: reason, decision,
      ...(decision === "request-changes" ? { criterion: args.criterion! } : {}),
    };
  } else if (action === "return" || action === "accept") {
    if (action === "return") {
      if (!criteria.some((c) => c.id === criterion)) throw Error("Name the unmet criterion with --criterion.");
      work.state = "returned";
    } else {
      const blockers = acceptanceBlockers(db, cwd, spec, work, last);
      if (blockers.length) throw Error(blockers.join(" / "));
      mutations.updateTask(spec.id, { status: "done" });
      work.state = "accepted";
      if (args.target) work.delivery = verifyDelivery(cwd, args.target, last, args.input);
      work.availableAt = args.target ?? null;
    }
    work.verdicts.push({
      submissionId: last.id,
      actor: who.name,
      decision: action,
      criterion: criterion ?? null,
      ...(verified ? { checks: verified.checks } : {}),
      reason,
      at: Date.now(),
    });
  } else throw Error("Unknown pilot action.");
  work.revision++;
  if (action === "return") notifyAssignment(p, who.name, spec.id, "return", verified ? reason : criterion + ": " + reason);
  const finding = action === "review" ? [args.decision, work.review?.criterion, reason].filter(Boolean).join(" ") : reason;
  note(p, who.name, action, spec.id, last.id + " " + finding);
  return {
    state: work.state,
    submission: last.id,
    ...(action === "return" && work.worker?.hash ? {
      worker: work.worker.name, handoff: "Wake the worker to resume, fix the findings, retest and resubmit.",
    } : {}),
    next: action === "return" ? "resubmit" : action === "review" ? "lead review" : "resume",
  };
}
