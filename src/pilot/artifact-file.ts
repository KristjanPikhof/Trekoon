import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface FileSnapshot {
  path: string;
  sha256: string;
  stamp?: string;
}
function fileStamp(stat: BigIntStats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/");
}

export function snapshotFile(path: string): FileSnapshot {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw Error("Choose a regular artifact file.");
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(65536);
    for (let n = readSync(fd, buffer); n; n = readSync(fd, buffer)) hash.update(buffer.subarray(0, n));
    const stamp = fileStamp(stat);
    if (stamp !== fileStamp(fstatSync(fd, { bigint: true }))) throw Error("The file changed while it was read.");
    return { path, sha256: hash.digest("hex"), stamp };
  } finally {
    closeSync(fd);
  }
}

export type SubmittedFile = FileSnapshot & { ref: string };

export function filePath(cwd: string, ref: string): string {
  return ref.startsWith("file:") ? fileURLToPath(ref) : resolve(cwd, ref);
}

export function looksLikeFile(cwd: string, ref: string): boolean {
  return ref.startsWith("file:") || isAbsolute(ref) || ref.startsWith("./") || ref.startsWith("../") ||
    /^\S+(?:\/\S+|\.[\w-]+)$/.test(ref) || existsSync(resolve(cwd, ref));
}

export function matchesSnapshot(file: FileSnapshot): boolean {
  try {
    return file.stamp === fileStamp(statSync(file.path, { bigint: true })) ||
      snapshotFile(file.path).sha256 === file.sha256;
  } catch {
    return false;
  }
}

export type EvidenceFile = Pick<SubmittedFile, "ref" | "sha256"> & { path?: string };

function evidenceRef(ref: string): string | null {
  const relative = ref.replace(/^\.\//u, "");
  if (!relative.startsWith(".trekoon/evidence/") || /[\\\x00-\x1f]/u.test(relative)) return null;
  const parts = relative.split("/").slice(2);
  return parts.every(part => part && !part.startsWith(".")) ? relative : null;
}

// Only persisted submission/closure records reach this reader. Validate the very
// bytes sent to the browser, even when the file stamp has not changed.
export function readEvidenceFile(root: string, file: EvidenceFile):
  { status: "available"; bytes: Buffer<ArrayBuffer> } | { status: "local-only" | "missing" } {
  const ref = evidenceRef(file.ref);
  if (!ref) return { status: "local-only" };
  try {
    const workspace = realpathSync(root);
    // macOS may open the same workspace through /var and /private/var.
    // Resolve only the recorded root. The full relative evidence path must match exactly.
    if (file.path !== undefined && (!isAbsolute(file.path) || !file.path.endsWith(sep + ref) ||
      realpathSync(file.path.slice(0, -ref.length)) !== workspace)) return { status: "local-only" };
    const path = resolve(workspace, ref);
    // Disallow symlinks in every component, including the evidence directory.
    if (realpathSync(path) !== path) return { status: "local-only" };
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024) return { status: "local-only" };
      const bytes = Buffer.alloc(stat.size);
      for (let offset = 0; offset < bytes.length;) {
        const n = readSync(fd, bytes, offset, bytes.length - offset, null);
        if (!n) return { status: "missing" };
        offset += n;
      }
      if (fstatSync(fd).size !== bytes.length || createHash("sha256").update(bytes).digest("hex") !== file.sha256) {
        return { status: "missing" };
      }
      return { status: "available", bytes };
    } finally { closeSync(fd); }
  } catch {
    // All filesystem errors map to one public result, without leaking a local path.
    return { status: "missing" };
  }
}
