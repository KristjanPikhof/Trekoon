import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEpicFilePlan } from "../../src/commands/epic-from-file";
import { MutationService } from "../../src/domain/mutation-service";
import { type PilotArgs, runPilotAction } from "../../src/pilot/actions";
import { type PilotRole, readRole } from "../../src/pilot/role";
import { openTrekoonDatabase } from "../../src/storage/database";
import { renewalChecks } from "../fixtures/pilot/renewal";
import fixture from "../fixtures/pilot/session-renewal.json";

export function approval(task: string, ref: unknown) {
  return { task, ref: String(ref), input: renewalChecks(task, String(ref)) };
}

export function openFixture(data: unknown = fixture, workspace = "") {
  const root = mkdtempSync(join(tmpdir(), "trekoon-workflow-"));
  const cwd = join(root, workspace);
  if (workspace) mkdirSync(cwd);
  const storage = openTrekoonDatabase(cwd);
  const parsed = parseEpicFilePlan(JSON.stringify(data));
  if (!parsed.ok) throw Error(JSON.stringify(parsed.issues));
  const graph = new MutationService(storage.db, cwd).createEpicGraph(parsed.plan);
  const id = graph.epic.id;
  const call = (role: PilotRole | null, action: string, args: Omit<PilotArgs, "role"> = {}) =>
    runPilotAction(storage.db, cwd, id, action, { ...args, role }) as Record<string, unknown>;
  const leadFile = join(cwd, "lead");
  call(null, "lead", { name: "lead", roleOut: leadFile });
  const lead = readRole(leadFile)!;
  const worker = (task: string, name = task) => {
    const file = join(cwd, name + ".role");
    call(lead, "assign", { task, name, roleOut: file });
    return readRole(file)!;
  };
  return {
    cwd,
    id,
    db: storage.db,
    graph,
    lead,
    call,
    worker,
    close: () => {
      storage.close();
      rmSync(root, { force: true, recursive: true });
    },
  };
}
