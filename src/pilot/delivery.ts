import { filePath, type FileSnapshot, matchesSnapshot, snapshotFile } from "./artifact-file";
import { checkCommits, meaningful, stableUrl, objectInput, type Submission } from "./submission";

export type Delivery =
  | ({ kind: "file" } & FileSnapshot)
  | { kind: "git"; commit: string }
  | { kind: "external"; url: string; revision: string; accessProof: string };

export function fileDeliveryHold(delivery: Delivery | undefined): string | null {
  if (delivery?.kind !== "file" || matchesSnapshot(delivery)) return null;
  return "The accepted dependency file is missing or changed. Ask the lead to publish the exact artifact again.";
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
    const url = stableUrl(target);
    if (!meaningful(receipt.accessProof) || receipt.revision !== submission.artifact) {
      throw Error("Supply the checked consumer access and exact artifact revision in --file.");
    }
    return { kind: "external", url: url.href, revision: submission.artifact, accessProof: receipt.accessProof };
  }
  let file: FileSnapshot;
  try {
    file = snapshotFile(filePath(cwd, target));
  } catch {
    throw Error(
      "The delivery file is unavailable. Supply a readable versioned artifact, a submitted Git commit or a verified external URL.",
    );
  }
  const original = submission.files?.find((f) => f.ref === submission.artifact);
  if (original && file.sha256 !== original.sha256) throw Error("Deliver an exact copy of the submitted artifact.");
  return { kind: "file", ...file };
}
export function verifyConsumerAccess(cwd: string, delivery: Delivery): void {
  if (delivery.kind === "git") checkCommits(cwd, [delivery.commit]);
  const hold = fileDeliveryHold(delivery);
  if (hold) throw Error(hold);
}
