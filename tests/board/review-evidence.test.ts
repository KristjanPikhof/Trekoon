import { mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "bun:test";

import { createBoardApiHandler } from "../../src/board/routes";
import { readEvidenceFile, snapshotFile } from "../../src/pilot/artifact-file";
import { openFixture } from "../pilot/fixture";
import { openWorksheetFixture } from "./worksheet-fixture";

function client(f: ReturnType<typeof openFixture>) {
  const handle = createBoardApiHandler({ cwd: f.cwd, db: f.db, token: "fixture" });
  return (path: string, authorized = true) => handle(new Request("http://board.test" + path, {
    headers: authorized ? { authorization: "Bearer fixture" } : {},
  }));
}

test("an attachment is bound to the task, submission and verified bytes, including historical downloads", async () => {
  const f = openWorksheetFixture();
  try {
    f.advanceTo("closed");
    const get = client(f);
    const base = `/api/epics/${f.id}/tasks/${f.ids.export}/reviews`;
    const closure = `/api/epics/${f.id}/closure`;
    const rounds = async () => (await (await get(base)).json()).data.rounds;
    const [first, second] = await rounds();
    const href = first.artifact.href;
    const proof = (await (await get(closure)).json()).data.closure.proof.print;
    for (const url of [base, href, closure, proof.href]) expect((await get(url, false)).status).toBe(401);
    expect(await (await get(href)).text()).toBe(first.summary);
    expect(await (await get(second.artifact.href)).text()).toBe(second.summary);
    for (const bad of [href.replace(f.ids.export, f.ids.preview), href.replace(f.id, f.ordinary.id),
      href.replace(first.id, "abc"), href.replace("/files/0", "/files/1"), href + "?path=PRIVATE-MARKER",
      href.replace("/files/0", "/files/%2E%2E%2FPRIVATE-MARKER"), proof.href.replace(/closure\/\d+/u, "closure/0")]) {
      const response = await get(bad);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("PRIVATE-MARKER");
    }
    const file = join(f.cwd, ".trekoon/evidence/export-1.txt");
    writeFileSync(file, "PRIVATE-MARKER");
    expect((await get(href)).status).toBe(404);
    expect((await rounds())[0].artifact).toMatchObject({ status: "missing", href: null });
    unlinkSync(file);
    expect((await get(href)).status).toBe(404);
    expect((await rounds())[0].artifact.status).toBe("missing");
    expect(await (await get(second.artifact.href)).text()).toBe(second.summary);
    writeFileSync(join(f.cwd, ".trekoon/evidence/print-check.txt"), "PRIVATE-MARKER");
    expect((await get(proof.href)).status).toBe(404);
    expect((await (await get(closure)).json()).data.closure.proof.print.status).toBe("missing");
  } finally { f.close(); }
});

test("paths in prose, symlinks, traversal and private files never grant access", async () => {
  const f = openFixture();
  try {
    const get = client(f);
    const worker = f.worker("api");
    f.call(worker, "claim");
    f.call(f.lead, "reviewer", { task: "api", name: "Reader", roleOut: join(f.cwd, "reviewer") });
    const base = `/api/epics/${f.id}/tasks/${worker.taskId}/reviews`;
    const dir = join(f.cwd, ".trekoon/evidence");
    mkdirSync(dir);
    const hidden = join(f.cwd, "PRIVATE-MARKER.txt");
    writeFileSync(hidden, "PRIVATE-MARKER");
    symlinkSync(hidden, join(dir, "link.txt"));
    symlinkSync(f.cwd, join(dir, "linked"));
    writeFileSync(join(dir, "role.json"), JSON.stringify({ secret: worker.secret }));
    const html = "<script>document.title='attachment'</script>";
    writeFileSync(join(dir, "report.html"), html);
    const roles = [hidden, ".trekoon/evidence/../../PRIVATE-MARKER.txt", ".trekoon/evidence/link.txt",
      ".trekoon/evidence/linked/PRIVATE-MARKER.txt", ".trekoon/evidence/role.json"];
    for (const ref of [...roles, ".trekoon/evidence/report.html"]) {
      f.call(worker, "submit", { input: { criteriaRevision: 1, artifact: ref, summary: "Review output",
        evidence: { contract: "note: Read .trekoon/evidence/report.html later." } } });
    }
    const response = await get(base);
    const payload = await response.text();
    expect(payload).not.toContain("PRIVATE-MARKER");
    expect(payload).not.toContain(worker.secret);
    expect(payload).not.toContain(f.cwd);
    const { rounds, review } = JSON.parse(payload).data;
    expect(review).toMatchObject({ reviewer: "Reader", decision: null });
    for (const round of rounds.slice(0, -1)) {
      expect(round.artifact).toMatchObject({ status: "local-only", href: null });
      expect(round.evidence.contract).toMatchObject({ status: "note", href: null });
      expect((await get(base + "/" + round.id + "/files/0")).status).toBe(404);
    }
    const download = await get(rounds.at(-1).artifact.href);
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(download.headers.get("content-disposition")).toMatch(/^attachment; filename="evidence-0\.bin"$/u);
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await download.text()).toBe(html);
  } finally { f.close(); }
});

test("the artifact reader rejects a symlink substitution even with identical bytes", () => {
  const f = openFixture();
  try {
    const ref = ".trekoon/evidence/original.txt";
    const path = join(f.cwd, ref);
    mkdirSync(join(f.cwd, ".trekoon/evidence"));
    writeFileSync(path, "Expected");
    const file = { ref, ...snapshotFile(path) };
    expect(readEvidenceFile(f.cwd, file).status).toBe("available");
    unlinkSync(path);
    writeFileSync(join(f.cwd, "outside.txt"), "Expected");
    symlinkSync(join(f.cwd, "outside.txt"), path);
    expect(readEvidenceFile(f.cwd, file).status).toBe("local-only");
    expect(readEvidenceFile(f.cwd, { ...file, ref: "../outside.txt" }).status).toBe("local-only");
  } finally { f.close(); }
});
