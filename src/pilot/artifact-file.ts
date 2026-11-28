import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readSync,
  statSync,
} from "node:fs";
import { isAbsolute, resolve } from "node:path";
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

export function snapshotReferences(cwd: string, refs: string[]): SubmittedFile[] {
  const files: SubmittedFile[] = [];
  for (const ref of new Set(refs)) {
    let path: string;
    if (ref.startsWith("file:")) path = fileURLToPath(ref);
    else if (isAbsolute(ref) || ref.startsWith("./") || ref.startsWith("../") || existsSync(resolve(cwd, ref))) {
      path = resolve(cwd, ref);
    } else continue;
    try {
      files.push({ ref, ...snapshotFile(path) });
    } catch {
      throw Error("The referenced evidence file is missing or unreadable: " + path);
    }
  }
  return files;
}

export function matchesSnapshot(file: FileSnapshot): boolean {
  try {
    return file.stamp === fileStamp(statSync(file.path, { bigint: true })) ||
      snapshotFile(file.path).sha256 === file.sha256;
  } catch {
    return false;
  }
}
