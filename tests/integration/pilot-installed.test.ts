import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "bun:test";
import plan from "../fixtures/pilot/session-renewal.json";

const launcher = process.env.TREKOON_TEST_LAUNCHER ?? fileURLToPath(new URL("../../bin/trekoon", import.meta.url));

function installedProject() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-installed-"));
  const path = (name: string) => join(cwd, name);
  const file = (name: string, value: unknown) => {
    writeFileSync(path(name), JSON.stringify(value));
    return path(name);
  };
  async function run(role: string | null, args: string[], failure?: string) {
    const env = { ...process.env };
    delete env.TREKOON_ROLE_FILE;
    if (role) env.TREKOON_ROLE_FILE = path(role);
    const proc = Bun.spawn([launcher, "--json", ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (failure) {
      expect(code).not.toBe(0);
      expect(stderr).toContain(failure);
      return {};
    }
    if (code !== 0) throw Error(stderr);
    return JSON.parse(stdout).data;
  }
  return { cwd, path, file, run };
}

test(
  "a fresh launcher resumes the exact returned revision and only accepted results release dependent work",
  async () => {
    const { cwd, path, file, run } = installedProject();
    try {
      const data = await run(null, [
        "epic",
        "create",
        "--from-file",
        file("plan.json", {
          ...plan,
          subtasks: [{
            key: "denial-step",
            parent: "@ui",
            title: "Verify denial",
            description: "Check the sign-in screen.",
          }],
        }),
      ]);
      const epic = data.epic.id;
      const command = (role: string | null, action: string, args: string[] = [], failure?: string) =>
        run(role, ["pilot", action, epic, ...args], failure);
      await command(null, "lead", ["--name", "Alice", "--role-out", path("lead")]);
      const assign = (key: string, name: string) =>
        command("lead", "assign", ["--task", key, "--name", name, "--role-out", path(name)]);
      await assign("docs", "writer");
      await assign("api", "api-worker");
      const claims = await Promise.all([command("api-worker", "claim"), command("api-worker", "claim")]);
      expect(claims.map((r) => r.claimed).sort()).toEqual([false, true]);
      await command("writer", "claim");
      await run("writer", ["wipe", "--yes"], "permission_denied");
      await run("writer", ["board", "open", "--reveal-token"], "permission_denied");
      const prior = await command("lead", "brief", ["--task", "api"]);
      await command("lead", "assign", [
        "--task",
        "api",
        "--name",
        "replacement",
        "--role-out",
        path("replacement"),
        "--ref",
        String(prior.revision),
      ]);
      await command("api-worker", "claim", [], "revoked");
      await command("replacement", "claim");
      const submit = (
        role: string,
        task: string,
        revision: number,
        evidence: Record<string, string>,
        artifact: string,
      ) =>
        command(role, "submit", [
          "--task",
          task,
          "--file",
          file(task + ".json", { summary: "Checked " + artifact, criteriaRevision: revision, artifact, evidence }),
        ]);
      file("schema-v1.json", { renewed: 200, denied: 401 });
      file("fixture.log", { checked: [200, 401] });
      file("success.log", { requests: 1 });
      file("failure.log", { requests: 0, route: "/sign-in", saved: true });
      const a = await submit("replacement", "api", 1, { contract: "fixture.log" }, "schema-v1.json");
      await command("lead", "accept", [
        "--task",
        "api",
        "--ref",
        a.submission,
        "--text",
        "Read both fixture outcomes.",
        "--target",
        "schema-v1.json",
      ]);
      await command("lead", "assign", ["--task", "ui", "--name", "client", "--role-out", path("client")], "held");
      await command("lead", "resolve", ["--ref", "0", "--text", "Use /sign-in."]);
      await assign("ui", "client");
      const claim = await command("client", "claim");
      const ui = claim.taskId;
      expect(claim).toMatchObject({
        sharedDecisions: plan.pilot.decisions, constraints: plan.pilot.constraints,
        decisions: [{ answer: "Use /sign-in." }],
        dependencies: [{ submissionId: a.submission, availableAt: "schema-v1.json" }],
        openSubtasks: [{ id: expect.any(String), description: "Check the sign-in screen." }],
      });
      const resumed = await command("client", "resume");
      for (const key of ["sharedDecisions", "decisions", "dependencies", "criteria", "criteriaRevision", "revision"]) {
        expect(resumed[key]).toEqual(claim[key]);
      }
      const first = await submit("client", "ui", 1, { resume: "success.log" }, "recording-v1");
      await command("lead", "return", [
        "--task",
        "ui",
        "--ref",
        first.submission,
        "--criterion",
        "denial",
        "--text",
        "Show sign-in after denial.",
      ]);
      await command("lead", "transfer", ["--name", "Morgan", "--role-out", path("fresh")]);
      expect(await command("client", "resume")).toMatchObject({
        feedback: { criterion: "denial", reason: "Show sign-in after denial." }, latestArtifact: "recording-v1",
        submissionId: first.submission,
      });
      const recovery = await command("fresh", "history", ["--task", "ui"]);
      expect(recovery.verdicts[0]).toMatchObject({ criterion: "denial", submissionId: first.submission });
      expect(recovery.submissions[0].artifact).toBe("recording-v1");
      await command("lead", "resume", [], "revoked");
      const proofs = { resume: "success.log", denial: "failure.log" };
      const second = await submit("client", "ui", 1, proofs, "recording-v2");
      await command("fresh", "criteria", [
        "--task",
        "ui",
        "--file",
        file("criteria", plan.pilot.tasks.ui.criteria),
        "--text",
        "User confirmed the failure recording.",
      ]);
      await command("fresh", "accept", ["--task", "ui", "--ref", second.submission, "--text", "Checked."], "stale");
      const subtask = await run(null, ["task", "show", ui, "--all"]);
      const child = data.subtasks?.[0]?.id ?? subtask.subtasks?.[0]?.id ?? subtask.task?.subtasks?.[0]?.id;
      expect(typeof child).toBe("string");
      const third = await submit("client", "ui", 2, proofs, "recording-v3");
      const accept = [
        "--task",
        "ui",
        "--ref",
        third.submission,
        "--text",
        "Played both recordings at this revision.",
      ];
      await command("fresh", "accept", accept, "open subtask");
      await command("fresh", "return", [
        "--task",
        "ui",
        "--ref",
        third.submission,
        "--criterion",
        "denial",
        "--text",
        "Finish the sign-in verification step.",
      ]);
      await command("client", "subtask", ["--ref", child, "--text", "Observed sign-in once."]);
      const normal = await command("client", "resume");
      const guided = await command("client", "brief", ["--view", "guided"]);
      expect(guided.guidance).toEqual(normal.guidance);
      expect(guided.template).toMatchObject({ criteriaRevision: 2, evidence: { resume: null, denial: null } });
      const draft = { ...guided.template, summary: "Verified both paths", artifact: "recording-v4" };
      await command("client", "submit", ["--file", file("draft.json", draft)], "evidence.resume");
      const retry = ["--file", file("final.json", { ...draft, evidence: proofs }), "--request-id", "corrected-ui"];
      await command("client", "submit", retry); // Simulate losing the response.
      const saved = await command("client", "resume");
      const final = await command("client", "submit", retry);
      expect(final.submission).toBe(saved.submissionId);
      expect((await command("client", "history")).submissions).toHaveLength(4);
      await command("client", "submit", [...retry, "--text", "conflict"], "different write");
      accept[3] = final.submission;
      await command("fresh", "accept", accept);
      const docs = await submit("writer", "docs", 1, { guide: "reader-guide-v1" }, "guide-v1");
      const competingVerdicts = await Promise.allSettled([
        command("fresh", "accept", ["--task", "docs", "--ref", docs.submission, "--text", "Read the guide."]),
        command("fresh", "return", [
          "--task",
          "docs",
          "--ref",
          docs.submission,
          "--criterion",
          "guide",
          "--text",
          "Check the final guide.",
        ]),
      ]);
      expect(competingVerdicts.filter((verdict) => verdict.status === "fulfilled")).toHaveLength(1);
      const history = await command("fresh", "history", ["--task", "docs"]);
      expect(history.verdicts).toHaveLength(1);
      if (history.verdicts[0].decision === "return") {
        const corrected = await submit("writer", "docs", 1, { guide: "reader-guide-v2" }, "guide-v2");
        await command("fresh", "accept", [
          "--task",
          "docs",
          "--ref",
          corrected.submission,
          "--text",
          "Verified v2.",
        ]);
      }
      const closure = (await command("fresh", "resume", ["--view", "guided"])).template;
      expect(closure.proof).toEqual({ journey: null });
      await command("fresh", "close", ["--file", file("empty", closure)], "proof.journey");
      await command("fresh", "close", [
        "--file",
        file("feature-proof", {
          ...closure, revision: "recording-v4",
          observed: "One retry on success. Denial preserved the action and opened sign-in.",
          proof: { journey: file("journey.log", { success: 1, denial: 0, route: "/sign-in" }) },
        }),
      ]);
      expect(await command("fresh", "resume")).toMatchObject({
        next: "complete", closure: { revision: "recording-v4", verifiedBy: "Morgan" },
      });
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  },
  30000,
);
