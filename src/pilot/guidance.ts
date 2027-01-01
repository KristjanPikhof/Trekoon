import { assignmentHold } from "./state";
import type { PilotTaskPlan } from "../planning/pilot-plan";
import { type Criterion, requiresCommits } from "./submission";
import type { PilotRole } from "./role";
import type { briefFor, Pilot, PilotOverview } from "./workflow";

export function orientation(role: PilotRole | null, epicId: string, taskId?: string) {
  const scoped = role?.epicId === epicId && (!taskId || role.kind === "lead" || role.taskId === taskId);
  const scope = scoped && role.kind === "lead" && taskId ? " --task " + taskId : "";
  return scoped ? "trekoon --toon pilot resume " + epicId + scope : "trekoon --toon epic waves " + epicId;
}

function guide(p: Pilot, actor: string, task?: string) {
  return (action: string, reason: string, expected: string, inputs: string[] = [], args = "") => {
    const scope = task ? " --task " + task : "";
    const summary = ["claim", "brief", "resume"].includes(action) ? " --summary" : "";
    const command = ["wait", "complete"].includes(action) ? null
      : "trekoon --toon pilot " + action + " " + p.row.epic_id + scope + args + summary;
    return { action, actor, reason, command, inputs, expected };
  };
}

export function taskGuide(p: Pilot, who: PilotRole, brief: ReturnType<typeof briefFor>, blockers: string[] = []) {
  const { taskId, state, review, worker, submissionId } = brief;
  const work = p.state.tasks[taskId]!;
  const lead = p.row.lead_name!;
  const act = guide(p, who.name, taskId);
  const wait = (owner: string, reason: string) => guide(p, owner)("wait", reason, "Resume when the owner responds.");
  const ref = " --ref " + submissionId;
  const hold = assignmentHold(p.archived, brief.manualStatus);
  if (hold && (p.archived || state !== "review")) return wait(lead, hold);
  if (state === "accepted") return guide(p, lead)("complete", "Task accepted.", "No further task work.");
  if (brief.holds.length) {
    if (who.kind === "lead") return guide(p, lead)("resume", brief.holds.join(" / "), "Inspect epic decisions and prerequisites.");
    return wait(lead, brief.holds.join(" / "));
  }
  if (state === "ready" && who.kind === "lead") return act("assign", "Ready for a worker.", "Worker can claim.", ["--name", "--role-out"]);
  if (who.kind === "reviewer") {
    if (state !== "review" || !submissionId) return wait(worker ?? lead, "Await a current submission.");
    if (review.decision) return wait(lead, "The lead must decide on the reviewed submission.");
    return act("review", "Check each criterion. Use approve or request-changes with --criterion <id>.",
      "A verdict on this submission.", ["--decision", "--text"], ref);
  }
  if (state === "review" && submissionId) {
    if (who.kind !== "lead") return wait(review.required && !review.decision ? review.reviewer ?? lead : lead, "Await review or correction.");
    if (review.decision === "request-changes") {
      return act("return", review.reason!, "Worker sees the correction.", ["--text"], ref + " --criterion " + review.criterion);
    }
    if (review.required && !review.decision) {
      return review.reviewer ? wait(review.reviewer, "Independent verdict pending for " + submissionId)
        : act("reviewer", "Independent review required.", "Reviewer can inspect this submission.", ["--name", "--role-out"]);
    }
    if (blockers.length) return act("return", blockers.join(" / "), "Worker can correct the evidence.", ["--criterion", "--text"], ref);
    return act("verify", 'Check this revision against every criterion. Fill each null with {"pass":"observed result"} or {"fix":"failure and correction"}.',
      "Any fix returns the task. Recheck every criterion after resubmission.", ["--file checks.json"], ref);
  }
  if (who.kind === "lead" && work.worker?.hash !== "") return wait(worker ?? lead, "Worker must claim or submit.");
  if (state === "assigned") return act("claim", "Read the assignment.", "Active task with criteria.");
  const step = brief.openSubtasks[0];
  if (step) return act("subtask", step.description, "Verification recorded.", ["--text"], " --ref " + step.id);
  const proof = brief.criteria.some(c => c.proofKind === "file") ? " Link saved output for file proof." : "";
  const check = brief.feedback?.decision === "return" ? "Fix all findings. Retest every criterion." : "Test every criterion.";
  return act("submit", check + " Compare actual output with expectations. Fill data.template, keeping criteriaRevision." + proof,
    "New submission ID.", ["--file submission.json"]);
}

export function leadGuide(p: Pilot, overview: PilotOverview, check: (spec: PilotTaskPlan) => string[]) {
  const lead = p.row.lead_name!;
  const act = guide(p, lead);
  const tasks = overview.tasks;
  if (p.row.status === "done") return act("complete", p.state.closure?.revision ?? "Historical closure.", "Stop.");
  if (p.archived) return act("wait", "Epic archived on the board.", "Restore it before starting work.");
  const inspect = tasks.find(t => t.state === "review" && (!t.review.required || t.review.decision || !t.review.reviewer));
  if (inspect) return guide(p, lead, inspect.id)("brief", "Inspect the submission and findings.", "See current evidence and blockers.");
  const available = tasks.filter(t => !assignmentHold(p.archived, t.manualStatus));
  const ready = available.find(t => t.state === "ready");
  if (ready) return guide(p, lead, ready.id)("assign", "No unmet prerequisites.", "Worker can claim.", ["--name", "--role-out"]);
  const own = available.find(t => ["assigned", "active", "returned"].includes(t.state) && p.state.tasks[t.id]!.worker?.hash === "");
  if (own) return guide(p, lead, own.id)("brief", "Resume your assignment.", "See the next check.");
  const index = p.plan.questions.findIndex((_, i) => !Object.hasOwn(p.state.answers, i));
  if (index >= 0) return act("resolve", p.plan.questions[index]!.text, "Decision recorded for affected tasks.", ["--text"], " --ref " + index);
  const question = p.state.messages.find(m => m.kind === "question" && m.to === "lead" && !m.answer);
  if (question) return act("answer", question.text, "Sender can read the reply.", ["--text"], " --ref " + question.id);
  for (const task of tasks) {
    const source = task.dependencies.find(d => d.held && d.accepted && (!d.availableAt || d.accessIssue));
    const producer = source && tasks.find(t => t.id === source.id);
    if (producer?.state === "accepted" && producer.submission) {
      return guide(p, lead, producer.id)("deliver", "Restore the exact accepted result for " + task.title,
        "Consumer can inspect the delivery.", ["--target"], " --ref " + producer.submission.id);
    }
    const work = p.state.tasks[task.id]!;
    const recheck = Object.keys(work.rechecks ?? {}).find(id => task.dependencies.some(d => d.id === id && !d.held));
    if (work.pause || recheck) return guide(p, lead, task.id)("continue", work.pause ?? work.rechecks![recheck!]!,
      "Record the resolution after verifying it.", ["--text"], work.pause ? "" : " --ref " + recheck);
  }
  if (tasks.length && tasks.every(t => t.state === "accepted")) {
    for (const spec of Object.values(p.plan.tasks)) {
      const issues = check(spec);
      if (issues.length) return guide(p, lead, spec.id)("reopen", issues.join(" / "),
        "Restore the proof first or reopen for a corrected submission.", ["--text"]);
    }
    const proof = overview.criteria.every(c => c.proofKind === "file")
      ? "Put fresh results in a separate file for proof."
      : "Record fresh results using the proof type for each criterion.";
    return act("close", "Rerun the whole feature after acceptance. Set revision to the implementation file path, full commit or verified run ID. " + proof,
      "Check the recorded revision and proof on resume.", ["--file proof.json"]);
  }
  const held = tasks.find(t => assignmentHold(p.archived, t.manualStatus) && t.state !== "review");
  if (held) return act("wait", assignmentHold(p.archived, held.manualStatus)!, "Check the board decision.");
  const busy = tasks.find(t => ["assigned", "active", "returned", "review"].includes(t.state));
  if (busy) return guide(p, (busy.state === "review" ? busy.review.reviewer : busy.worker) ?? lead)(
    "wait", "Await " + (busy.state === "review" ? "independent review" : "worker submission"), "Check that the agent is running. Wake it if needed, then resume after the handoff.");
  return act("amend", overview.readiness.holds[0] ?? tasks.flatMap(t => t.holds)[0] ?? "Finish the draft.",
    "Review the updated plan.", ["--file plan.json", "--text"], " --ref " + overview.version);
}

export function actionDetails(cwd: string, guide: ReturnType<typeof taskGuide>,
  criteria: readonly Criterion[], revision: number, guided: boolean, brief?: ReturnType<typeof briefFor>) {
  const submit = guide.action === "submit" || guide.action === "subtask";
  const close = guide.action === "close";
  const verify = guide.action === "verify";
  const git = submit && requiresCommits(cwd);
  const fields = () => Object.fromEntries(criteria.map(c => [c.id, null]));
  const template = submit ? {
    criteriaRevision: revision, summary: null, artifact: null, evidence: fields(), gaps: [], ...(git ? { commits: [] } : {}),
  } : close ? { version: revision, revision: null, observed: null, proof: fields() }
    : verify ? { submissionId: brief?.submissionId, checks: fields() } : undefined;
  const details = template ? { template } : {};
  if (!guided) return details;

  const steps: string[] = [];
  if (brief) {
    if (brief.instructions) steps.push(brief.instructions);
    if (brief.feedback?.decision === "return") {
      steps.push("Open " + brief.latestArtifact + ". Reproduce " + brief.feedback.criterion + ". " + brief.feedback.reason);
    }
    for (const dep of brief.dependencies) steps.push("Check " + (dep.availableAt ?? "the missing input") + " against " + dep.result);
  }
  if (submit || close || guide.action === "review" || verify) {
    for (const c of criteria) steps.push("Check " + c.id + ". Expect " + c.outcome + " Inspect or record " + c.proof);
  }
  if (verify) {
    steps.push("Inspect the artifact and each evidence reference. Run targeted checks for unclear results.", guide.reason,
      "Keep submissionId. Save checks.json and run verify. If returned, wake the worker and check the new revision.");
    return { steps, ...details };
  }
  if (submit || close) {
    steps.push("Replace every null in " + (submit ? "submission.json" : "proof.json") +
      " with real results. If a check fails, correct it and repeat the check before continuing.");
    if (criteria.some(c => c.proofKind === "file")) steps.push("For file proof, save the output and enter its path, e.g. ./trace.json.");
    if (git) steps.push("List full implementation commits or explain the host restriction in commitException.");
    if (close) steps.push(guide.reason);
    steps.push("Run the indicated command with its file. Confirm " + guide.expected + " If stale, resume and compare revisions.");
    return { steps, ...details };
  }
  steps.push(guide.reason, guide.expected);
  if (guide.command) steps.push("Use only confirmed inputs. If an input is unknown, tell the lead which one is missing. Resume after any change.");
  return { steps };
}
