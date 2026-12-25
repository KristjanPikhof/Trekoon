import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { decode } from "@toon-format/toon";
import { expect, test } from "bun:test";
import { renewalChecks, renewalPlan, runRenewal, validTrace } from "../fixtures/pilot/renewal";
import plan from "../fixtures/pilot/session-renewal.json";

const launcher = process.env.TREKOON_TEST_LAUNCHER ?? fileURLToPath(new URL("../../bin/trekoon", import.meta.url));

function installedProject(format = "--json") {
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
    const proc = Bun.spawn([launcher, format, ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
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
    if (code !== 0) throw Error(args.slice(0, 2).join(" ") + " failed: " + stderr);
    const json = format === "--toon" ? JSON.stringify(decode(stdout)) : stdout;
    return JSON.parse(json).data;
  }
  return { cwd, path, file, run };
}

test("the installed idea examples preview and save exactly the selected discussions", async () => {
  const { cwd, run, file } = installedProject();
  try {
    const { installedDir } = await run(null, ["skills", "install"]);
    const examples = (name: string) => Array.from(
      readFileSync(join(installedDir, "reference", name), "utf8").matchAll(/```json\n([\s\S]*?)```/g), match => match[1]!,
    );
    const [one, many] = examples("ideas.md");
    const capture = async (title: string) => (await run(null, ["idea", "create", title])).idea.id as string;
    const save = async (plan: object) => {
      const args = ["epic", "create", "--from-file", file("plan.json", plan), "--quality", "strict"];
      const preview = await run(null, [...args, "--dry-run"]);
      expect(preview.readiness.status).toBe("ready");
      const saved = await run(null, [...args, "--summary"]);
      expect(saved.fingerprint).toBe(preview.fingerprint);
      return saved;
    };

    const resume = await capture("Resume after renewal");
    const single = await save({ ...JSON.parse(examples("planning.md")[0]!), ...JSON.parse(one!.replaceAll('"A"', `"${resume}"`)) });
    expect(single.ideas).toMatchObject({ selectedIds: [resume], sources: [{ ideaId: resume, taskKeys: ["ui"] }] });

    const filters = await capture("Remember board filters");
    const reset = await capture("Reset filters");
    for (const text of ["Clear the saved filters.", "Only clear this repository."]) {
      await run(null, ["idea", "comment", reset, "--text", text]);
    }
    const grouped = await save(JSON.parse(many!.replaceAll('"A"', `"${filters}"`).replaceAll('"B"', `"${reset}"`)));
    expect(grouped.ideas).toMatchObject({ selectedIds: [filters, reset], sources: [
      { ideaId: filters, revision: 1, taskKeys: ["save", "reset"] },
      { ideaId: reset, revision: 3, taskKeys: ["reset"] },
    ] });
    const { idea } = await run(null, ["idea", "show", reset]);
    expect(idea).toMatchObject({ status: "planned", epicId: grouped.epic.id, taskIds: grouped.ideas.sources[1].taskIds, commentCount: 2 });
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 30_000);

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
        "--file",
        file("api-checks.json", renewalChecks("api", a.submission)),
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
      accept[4] = "--file";
      accept[5] = file("ui-checks.json", renewalChecks("ui", final.submission));
      await command("fresh", "accept", accept);
      const docs = await submit("writer", "docs", 1, { guide: "reader-guide-v1" }, "guide-v1");
      const competingVerdicts = await Promise.allSettled([
        command("fresh", "accept", ["--task", "docs", "--ref", docs.submission, "--file", file("docs-checks.json", renewalChecks("docs", docs.submission))]),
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
          "--file",
          file("docs-checks.json", renewalChecks("docs", corrected.submission)),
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

for (const mode of ["--json", "--toon"]) {
  for (const scenario of ["delivery", "negative review", "missing proof", "changed scope", "broken handoff",
    "role change and competing writes", "no runnable work"]) {
    test(mode + " renewal · " + scenario, async () => {
      const { cwd, run, path, file } = installedProject(mode);
      try {
        const input = renewalPlan();
        if (scenario === "no runnable work") input.pilot.questions[0]!.tasks = [];
        const created = await run(null, ["epic", "create", "--from-file", file("plan.json", input), "--summary"]);
        const epic = created.epic.id;
        const pilot = (role: string | null, op: string, args: string[] = [], failure?: string) =>
          run(role, ["pilot", op, epic, ...args], failure);
        await pilot(null, "lead", ["--name", "Lead", "--role-out", path("lead")]);
        const lead = (op: string, ...args: string[]) => pilot("lead", op, args);
        const resolve = () => lead("resolve", "--ref", "0", "--text", "/sign-in");
        if (scenario === "no runnable work") {
          const paused = await lead("resume");
          expect(paused).toMatchObject({ next: "resolve", readyKeys: [], guidance: {
            reason: input.pilot.questions[0]!.text, actor: "Lead", command: expect.stringMatching(/--ref 0$/),
          } });
          await resolve();
        }
        expect((await lead("resume")).readyKeys).toEqual(["api", "docs"]);
        for (const key of ["api", "docs"] as const) {
          const assigned = await lead("self", "--task", key, "--summary");
          expect(assigned).toMatchObject({ state: "assigned", claimed: false, guidance: { action: "claim", actor: "Lead" } });
          expect(assigned.criteria).toBeUndefined();
          const started = await lead("claim", "--task", assigned.taskId, "--summary");
          expect(started.review).toBeUndefined();
          expect(started.boardInbox).toBeUndefined();
          expect(started.criteria).toEqual(input.pilot.tasks[key].criteria);
          expect(started.claimed).toBeTrue();
        }
        const contract = { renewed: 200, denied: 401 };
        const target = file("contract.json", contract);
        const guide = file("guide.json", ["Renew once", "Keep the action on denial"]);
        const submit = async (role: string, key: string, artifact: string, evidence: Record<string, string>) => {
          const brief = await pilot(role, "brief", ["--task", key]);
          expect(brief.criteria.map((c: { id: string }) => c.id).sort()).toEqual(Object.keys(evidence).sort());
          const body = { criteriaRevision: brief.criteriaRevision, summary: "Checked " + key, artifact, evidence };
          return (await pilot(role, "submit", ["--task", key, "--file", file("submission.json", body)])).submission;
        };
        const api = await submit("lead", "api", target, { contract: target });
        const docs = await submit("lead", "docs", guide, { guide });
        await lead("accept", "--task", "docs", "--ref", docs, "--file", file("docs-checks.json", renewalChecks("docs", docs)));
        await lead("accept", "--task", "api", "--ref", api, "--file", file("api-checks.json", renewalChecks("api", api)));
        if (scenario !== "no runnable work") await resolve();
        expect((await lead("resume")).guidance.action).toBe("deliver");
        await lead("deliver", "--task", "api", "--ref", api, "--target", target);
        await lead("assign", "--task", "ui", "--name", "Client", "--role-out", path("client"));
        if (scenario === "broken handoff") {
          rmSync(target);
          await pilot("client", "claim", [], "held");
          file("contract.json", { ...contract, denied: 200 });
          await pilot("client", "claim", [], "held");
          file("contract.json", contract);
        }
        let worker = "client";
        if (scenario === "role change and competing writes") {
          const rev = (await pilot(worker, "resume")).revision;
          await lead("assign", "--task", "ui", "--ref", String(rev), "--name", "Peer", "--role-out", path("peer"));
          await pilot(worker, "claim", [], "revoked");
          worker = "peer";
        }
        const claim = await pilot(worker, "claim", ["--summary"]);
        expect(claim).toMatchObject({ criteria: input.pilot.tasks.ui.criteria, guidance: { action: "submit" },
          template: { criteriaRevision: 1, evidence: { resume: null, denial: null } } });
        for (const key of ["steps", "next", "references"]) expect(claim).not.toHaveProperty(key);
        expect(claim.dependencies[0].submissionId).toBe(api);
        expect(claim.worker).toBe(worker === "client" ? "Client" : "Peer");
        const exercise = (fixed: boolean) => runRenewal(JSON.parse(readFileSync(claim.dependencies[0].availableAt, "utf8")),
          claim.decisions[0].answer, fixed);
        const send = (fixed: boolean, template = claim.template) => {
          const trace = exercise(fixed);
          expect(validTrace(trace)).toBe(fixed);
          const body = { ...template, summary: "Both paths", artifact: file("both.json", trace),
            evidence: { resume: file("resume.log", trace.resume), denial: file("denial.log", trace.denial) } };
          return pilot(worker, "submit", ["--file", file("submission.json", body)]).then(result => result.submission);
        };
        await lead("reviewer", "--task", "ui", "--name", "Reader", "--role-out", path("review"));
        let ref = await send(scenario !== "negative review");
        const check = await lead("brief", "--task", "ui", "--summary");
        expect(check).toMatchObject({ submission: { id: ref, evidence: { resume: path("resume.log") } },
          review: { required: true, reviewer: "Reader" }, guidance: { action: "wait", actor: "Reader" } });
        expect(check.acceptanceBlockers.length).toBeGreaterThan(0);
        expect(check.submissionId).toBeUndefined();
        expect(check.latestArtifact).toBeUndefined();
        expect(check.submission.artifact).toBeTruthy();
        const accept = () => ["--task", "ui", "--ref", ref, "--file", file("checks.json", renewalChecks("ui", ref))];
        const correction = () => ["--task", "ui", "--ref", ref, "--criterion", "resume", "--text", "Two requests. Expect one."];
        const approve = () => pilot("review", "review", ["--task", "ui", "--ref", ref, "--text", "Checked both traces.", "--decision", "approve"]);
        if (scenario === "negative review") {
          await pilot("review", "review", [...correction(), "--decision", "request-changes"]);
          await pilot("lead", "accept", accept(), "requested changes");
          await lead("return", ...correction());
          const returned = await pilot(worker, "resume", ["--summary"]);
          expect(returned).toMatchObject({ feedback: { criterion: "resume", reason: "Two requests. Expect one." },
            guidance: { action: "submit" }, template: claim.template });
          ref = await send(true);
          await pilot("lead", "accept", accept(), "independent");
        }
        await approve();
        if (scenario === "changed scope") {
          input.pilot.tasks.ui.criteria[0]!.outcome += " Preserve the action ID.";
          await lead("amend", "--ref", String((await lead("resume")).version), "--file", file("edited.json", input), "--text", "Confirm ID");
          await pilot("lead", "accept", accept(), "stale");
          expect((await lead("brief", "--task", "docs")).submissionId).toBe(docs);
          const revised = await pilot(worker, "resume", ["--summary"]);
          expect(revised.template.criteriaRevision).toBe(2);
          ref = await send(true, revised.template);
          await approve();
        }
        if (scenario === "role change and competing writes") {
          const race = await Promise.allSettled([lead("accept", ...accept()), lead("return", ...correction())]);
          expect(race.filter(r => r.status === "fulfilled")).toHaveLength(1);
          const history = await lead("history", "--task", "ui");
          expect(history.verdicts).toHaveLength(1);
          if (history.verdicts[0].decision === "return") {
            ref = await send(true);
            await approve();
          }
        }
        const evaluation = await lead("brief", "--task", "ui", "--summary");
        if (evaluation.state === "review") {
          expect(evaluation.guidance.action).toBe("verify");
          expect(evaluation.template).toEqual({ submissionId: ref, checks: { resume: null, denial: null } });
          await pilot("lead", "accept", ["--task", "ui", "--ref", ref, "--text", "Looks good"], "checks.json");
          const args = evaluation.guidance.command.split(" ").slice(2);
          const checked = await run("lead", [...args, "--file", file("checks.json", renewalChecks("ui", ref))]);
          expect(checked.state).toBe("accepted");
        }
        const closing = await lead("resume", "--view", "guided");
        expect(closing.guidance).toMatchObject({ action: "close", actor: "Lead" });
        expect(closing.guidance.reason).toContain("implementation file path");
        expect(closing.guidance.reason).toContain("fresh results");
        const trace = exercise(true);
        const proof = file("journey.log", trace);
        const close = ["--file", file("proof.json", { ...closing.template, revision: "integrated-v2",
          observed: "One read-17 request. Denial preserved read-17 and opened /sign-in.", proof: { journey: proof } })];
        if (scenario === "missing proof") {
          rmSync(proof);
          await pilot("lead", "close", close, "journey");
          expect((await lead("resume")).featureProof).toBeNull();
          file("journey.log", trace);
        }
        expect(validTrace(JSON.parse(readFileSync(proof, "utf8")))).toBeTrue();
        await lead("close", ...close);
        await lead("close", ...close);
        expect(await lead("resume")).toMatchObject({ next: "complete", featureProof: { journey: proof },
          closure: { submissions: { api, docs, ui: ref }, verifiedBy: "Lead" } });
        expect((await lead("history")).history.filter((h: { action: string }) => h.action === "close")).toHaveLength(1);
      } finally { rmSync(cwd, { force: true, recursive: true }); }
    }, 30_000);
  }
}
