import { resolve } from "node:path";

import type { Database } from "bun:sqlite";

import { DomainError } from "../domain/types";
import { readRole, type PilotRole } from "../pilot/role";
import { requireActor } from "../pilot/state";
import { loadPilot } from "../pilot/workflow";

/** Public reads still work when a grant belongs to another project or has been revoked. */
export function readOrientationRole(db: Database, cwd: string): PilotRole | null {
  const path = process.env.TREKOON_ROLE_FILE;
  if (!path) return null;
  const role = readRole(resolve(cwd, path));
  const pilot = role && loadPilot(db, role.epicId);
  if (!pilot) return null;
  try {
    return requireActor(pilot.row.epic_id, role, pilot.row.lead_hash, pilot.row.lead_name, pilot.state);
  } catch (error) {
    if (error instanceof DomainError && error.code === "permission_denied") return null;
    throw error;
  }
}

export { orientation as reviewedNextCommand } from "../pilot/guidance";
