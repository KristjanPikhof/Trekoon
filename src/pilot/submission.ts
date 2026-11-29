import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

import { matchesSnapshot, snapshotReferences, type SubmittedFile } from "./artifact-file";

export interface Criterion {
  id: string;
  outcome: string;
  proof: string;
}

export interface Submission {
  id: string;
  assignment: string;
  criteriaRevision: number;
  author: string;
  summary: string;
  evidence: Record<string, string>;
  artifact: string;
  commits: string[];
  gaps: string[];
  files?: SubmittedFile[];
}
export interface Verdict {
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

export function proofMap(value: unknown, criteria: readonly Criterion[]): Record<string, string> {
  const evidence = objectInput(value);
  const result: Record<string, string> = Object.create(null);
  for (const [key, proof] of Object.entries(evidence)) {
    if (!criteria.some((c) => c.id === key) || !meaningful(proof)) {
      throw Error("Supply a proof reference for a known criterion: " + key);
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

export function makeSubmission(
  cwd: string,
  data: unknown,
  criteria: readonly Criterion[],
  revision: number,
  assignment: string,
  author: string,
): Submission {
  const input = objectInput(data);
  if (input.criteriaRevision !== revision) throw Error("Criteria changed. Refresh your brief before submitting.");
  if (!meaningful(input.artifact) || !meaningful(input.summary)) {
    throw Error("Supply a summary and the exact artifact revision or snapshot.");
  }
  const commits = strings(input.commits ?? [], "commits");
  const inGit =
    spawnSync("git", ["-C", cwd, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" }).stdout?.trim() ===
      "true";
  if (inGit && !commits.length && !meaningful(input.commitException)) {
    throw Error("Supply the implementation commits, or explain the host's commit restriction in commitException.");
  }
  checkCommits(cwd, commits);
  const gaps = strings(input.gaps ?? [], "gaps");
  const evidence = proofMap(input.evidence, criteria);
  const files = snapshotReferences(cwd, [input.artifact, ...Object.values(evidence)]);
  return {
    ...(files.length ? { files } : {}),
    id: randomUUID(),
    assignment,
    criteriaRevision: revision,
    author,
    artifact: input.artifact,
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

export function checkSubmittedFiles(submission: Submission): void {
  for (const file of submission.files ?? []) {
    if (!matchesSnapshot(file)) {
      throw Error("Submitted evidence changed or disappeared. Ask the worker for a new submission: " + file.path);
    }
  }
}

export function publicSubmission(submission: Submission | null) {
  if (!submission) return null;
  const { files, ...result } = submission;
  return result;
}
