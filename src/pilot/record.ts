import type { Database } from "bun:sqlite";
import { MutationService } from "../domain/mutation-service";
import { withPilotWrite } from "../storage/pilot-guards";
import { withTransactionEventContext } from "../sync/event-writes";
import { resolveGitContext } from "../sync/git-context";
import { assign, type Work } from "./state";
import { loadPilot, type Pilot } from "./workflow";

export const STATUS_TRANSITIONS = new Set([
  "assign", "self", "claim", "submit", "accept", "return", "reopen", "criteria", "plan changed", "removed",
  "paused", "prerequisite reopened", "continue", "inherited assignment",
]);

export function note(p: Pilot, actor: string, action: string, task: string | null, detail: string,
  link?: { relatedTaskId: string } | { messageId: string } | { previousStatus: string }): void {
  if (task && p.state.tasks[task]?.manualStatus && STATUS_TRANSITIONS.has(action)) {
    delete p.state.tasks[task].manualStatus;
  }
  p.state.history.push({ actor, action, task, detail, at: Date.now(), ...link });
}

/** Accepted self-assignments retain their original author until the work needs another submission. */
export function resetForRevision(mutations: MutationService, id: string, work: Work, lead: string): void {
  if (work.state === "accepted") mutations.updateTask(id, { status: "in_progress" });
  if (work.worker?.hash === "" && work.worker.name !== lead) {
    work.worker = assign(lead, "");
    mutations.updateTask(id, { owner: lead });
  }
  if (!work.worker) work.state = "ready";
  else if (work.state !== "assigned") work.state = "returned";
  work.review = null;
  work.availableAt = null;
  delete work.delivery;
  work.revision++;
}

/** All authority checks and derived readiness read the same writer snapshot. */
export function changePilot<T>(
  db: Database,
  cwd: string,
  epicId: string,
  fn: (p: Pilot, mutations: MutationService) => T,
): T {
  const git = resolveGitContext(cwd);
  return withPilotWrite<T>(db, () =>
    withTransactionEventContext(db, git, () => {
      const p = loadPilot(db, epicId);
      if (!p) throw Error("This epic does not use the pilot workflow.");
      const mutations = new MutationService(db, cwd);
      const history = p.state.history.length;
      const result = fn(p, mutations);
      if (p.state.history.length !== history) {
        db.query("UPDATE pilot_epics SET workflow=?,lead_hash=?,lead_name=? WHERE epic_id=?")
          .run(JSON.stringify(p.state), p.row.lead_hash, p.row.lead_name, epicId);
        mutations.updateEpic(epicId, {});
      }
      return result;
    }) as T extends PromiseLike<unknown> ? never : T);
}
