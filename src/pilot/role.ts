import { createHash, randomBytes } from "node:crypto";
import { closeSync, fstatSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import type { ConversationActor } from "../domain/conversation";

export interface PilotRole {
  epicId: string;
  taskId: string | null;
  kind: "lead" | "worker" | "reviewer";
  name: string;
  secret: string;
}

export function pilotInboxActor(role: PilotRole): ConversationActor | null {
  if (role.kind === "lead") return { kind: "lead", name: role.name };
  if (role.kind === "worker" && role.taskId) return { kind: "owner", name: role.name, taskId: role.taskId };
  return null;
}

export function fingerprint(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function readRole(path: string | undefined): PilotRole | null {
  if (!path) return null;
  try {
    const fd = openSync(path, "r");
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 4096) throw Error();
      const role = JSON.parse(readFileSync(fd, "utf8")) as PilotRole;
      if (
        !["lead", "worker", "reviewer"].includes(role.kind) || typeof role.name !== "string" ||
        typeof role.epicId !== "string" || !/^[a-f0-9]{64}$/.test(role.secret) ||
        !(role.taskId === null || typeof role.taskId === "string")
      ) throw Error();
      return role;
    } finally {
      closeSync(fd);
    }
  } catch {
    throw new Error("Cannot read this role. Use a private role file issued for this assignment.");
  }
}

/** Create the file exclusively before activation so a filesystem error cannot strand a live assignment. */
export function issueRole<T>(path: string, role: Omit<PilotRole, "secret">, activate: (hash: string) => T): T {
  const folder = realpathSync(dirname(resolve(path)));
  const git = spawnSync("git", ["-C", folder, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  if (git.stdout?.trim() === "true") throw new Error("Choose a private role path outside Git worktrees.");
  const grant = { ...role, secret: randomBytes(32).toString("hex") };
  const fd = openSync(path, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(grant));
    } finally {
      closeSync(fd);
    }
    return activate(fingerprint(grant.secret));
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}
