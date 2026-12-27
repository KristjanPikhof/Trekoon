import { basename, extname } from "node:path";

import type { Database } from "bun:sqlite";

import { DomainError } from "../domain/types";
import { type EvidenceFile, readEvidenceFile } from "../pilot/artifact-file";
import { currentSubmission } from "../pilot/state";
import { currentState, loadPilot, type Pilot, reviewStatus, taskReadiness } from "../pilot/workflow";
import { resolveStoragePaths } from "../storage/path";
import { pilotActivity } from "./conversation-activity";
import { publicBoardText } from "./public-text";

interface Evidence {
  label: string;
  status: "available" | "local-only" | "missing" | "reference" | "note";
  href: string | null;
}

function unavailable(): never {
  throw new DomainError({ code: "not_found", message: "This review or attachment is unavailable." });
}

function attachment(root: string, file: EvidenceFile) {
  const result = readEvidenceFile(root, file);
  if (result.status !== "available") return result;
  // A submitted role file or private log must not turn into a downloadable credential.
  const text = result.bytes.toString("utf8");
  if (publicBoardText(text) !== text || /\b[a-f\d]{64}\b/iu.test(text)) return { status: "local-only" } as const;
  return result;
}

function download(root: string, files: readonly EvidenceFile[], index: string): Response {
  const file = files[Number(index)];
  if (!file) return unavailable();
  const result = attachment(root, file);
  if (result.status !== "available") return unavailable();
  const ext = extname(file.ref).toLowerCase();
  const suffix = /^\.(?:png|jpe?g|webp|pdf|txt|log|md|json|csv|mp4)$/u.test(ext) ? ext : ".bin";
  return new Response(result.bytes, { headers: {
    "cache-control": "no-store",
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename="evidence-${index}${suffix}"`,
    "x-content-type-options": "nosniff",
    "content-security-policy": "sandbox; default-src 'none'",
  } });
}

// Files are located exclusively by the selected revision's persisted file list.
// No note, criterion, query parameter or client-supplied path triggers a disk lookup.
function references(root: string, base: string, files: readonly EvidenceFile[]) {
  const cache = new Map<string, Evidence>();
  return (ref: string): Evidence => {
    const saved = cache.get(ref);
    if (saved) return saved;
    const index = files.findIndex(file => file.ref === ref);
    if (index >= 0) {
      const { status } = attachment(root, files[index]!);
      const item = { status, label: status === "available" ? basename(ref) : "[local file]",
        href: status === "available" ? base + "/files/" + index : null };
      cache.set(ref, item);
      return item;
    }
    const label = publicBoardText(ref);
    if (/^(?:git:)?(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(ref) || /^https?:\/\//iu.test(ref)) {
      return { label, status: "reference", href: null };
    }
    if (/^(?:file:|\/|\.\.?\/|\.trekoon\/)/u.test(ref)) return { label: "[local file]", status: "local-only", href: null };
    return { label: label.replace(/^note:\s*/u, ""), status: "note", href: null };
  };
}

function taskReviews(p: Pilot, taskId: string, root: string, base: string, revision?: string, index?: string) {
  const selected = Object.entries(p.plan.tasks).find(([, task]) => task.id === taskId);
  if (!selected || !p.titles.has(taskId)) return unavailable();
  const [key, spec] = selected;
  const work = p.state.tasks[taskId]!;
  if (revision && index) {
    const submission = work.submissions.find(item => item.id === revision);
    const file = submission?.files?.[Number(index)];
    if (!submission || !file || (file.ref !== submission.artifact && !Object.values(submission.evidence).includes(file.ref))) {
      return unavailable();
    }
    return download(root, submission.files!, index);
  }
  const current = currentSubmission(work);
  const review = reviewStatus(spec, work);
  const events = Map.groupBy(pilotActivity(p).filter(event => event.taskId === taskId), event => event.submissionNumber);
  const criteria = work.criteria ?? spec.criteria;
  const verdicts = new Map(work.verdicts.map(v => [v.submissionId, v]));
  // Walk backwards so each return or reopening links to the first later acceptance of the same requirements.
  const accepted = new Map<number, number>();
  const rounds = work.submissions.toReversed().map((submission, i) => {
    const { id, criteriaRevision, author, summary, gaps, commits } = submission;
    const submissionNumber = work.submissions.length - i;
    const history = events.get(submissionNumber);
    const submitted = history?.find(e => e.status === "submit");
    const vote = history?.findLast(e => e.status === "review");
    const verdict = verdicts.get(id) ?? null;
    const requirements = submission.requirements ?? (criteriaRevision === work.criteriaRevision
      ? { criteria, independentReview: spec.independentReview } : null);
    const proof = references(root, base + "/" + id, submission.files ?? []);
    const reopen = verdict?.decision === "accept" && history?.find(e => e.status === "reopen");
    const resolvedBy = verdict?.decision === "return" || reopen ? accepted.get(criteriaRevision) ?? null : null;
    if (verdict?.decision === "accept") accepted.set(criteriaRevision, submissionNumber);
    // A replacement assignment can invalidate an earlier vote on the same submission.
    const decision = submission === current ? review.decision : vote?.decision ?? null;
    return {
      id, submissionNumber, criteriaRevision, criteria: requirements?.criteria ?? null,
      author, createdAt: submitted?.createdAt ?? null, summary, gaps, commits,
      artifact: proof(submission.artifact),
      evidence: Object.fromEntries(Object.entries(submission.evidence).map(([key, ref]) => [key, proof(ref)])),
      review: {
        required: requirements?.independentReview ?? null,
        reviewer: submission === current ? review.reviewer : vote?.actor ?? null,
        decision, actor: decision ? vote?.actor ?? review.actor ?? null : null,
        reason: decision ? vote?.reason ?? review.reason ?? null : null,
        criterion: decision ? vote?.criterion ?? (submission === current ? review.criterion : null) ?? null : null,
        at: decision ? vote?.createdAt ?? null : null,
      },
      // Lead verification already records each finding in checks. The stored
      // reason is a concatenation of those same checks.
      verdict: verdict?.checks ? { ...verdict, reason: null } : verdict,
      reopenedBy: reopen ? { actor: reopen.actor, at: reopen.createdAt, reason: reopen.reason } : null,
      resolvedBy,
    };
  });
  return { rounds: rounds.reverse(), criteria, currentSubmissionNumber: current ? work.submissions.length : null,
    review: { required: review.required, reviewer: review.reviewer, decision: review.decision },
    state: work.manualStatus ?? currentState(work, taskReadiness(p, key, work).blockers) };
}

function closureEvidence(p: Pilot, root: string, base: string, revision?: string, index?: string) {
  const { closure, featureProof } = p.state;
  if (p.row.status !== "done" || !closure) {
    if (revision) return unavailable();
    return { closure: null };
  }
  const refs = new Set([closure.revision, ...Object.values(featureProof ?? {})]);
  const files = Object.entries(closure.snapshots ?? {}).filter(([ref]) => refs.has(ref)).map(([ref, sha256]) => ({ ref, sha256 }));
  if (revision && index) {
    if (String(closure.version) !== revision) return unavailable();
    return download(root, files, index);
  }
  const evidence = references(root, base + "/" + closure.version, files);
  const revisionEvidence = closure.revision ? evidence(closure.revision) : null;
  return { closure: {
    at: p.state.history.findLast(event => event.action === "close")?.at ?? null,
    verifiedBy: closure.verifiedBy ?? null, observed: closure.observed ?? null,
    revision: revisionEvidence?.label ?? null, revisionEvidence,
    proof: featureProof && Object.fromEntries(Object.entries(featureProof).map(([id, ref]) => [id, evidence(ref)])),
  } };
}

export function readReviewEvidence(db: Database, cwd: string, url: URL):
  ReturnType<typeof taskReviews> | ReturnType<typeof closureEvidence> | null {
  const match = url.pathname.match(/^\/api\/epics\/([^/]+)\/(?:tasks\/([^/]+)\/reviews|closure)(?:\/([a-f0-9-]+)\/files\/(\d+))?$/u);
  if (!match) return null;
  if (url.search) return unavailable();
  const [, epicId, taskId, revision, index] = match;
  const p = db.transaction(() => loadPilot(db, epicId!))();
  if (!p) return unavailable();
  const root = resolveStoragePaths(cwd).worktreeRoot;
  return taskId ? taskReviews(p, taskId, root, url.pathname, revision, index)
    : closureEvidence(p, root, url.pathname, revision, index);
}
