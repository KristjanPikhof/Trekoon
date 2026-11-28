import { expect, test } from "bun:test";
import { fingerprint, type PilotRole } from "../../src/pilot/role";
import { assign, emptyWork, newWorkflow, requireActor, requireAssignee, requireLead } from "../../src/pilot/state";

test("a rotated assignment invalidates its prior role and cannot impersonate a sibling or lead", () => {
  const state = newWorkflow();
  const work = emptyWork();
  state.tasks.api = work;
  const role: PilotRole = { epicId: "feature", taskId: "api", name: "worker", kind: "worker", secret: "token" };
  work.worker = assign(role.name, fingerprint(role.secret));
  expect(requireActor("feature", role, null, null, state)).toBe(role);
  expect(() => requireLead(role)).toThrow();
  expect(() => requireAssignee(role, "ui", work, "lead")).toThrow();
  expect(() => requireActor("feature", { ...role, kind: "lead" }, null, null, state)).toThrow();
  work.worker = assign(role.name, fingerprint("replacement"));
  expect(() => requireActor("feature", role, null, null, state)).toThrow("revoked");
});
