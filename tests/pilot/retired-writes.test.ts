import { expect, test } from "bun:test";

import { MutationService } from "../../src/domain/mutation-service";
import { executeShell, parseInvocation } from "../../src/runtime/cli-shell";
import plan from "../fixtures/pilot/session-renewal.json";
import { openFixture } from "./fixture";

test("retired graph commands leave archived and reviewed rows and events untouched", async () => {
  const step = { key: "check", parent: "@api", title: "Verify contract", description: "Exercise both responses." };
  const f = openFixture({ ...plan, subtasks: [step] });
  try {
    const m = new MutationService(f.db, f.cwd);
    const old = m.createEpic({ title: "Archive", description: "Existing work" });
    const task = m.createTask({ epicId: old.id, title: "Old task", description: "Existing task" });
    const peer = m.createTask({ epicId: old.id, title: "Peer", description: "Existing peer" });
    const child = m.createSubtask({ taskId: task.id, title: "Child", description: "Existing step" });
    m.addDependency(task.id, peer.id);
    const snapshot = () => ["epics", "tasks", "subtasks", "dependencies", "pilot_epics", "events"]
      .map(table => f.db.query(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = snapshot();
    const edge = f.graph.dependencies[0]!;
    for (const [epicId, taskId, childId, targetId] of [
      [old.id, task.id, child.id, peer.id] as const,
      [f.id, edge.sourceId, f.graph.subtasks[0]!.id, edge.dependsOnId] as const,
    ]) {
      const commands = [
        ["task", "claim", taskId, "--owner", "worker"], ["task", "done", taskId, "--force"],
        ["subtask", "claim", childId, "--owner", "worker"],
        ["task", "create", "--epic", epicId, "--title", "Added", "--description", "New task"],
        ["subtask", "create", "--task", taskId, "--title", "Added", "--description", "New step"],
        ["task", "create-many", "--epic", epicId, "--task", "new|Added|New task"],
        ["subtask", "create-many", "--task", taskId, "--subtask", "new|Added|New step"],
        ["dep", "add", targetId, childId], ["dep", "add-many", "--dep", targetId + "|" + childId],
        ["dep", "remove", taskId, targetId],
      ];
      for (const [entity, id] of [["epic", epicId], ["task", taskId], ["subtask", childId]] as const) {
        commands.push(
          [entity, "update", id, "--append", "Injected note"],
          [entity, "update", id, "--status", "done", "--all"],
          [entity, "update", "--ids", id, "--status", "done"],
          [entity, "replace", id, "--search", "e", "--replace", "x", "--apply"],
          [entity, "replace", id, "--search", "e", "--replace", "x", "--preview"],
          [entity, "delete", id],
        );
      }
      commands.push(["task", "update", taskId, "--owner", "replacement"]);
      for (const args of commands) {
        const result = await executeShell(parseInvocation(["--json", ...args]), f.cwd);
        expect(result.error?.code, args.join(" ")).toBe("invalid_subcommand");
      }
      for (const args of [
        ["epic", "create", "--title", "Plain", "--description", "Ordinary"],
        ["epic", "expand", epicId, "--task", "added|Added|New task"],
      ]) {
        const result = await executeShell(parseInvocation(["--json", ...args]), f.cwd);
        expect(result.error?.code, args.join(" ")).toBe("invalid_input");
      }
    }
    expect(snapshot()).toEqual(before);
  } finally {
    f.close();
  }
});
