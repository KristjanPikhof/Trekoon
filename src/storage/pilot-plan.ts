import type { Database } from "bun:sqlite";

import type { CompactTempKeyMapping } from "../domain/types";
import type { PilotPlan, PilotPlanInput } from "../planning/pilot-plan";

export function readPilotPlan(db: Database, epicId: string): PilotPlan | null {
  const row = db.query<{ plan: string }, [string]>("SELECT plan FROM pilot_epics WHERE epic_id = ?").get(epicId);
  return row ? JSON.parse(row.plan) as PilotPlan : null;
}

export function enrollPilotPlan(db: Database, epicId: string, input: PilotPlanInput, mappings: readonly CompactTempKeyMapping[]): PilotPlan {
  const tasks = Object.fromEntries(mappings.filter(mapping => mapping.kind === "task").map(({ tempKey, id }) => {
    const spec = input.tasks[tempKey];
    if (!spec) throw new Error("Missing pilot specification for task '" + tempKey + "'.");
    return [tempKey, { ...spec, id }];
  }));
  const plan: PilotPlan = { ...input, tasks };
  db.query("INSERT INTO pilot_epics (epic_id, plan) VALUES (?, ?)").run(epicId, JSON.stringify(plan));
  return plan;
}
