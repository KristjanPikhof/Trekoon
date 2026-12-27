import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import type { PilotCriterion as Criterion, ProofKind } from "../planning/pilot-plan";
import { filePath, looksLikeFile, matchesSnapshot, snapshotFile, type SubmittedFile } from "./artifact-file";

export type { Criterion };
type Receipts = Record<string, { revision: string; accessProof: string }>;

export interface Submission {
  id: string;
  assignment: string;
  criteriaRevision: number;
  requirements?: { criteria: readonly Criterion[]; independentReview: boolean };
  author: string;
  summary: string;
  evidence: Record<string, string>;
  artifact: string;
  commits: string[];
  gaps: string[];
  files?: SubmittedFile[];
  external?: Receipts;
}
export type LeadCheck = { pass: string } | { fix: string };

export interface Verdict {
  checks?: Record<string, LeadCheck>;
  submissionId: string;
  actor: string;
  decision: "return" | "accept";
  criterion: string | null;
  reason: string;
  at: number;
}
export function requiredText(value: unknown, label: string): string {
  if (!meaningful(value)) throw Error("Supply " + label + ".");
  return value.trim();
}

export function meaningful(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    !/^(?:tbd|todo|tbc|n\/a|\.\.\.|pending)[.!]?$/i.test(value.trim());
}

export function objectInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Expected a JSON object.");
  return value as Record<string, unknown>;
}

/** A lead decision covers one exact submission, including criteria that passed on a previous attempt. */
export function leadChecks(value: unknown, submissionId: string, criteria: readonly Criterion[]) {
  const input = objectInput(value);
  if (input.submissionId == null) throw Error("Copy submissionId from data.template in the current pilot brief.");
  if (input.submissionId !== submissionId) throw Error("Stale checks. Read the current submission and verify it again.");
  const entries = objectInput(input.checks);
  const checks: Record<string, LeadCheck> = Object.create(null);
  const fixes: string[] = [];
  if (!criteria.length) throw Error("Define acceptance criteria before verifying work.");
  for (const { id } of criteria) {
    const entry = Object.hasOwn(entries, id) ? entries[id] : null;
    const hint = "For checks." + id + ' supply {"pass":"observed result"} or {"fix":"failure and correction"}.';
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw Error(hint);
    const fields = Object.entries(entry);
    const [key, text] = fields[0] ?? [];
    if (fields.length !== 1 || (key !== "pass" && key !== "fix") || !meaningful(text)) throw Error(hint);
    checks[id] = key === "pass" ? { pass: text.trim() } : { fix: text.trim() };
    if (key === "fix") fixes.push(id);
  }
  for (const id of Object.keys(entries)) {
    if (!Object.hasOwn(checks, id)) throw Error("Unknown criterion in checks: " + id);
  }
  return { checks, fixes };
}

export function proofMap(value: unknown, criteria: readonly Criterion[], field = "evidence"): Record<string, string> {
  const evidence = objectInput(value);
  const result: Record<string, string> = Object.create(null);
  for (const [key, proof] of Object.entries(evidence)) {
    if (!criteria.some((c) => c.id === key) || !meaningful(proof)) {
      throw Error("Check " + field + "." + key + ". Supply a proof reference for a current criterion.");
    }
    result[key] = proof.trim();
  }
  return result;
}

function strings(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every(meaningful)) {
    throw Error(label + " must be a list of non-empty strings.");
  }
  return value;
}

export function checkCommits(cwd: string, commits: readonly string[]): void {
  for (const sha of commits) {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha)) {
      throw Error("Use the full Git commit ID for the submitted change.");
    }
    try {
      const type = execFileSync("git", ["-C", cwd, "cat-file", "-t", sha], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (type === "commit") continue;
    } catch { /* report a stable error without exposing local paths */ }
    throw Error("Submitted commit is unavailable in this checkout: " + sha);
  }
}

export function stableUrl(ref: string): URL {
  const url = URL.canParse(ref) ? new URL(ref) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error("Use a stable artifact URL without credentials or query tokens.");
  }
  return url;
}

function referenceKind(cwd: string, ref: string, expected?: ProofKind): ProofKind {
  if (ref.startsWith("note:")) return "note";
  if (ref.startsWith("git:") || /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(ref)) return "git";
  if (/^https?:/i.test(ref)) return "external";
  return expected === "file" || looksLikeFile(cwd, ref) ? "file" : "note";
}

export function externalReceipt(receipts: unknown, ref: string, label: string) {
  const receipt = objectInput(objectInput(receipts ?? {})[ref] ?? {});
  return {
    revision: requiredText(receipt.revision, "external revision for " + label),
    accessProof: requiredText(receipt.accessProof, "external accessProof for " + label),
  };
}

export function verifyReferences(
  cwd: string, criteria: readonly Criterion[], evidence: Record<string, string>, receipts: unknown,
  target: { artifact: string; saved?: SubmittedFile[] } | { revision: string },
) {
  const saved = "artifact" in target ? target.saved : undefined;
  const field = "artifact" in target ? "evidence" : "proof";
  const files: SubmittedFile[] = [];
  const external: Receipts = Object.create(null);
  function verify(label: string, ref: string, expected?: ProofKind) {
    const file = saved?.find(f => f.ref === ref);
    const kind = file ? "file" : referenceKind(cwd, ref, expected);
    const fileHelp = label + " requires file proof. Save the check output to a file and supply its path, e.g. ./trace.json.";
    if (expected && kind !== expected) throw Error(expected === "file" ? fileHelp : label + " requires " + expected + " proof.");
    if (kind === "note") {
      requiredText(ref.replace(/^note:/, ""), "an observation for " + label);
    } else if (kind === "git") {
      try { checkCommits(cwd, [ref.replace(/^git:/, "")]); }
      catch { throw Error("Supply an available full Git commit for " + label + "."); }
    } else if (kind === "external") {
      stableUrl(ref);
      external[ref] = externalReceipt(receipts, ref, label);
    } else if (saved) {
      if (!file || !matchesSnapshot(file)) {
        throw Error("Submitted evidence changed or disappeared for " + label + ". Restore it or resubmit.");
      }
    } else if (!files.some(f => f.ref === ref)) {
      try {
        files.push({ ref, ...snapshotFile(filePath(cwd, ref)) });
      } catch {
        if (expected === "file") throw Error(fileHelp);
        throw Error("Missing or unreadable file for " + label + ". Supply a readable regular file or use note: for an observation.");
      }
    }
  }
  for (const [id, ref] of Object.entries(evidence)) {
    verify(field + "." + id, ref, criteria.find(c => c.id === id)?.proofKind);
  }
  if ("artifact" in target) verify("artifact", target.artifact);
  else verify("revision", target.revision);
  return { ...(files.length ? { files } : {}), ...(Object.keys(external).length ? { external } : {}) };
}

export function requiresCommits(cwd: string): boolean {
  return spawnSync("git", ["-C", cwd, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" }).stdout?.trim() === "true";
}

export function makeSubmission(
  cwd: string,
  data: unknown,
  criteria: readonly Criterion[],
  revision: number,
  assignment: string,
  author: string,
): Submission {
  const input = objectInput(data);
  if (input.criteriaRevision == null) throw Error("Copy criteriaRevision from the current submission template.");
  if (input.criteriaRevision !== revision) throw Error("Criteria changed. Refresh your brief before submitting.");
  const artifact = requiredText(input.artifact, "artifact with the exact revision or snapshot");
  if (!meaningful(input.summary)) throw Error("Supply summary with the observed result.");
  const commits = strings(input.commits ?? [], "commits");
  if (requiresCommits(cwd) && !commits.length && !meaningful(input.commitException)) {
    throw Error("Supply the implementation commits, or explain the host's commit restriction in commitException.");
  }
  checkCommits(cwd, commits);
  const gaps = strings(input.gaps ?? [], "gaps");
  const evidence = proofMap(input.evidence, criteria);
  return {
    ...verifyReferences(cwd, criteria, evidence, input.external, { artifact }),
    id: randomUUID(),
    assignment,
    criteriaRevision: revision,
    author,
    artifact,
    summary: input.summary,
    evidence,
    commits,
    gaps,
    ...(meaningful(input.commitException) ? { commitException: input.commitException } : {}),
  };
}

export function checkCoverage(criteria: readonly Criterion[], evidence: Record<string, string>): void {
  const missing = criteria.filter((c) => !Object.hasOwn(evidence, c.id) || !meaningful(evidence[c.id]));
  if (!criteria.length || missing.length) {
    throw Error("Missing proof for " + (missing.map((c) => c.id).join(", ") || "feature criteria"));
  }
}

export function checkSubmittedFiles(cwd: string, submission: Submission, criteria: readonly Criterion[] = []): void {
  verifyReferences(cwd, criteria, submission.evidence, submission.external, {
    artifact: submission.artifact.trim(), saved: submission.files ?? [],
  });
}

export function publicSubmission(submission: Submission | null) {
  if (!submission) return null;
  const { files, requirements, ...result } = submission;
  return result;
}
