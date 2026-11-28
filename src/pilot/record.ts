import type { Database } from "bun:sqlite";
import { MutationService } from "../domain/mutation-service";
import { withPilotWrite } from "../storage/pilot-guards";
import { withTransactionEventContext } from "../sync/event-writes";
import { resolveGitContext } from "../sync/git-context";
import { loadPilot, type Pilot } from "./workflow";

export function note(p: Pilot, actor: string, action: string, task: string | null, detail: string): void {
  p.state.history.push({ actor, action, task, detail, at: Date.now() });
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
