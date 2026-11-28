import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { checkCommits, meaningful, objectInput, type Submission } from "./submission";

export type Delivery =
  | { kind: "file"; path: string; sha256: string; stamp?: string }
  | { kind: "git"; commit: string }
  | { kind: "external"; url: string; revision: string; accessProof: string };

function fileStamp(path: string): string {
  const stat = statSync(path, { bigint: true });
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
}

export function fileDeliveryHold(delivery: Delivery | undefined): string | null {
  if (delivery?.kind !== "file") return null;
  try {
    if (delivery.stamp === fileStamp(delivery.path) || fileDigest(delivery.path) === delivery.sha256) return null;
  } catch { /* a lost file holds the same consumer as a changed file */ }
  return "The accepted dependency file is missing or changed. Ask the lead to publish the exact artifact again.";
}

function fileDigest(path: string): string {
  const fd = openSync(path, "r");
  try {
    if (!fstatSync(fd).isFile()) throw Error("Choose a regular artifact file.");
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(65536);
    for (let n = readSync(fd, buffer); n; n = readSync(fd, buffer)) hash.update(buffer.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
export function verifyDelivery(cwd: string, target: string, submission: Submission, input: unknown): Delivery {
  const commit = target.replace(/^git:/, "");
  if (/^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(commit)) {
    if (!submission.commits.includes(commit)) throw Error("Choose a commit included in this submission.");
    checkCommits(cwd, [commit]);
    return { kind: "git", commit };
  }
  if (/^https?:\/\//i.test(target)) {
    const receipt = objectInput(input);
    const url = new URL(target);
    if (url.username || url.password || url.search) {
      throw Error("Use a stable artifact URL without credentials or query tokens.");
    }
    if (!meaningful(receipt.accessProof) || receipt.revision !== submission.artifact) {
      throw Error("Supply the checked consumer access and exact artifact revision in --file.");
    }
    return { kind: "external", url: url.href, revision: submission.artifact, accessProof: receipt.accessProof };
  }
  try {
    const path = realpathSync(resolve(cwd, target));
    const stamp = fileStamp(path);
    return { kind: "file", path, sha256: fileDigest(path), stamp };
  } catch {
    throw Error(
      "The delivery file is unavailable. Supply a readable versioned artifact, a submitted Git commit or a verified external URL.",
    );
  }
}
export function verifyConsumerAccess(cwd: string, delivery: Delivery): void {
  if (delivery.kind === "git") checkCommits(cwd, [delivery.commit]);
  if (delivery.kind === "file") {
    try {
      if (fileDigest(delivery.path) === delivery.sha256) return;
    } catch { /* identify the recovery action below */ }
    throw Error(
      "The accepted dependency file is missing or changed. Ask the lead to publish the exact artifact again.",
    );
  }
}
