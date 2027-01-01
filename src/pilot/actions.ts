import type { Database } from "bun:sqlite";
import { boardInbox } from "../domain/conversation";
import { MutationService } from "../domain/mutation-service";
import { actionDetails, leadGuide, taskGuide } from "./guidance";
import { changePilot, note } from "./record";
import { verifyConsumerAccess } from "./delivery";
import { amendPlan } from "./amend";
import { acceptanceBlockers, reviewAction } from "./review";
import { fingerprint, issueRole, pilotInboxActor, type PilotRole } from "./role";
import { assign, assignmentHold, currentSubmission, requireActor, requireAssignee, requireLead } from "./state";
import { requiredText, publicSubmission } from "./submission";
import { inbox, reply, sendMessage } from "./messages";
import { briefFor, buildPilotOverview, loadPilot, type Pilot, taskFor, taskReadiness } from "./workflow";

export interface PilotArgs {
  role: PilotRole | null;
  task?: string;
  name?: string;
  roleOut?: string;
  text?: string;
  target?: string;
  ref?: string;
  criterion?: string;
  decision?: string;
  input?: unknown;
  expectIdeas?: string;
  unarchive?: boolean;
  preserveTasks?: boolean;
  requestId?: string;
  guided?: boolean;
  summary?: boolean;
  humanRecovery?: boolean;
}
function actor(p: Pilot, args: PilotArgs) {
  return requireActor(p.row.epic_id, args.role, p.row.lead_hash, p.row.lead_name, p.state);
}
function allowStart(p: Pilot, key: string, cwd: string, replacingWorker = false) {
  const { spec, work } = taskFor(p, key);
  const hold = assignmentHold(p.archived, work.manualStatus);
  if (hold) throw Error(hold);
  if (replacingWorker) return;
  const { blockers: holds } = taskReadiness(p, key, work);
  if (p.row.status === "done" || holds.length) throw Error("Task is held: " + (holds.join(" / ") || "epic closed"));
  for (const dependency of p.plan.deliverables.filter((d) => d.source === key)) {
    const producer = taskFor(p, dependency.dependsOn);
    if (producer.work.delivery) {
      verifyConsumerAccess(cwd, producer.work.delivery);
    }
  }
  return spec;
}
function getPilot(db: Database, id: string) {
  const p = loadPilot(db, id);
  if (!p) throw Error("Choose an enrolled epic ID.");
  return p;
}
function grant(db: Database, cwd: string, epicId: string, action: string, args: PilotArgs) {
  const name = requiredText(args.name, "--name");
  const kind = action === "reviewer" ? "reviewer" : action === "assign" ? "worker" : "lead";
  const taskId = kind === "lead" ? null : taskFor(getPilot(db, epicId), args.task).spec.id;
  return issueRole(
    requiredText(args.roleOut, "a new --role-out path outside Git"),
    { epicId, taskId, name, kind },
    (hash) =>
      changePilot(db, cwd, epicId, (p, mutations) => {
        if (action === "lead") {
          if (args.role || p.row.lead_hash) {
            throw Error("A lead is already assigned or this session is scoped. Resume or transfer the lead.");
          }
        } else if (action === "recover") {
          if (args.role || !args.humanRecovery) {
            throw Error("Local recovery needs explicit confirmation from the user.");
          }
        } else {
          requireLead(actor(p, args));
        }
        if (kind === "lead") {
          const previous = p.row.lead_name;
          if (previous && previous !== name) {
            for (const spec of Object.values(p.plan.tasks)) {
              const work = p.state.tasks[spec.id]!;
              if (work.reviewer?.name === name) {
                work.reviewer = null;
                if (work.review?.decision !== "request-changes") work.review = null;
                work.revision++;
              }
              if (work.worker?.hash !== "" || work.state === "accepted") continue;
              work.worker = assign(name, "");
              work.review = null;
              work.state = "assigned";
              work.disposition = {};
              work.revision++;
              mutations.updateTask(spec.id, { owner: name });
              note(p, name, "inherited assignment", spec.id, previous);
            }
          }
          p.row.lead_name = name;
          p.row.lead_hash = hash;
          note(p, previous ?? "local user", action, null, "Lead assigned to " + name);
          return { epicId, lead: name, next: "resume" };
        }
        const { key, spec, work } = taskFor(p, taskId!);
        if (work.state === "accepted" || p.row.status === "done") {
          throw Error("Reopen the task before assigning it again.");
        }
        if ((work[kind] || args.ref !== undefined) && args.ref !== String(work.revision)) {
          throw Error("Read pilot brief and pass its current task revision with --ref to replace this assignment.");
        }
        if (kind === "worker") {
          if (work.reviewer?.name === name) throw Error("Choose a worker independent of the assigned reviewer.");
          work.disposition = {};
          allowStart(p, key, cwd, !!work.worker);
          work.worker = assign(name, hash);
          work.state = "assigned";
          work.review = null;
          mutations.updateTask(spec.id, { owner: name });
        } else {
          if (work.worker?.name === name || p.row.lead_name === name) {
            throw Error("Choose an independent reviewer.");
          }
          work.reviewer = assign(name, hash);
          if (work.review?.decision !== "request-changes") work.review = null;
        }
        work.revision++;
        note(p, p.row.lead_name!, action, spec.id, name);
        return {
          epicId, task: spec.id, assignee: name, next: kind === "reviewer" ? "review" : "claim",
          handoff: kind === "reviewer" ? "Launch the reviewer with its role. Inspect this submission and record a decision."
            : "Launch the worker with its role. Claim this task, implement, test and submit the evidence.",
        };
      }),
  );
}

function taskReply(cwd: string, p: Pilot, who: PilotRole, brief: ReturnType<typeof briefFor>,
  blockers: string[] = [], guided = false) {
  const guidance = taskGuide(p, who, brief, blockers);
  // Only full replies need the older display labels. Guidance owns the decision.
  let next = guidance.action;
  if (next === "reviewer") next = "assign reviewer";
  if (next === "wait") {
    next = "await " + guidance.actor;
    if (who.kind === "lead" && brief.state === "review") next = "await independent review";
    if (who.kind === "reviewer" && !brief.holds.length) {
      next = brief.state === "review" ? "await lead review" : "await submission";
    }
  }
  return { ...brief, guidance, next, ...actionDetails(cwd, guidance, brief.criteria, brief.criteriaRevision, guided, brief) };
}

function readSession(db: Database, cwd: string, epicId: string, action: string, args: PilotArgs) {
  return db.transaction(() => {
    const p = getPilot(db, epicId);
    const who = actor(p, args);
    const ref = args.task ?? who.taskId ?? undefined;
    const selected = ref ? taskFor(p, ref) : null;
    if (who.kind !== "lead" && selected?.spec.id !== who.taskId) throw Error("Use your own assignment.");
    if (action === "history") {
      return {
        ...(!selected && who.kind === "lead" ? { planHistory: p.state.planHistory ?? [] } : {}),
        history: p.state.history.filter((h) => !selected || h.task === selected.spec.id),
        ...(selected
          ? { submissions: selected.work.submissions.map(publicSubmission), verdicts: selected.work.verdicts }
          : {}),
        next: "resume",
      };
    }
    const recipient = pilotInboxActor(who);
    const questions = recipient ? {
      boardInbox: boardInbox(db, epicId, selected ? { ...recipient, taskId: selected.spec.id } : recipient),
    } : {};
    if (selected) {
      const brief = briefFor(db, p, selected.key, selected.spec, selected.work);
      const last = currentSubmission(selected.work);
      const leadReview = who.kind === "lead" && brief.state === "review" && last;
      const blockers = leadReview ? acceptanceBlockers(db, cwd, selected.spec, selected.work, leadReview) : [];
      return {
        ...taskReply(cwd, p, who, brief, blockers, args.guided),
        ...questions,
        inbox: inbox(p, who),
        ...(who.kind === "reviewer" || leadReview ? { submission: publicSubmission(last) } : {}),
        ...(leadReview ? { acceptanceBlockers: blockers } : {}),
      };
    }
    if (action === "brief") throw Error("Choose a task for its brief.");
    const overview = buildPilotOverview(p);
    const guidance = leadGuide(p, overview, spec => {
      const work = p.state.tasks[spec.id]!;
      const last = currentSubmission(work);
      return last ? acceptanceBlockers(db, cwd, spec, work, last) : ["Missing accepted submission."];
    });
    return {
      epicId,
      archived: p.archived,
      goal: overview.goal,
      lead: p.row.lead_name,
      featureProof: p.state.featureProof,
      ...(p.state.closure ? { closure: p.state.closure } : {}),
      ...(!p.state.featureProof && overview.tasks.every(t => t.state === "accepted")
        ? { featureCriteria: overview.criteria } : {}),
      version: overview.version,
      plan: "trekoon --toon epic show " + epicId,
      returns: overview.tasks.flatMap(t =>
        t.submission && t.submissionVerdict?.decision === "return" && p.state.tasks[t.id]?.state === "returned"
          ? [{ task: t.id, assignee: t.worker, verdict: t.submissionVerdict, artifact: t.submission.artifact }]
          : []),
      pendingQuestions: p.state.messages.filter((m) => m.kind === "question" && !m.answer).map((m) => ({
        id: m.id,
        from: m.from,
        to: m.to,
        text: m.text,
      })),
      reviews: overview.tasks.filter((t) => t.state === "review").map((t) => ({
        id: t.id,
        title: t.title,
        submission: t.submission?.id,
        review: t.review,
      })),
      tasks: overview.tasks.map((t) => ({ id: t.id, title: t.title, state: t.state, ...(t.manualStatus && { manualStatus: t.manualStatus }), holds: t.blockers, ...(t.worker ? { worker: t.worker } : {}) })),
      questions: p.plan.questions.flatMap((q, i) =>
        Object.hasOwn(p.state.answers, i) ? [] : [{ ref: String(i), ...q }]
      ),
      decisions: [...p.plan.decisions, ...Object.values(p.state.answers)],
      recent: p.state.history.slice(-5),
      ...questions,
      inbox: inbox(p, who),
      readyKeys: Object.keys(p.plan.tasks).filter((_, i) => {
        const task = overview.tasks[i]!;
        return task.state === "ready" && !assignmentHold(p.archived, task.manualStatus);
      }),
      guidance,
      next: guidance.action,
      ...actionDetails(cwd, guidance, overview.criteria, overview.version, !!args.guided),
    };
  })();
}

export function runPilotAction(
  db: Database,
  cwd: string,
  epicId: string,
  action: string,
  args: PilotArgs,
): Record<string, unknown> {
  if (["lead", "transfer", "recover", "assign", "reviewer"].includes(action)) {
    return grant(db, cwd, epicId, action, args);
  }
  if (["resume", "brief", "history"].includes(action)) return readSession(db, cwd, epicId, action, args);
  return changePilot(db, cwd, epicId, (p, mutations) => {
    const who = actor(p, args);
    // Authorize before replay. Scope IDs to the grant so a replacement cannot inherit an old reply.
    const key = args.requestId !== undefined && ["submit", "review", "verify", "accept", "return"].includes(action)
      ? fingerprint(who.secret + requiredText(args.requestId, "--request-id")) : null;
    const signature = key ? fingerprint(JSON.stringify([
      action, args.task, args.ref, args.criterion, args.decision, args.text, args.target, args.input,
    ])) : "";
    const prior = key && p.state.requests?.[key];
    if (prior) {
      if (prior.signature !== signature) throw Error("This --request-id already identifies a different write.");
      return { ...prior.result, inbox: inbox(p, who) };
    }
    const result = perform(p, who, action, args, mutations, db, cwd);
    if (key) (p.state.requests ??= {})[key] = { signature, result };
    const recipient = action === "claim" ? pilotInboxActor(who) : null;
    return { ...result, inbox: inbox(p, who), ...(recipient ? { boardInbox: boardInbox(db, epicId, recipient) } : {}) };
  });
}
function perform(
  p: Pilot,
  who: PilotRole,
  action: string,
  args: PilotArgs,
  mutations: MutationService,
  db: Database,
  cwd: string,
): Record<string, unknown> {
  if (action === "amend") return amendPlan(db, p, who, args, mutations);
  if (action === "send") {
    return {
      message: sendMessage(
        p,
        who,
        args.target,
        args.criterion ?? "question",
        requiredText(args.text, "--text"),
        requiredText(args.requestId, "--request-id"),
      ),
      next: "resume",
    };
  }
  if (action === "answer" || action === "ack") {
    return reply(db, p, who, requiredText(args.ref, "--ref"), args.text ?? "", action === "ack");
  }
  if (action === "resolve") {
    requireLead(who);
    const index = requiredText(args.ref, "the planning question index");
    if (!/^(0|[1-9]\d*)$/.test(index) || !p.plan.questions[Number(index)]) {
      throw Error("Choose a planning question from resume.");
    }
    const answer = requiredText(args.text, "the decision");
    if (Object.hasOwn(p.state.answers, index)) {
      if (p.state.answers[index] === answer) return { decision: answer, next: "resume" };
      throw Error("The lead already resolved this question. Amend the agreed plan to record a changed decision.");
    }
    p.state.answers[index] = answer;
    note(p, who.name, "resolve", null, answer);
    return { decision: answer, next: "resume" };
  }
  if (action !== "self" && action !== "claim") return reviewAction(p, who, action, args, mutations, db, cwd);
  const { spec, key, work } = taskFor(p, args.task ?? who.taskId ?? undefined);
  const repeat = action === "claim" && (work.state === "active" || work.state === "returned");
  if (action === "self") {
    requireLead(who);
    allowStart(p, key, cwd);
    if (work.state !== "ready") throw Error("This task already has an assignment.");
    if (work.reviewer?.name === who.name) {
      throw Error("Choose an independent reviewer before assigning this task to yourself.");
    }
    work.worker = assign(who.name, "");
    work.state = "assigned";
    mutations.updateTask(spec.id, { owner: who.name });
  } else if (action === "claim") {
    requireAssignee(who, spec.id, work, p.row.lead_name);
    allowStart(p, key, cwd);
    if (!repeat) {
      if (work.state !== "assigned") throw Error("Resume to see the current review or assignment.");
      work.state = "active";
      mutations.updateTask(spec.id, { status: "in_progress" });
      if (p.row.status === "todo") mutations.updateEpic(p.row.epic_id, { status: "in_progress" });
    }
  }
  if (!repeat) {
    work.revision++;
    note(p, who.name, action, spec.id, work.worker?.name ?? "");
  }
  const brief = briefFor(db, p, key, spec, work);
  const result = taskReply(cwd, p, who, brief);
  if (action === "self" && args.summary) {
    return { taskId: spec.id, state: work.state, revision: work.revision, claimed: false, guidance: result.guidance, next: result.next };
  }
  return { ...result, claimed: action === "claim" && !repeat };
}
