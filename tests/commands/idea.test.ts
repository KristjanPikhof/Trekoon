import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { decode } from "@toon-format/toon";
import { afterEach, expect, test } from "bun:test";

import { createIdea, linkIdeasToEpic, postIdeaComment, readIdeaThread, type IdeaRecord } from "../../src/domain/ideas";
import { MutationService } from "../../src/domain/mutation-service";
import { executeShell, parseInvocation, renderShellResult } from "../../src/runtime/cli-shell";
import { openTrekoonDatabase, writeTransaction } from "../../src/storage/database";
import { ideaComment, openIdea } from "../fixtures/ideas";

const cleanups: (() => void)[] = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-idea-cli-"));
  cleanups.push(() => rmSync(cwd, { force: true, recursive: true }));
  const cli = (...args: string[]) => executeShell(parseInvocation(args, { stdoutIsTTY: true }), cwd);
  const idea = (...args: string[]) => cli("idea", ...args);
  const capture = async (...args: string[]) => {
    const result = await idea("create", ...args);
    expect(result).toMatchObject({ ok: true, command: "idea.create" });
    const { idea: record } = result.data as { idea: IdeaRecord };
    expect(result.human).toContain(record.id);
    return record;
  };
  return { cwd, cli, idea, capture };
}

test("blank input, invalid options and extra arguments fail before initializing storage", async () => {
  const { cwd, idea } = fixture();
  for (const args of [
    ["create"], ["create", ""], ["create", " \n "], ["create", "--title", "  "], ["create", "title", "extra"],
    ["create", "title", "--title", "twice"], ["create", "title", "--description"], ["create", "title", "--request-id", " "],
    ["list", "extra"], ["list", "--status", "todo"], ["list", "--status", "open", "--status", "planned"],
    ["show"], ["show", "id", "extra"], ["edit", "id"], ["edit", "id", "--title", "\t"],
    ["edit", "id", "--description"], ["edit", "id", "--description", ""], ["edit", "id", "--clear-description", "yes"],
    ["edit", "id", "--clear-description", "--description", "new"], ["edit", "id", "--description", "new", "--clear-description"],
    ["edit", "id", "--clear-description", "--clear-description"], ["edit", "id", "--clear-description", "--revision"],
    ["comment", "id", "--text", " \n"], ["comment", "id", "--text", "a", "--text", "b"],
    ["archive"], ["archive", "id", "--revision", "0"], ["archive", "id", "--revision", "1.5"],
  ]) {
    expect((await idea(...args)).error?.code).toBe("invalid_input");
  }
  for (const args of [
    ["create", "title", "--status", "planned"], ["edit", "id", "--status", "archived"],
    ["create", "title", "--clear-description"],
    ["comment", "id", "--text", "hello", "--author", "lead"], ["list", "--statu", "planned"],
  ]) {
    expect((await idea(...args)).error?.code).toBe("unknown_option");
  }
  expect(existsSync(join(cwd, ".trekoon"))).toBeFalse();
});

test("idea edit --clear-description preserves the title and discussion and checks the revision", async () => {
  const { idea, capture } = fixture();
  const { id, title } = await capture(openIdea.title, "--description", "Old description");
  const posted = await idea("comment", id, "--text", ideaComment.text);
  const stale = await idea("edit", id, "--clear-description", "--revision", "1");
  expect(stale.error?.code).toBe("precondition_failed");
  expect(stale.error?.message).toContain("confirm the revised change");
  const cleared = await idea("edit", id, "--clear-description", "--revision", "2", "--json");
  expect(cleared.data).toMatchObject({ idea: { id, title, description: "", revision: 3 } });
  const shown = await idea("show", id);
  expect(shown.data).toMatchObject({ idea: { id, title, description: "", comments: [(posted.data as { comment: unknown }).comment] } });
  expect(shown.human).not.toContain("Old description");
});

test("title-only capture, edits, comments and archive leave task readiness and epic counts unchanged", async () => {
  const { cli, idea, capture } = fixture();
  const ready = await cli("task", "ready");
  expect(ready.ok).toBeTrue();
  const first = await capture(openIdea.title);
  expect(first).toMatchObject({ title: openIdea.title, description: "", status: "open", revision: 1, epicId: null, taskIds: [] });
  const newer = await capture("--title", "Reset filters", "--description", "Clear all selections.");
  const patch = { title: "Save filters", description: "Per repository.\n\nKeep search text." };
  const edit = await idea("edit", first.id, "--title", patch.title, "--description", patch.description, "--revision", "1");
  expect(edit.data).toMatchObject({ idea: { id: first.id, ...patch, revision: 2 } });
  const comment = await idea("comment", first.id, "--text", ideaComment.text);
  expect(comment.data).toMatchObject({ comment: { ideaId: first.id, text: ideaComment.text, author: "CLI user" } });
  const list = await idea("list");
  expect(list.data).toMatchObject({ ideas: [newer, { id: first.id, ...patch, commentCount: 1, revision: 3 }] });
  expect(list.human.indexOf(newer.id)).toBeLessThan(list.human.indexOf(first.id));
  expect((await idea("list", "--status", "open")).data).toEqual(list.data);
  const archived = await idea("archive", first.id, "--revision", "3");
  expect(archived.data).toMatchObject({ idea: { id: first.id, status: "archived", revision: 4 } });
  expect((await idea("list")).data).toEqual({ ideas: [newer] });
  expect((await idea("list", "--status", "archived")).data).toMatchObject({ ideas: [{ id: first.id }] });
  expect((await idea("list", "--status", "planned")).data).toEqual({ ideas: [] });
  const shown = await idea("show", first.id);
  for (const text of [first.id, "archived", "revision 4", patch.description, ideaComment.text]) expect(shown.human).toContain(text);
  expect((await idea("comment", first.id, "--text", "late")).error?.code).toBe("invalid_state");
  expect(await cli("task", "ready")).toEqual(ready);
  expect((await cli("epic", "list", "--all")).data).toEqual({ epics: [] });
});

test("retries keep the original idea and comment IDs; stale revisions and reused keys cannot overwrite a thread", async () => {
  const { idea, capture } = fixture();
  const create = [openIdea.title, "--request-id", "capture-1"];
  const { id } = await capture(...create);
  const edit = await idea("edit", id, "--title", "New title");
  expect(await capture(...create)).toEqual((edit.data as { idea: IdeaRecord }).idea);
  expect((await idea("create", "Other", "--request-id", "capture-1")).error?.code).toBe("invalid_input");
  const post = ["comment", id, "--text", "Keep this", "--request-id", "comment-1"];
  const first = await idea(...post);
  expect(first.ok).toBeTrue();
  expect(await idea(...post)).toEqual(first);
  expect((await idea("comment", id, "--text", "Other", "--request-id", "comment-1")).error?.code).toBe("invalid_input");
  for (const args of [["edit", id, "--description", "Stale"], ["archive", id]]) {
    const stale = await idea(...args, "--revision", "2");
    expect(stale.error?.code).toBe("precondition_failed");
    expect(stale.data).toMatchObject({ currentVersion: 3, providedVersion: 2 });
  }
  expect((await idea("list")).data).toMatchObject({ ideas: [{ id, revision: 3, commentCount: 1 }] });
  expect((await idea("show", id)).data).toMatchObject({ idea: { description: "", comments: [{ text: "Keep this" }] } });
});

test("JSON and TOON show the full ordered discussion and matching revision before and after planning", async () => {
  const { cwd, idea } = fixture();
  const storage = openTrekoonDatabase(cwd);
  cleanups.push(storage.close);
  const { db } = storage;
  const description = "Basic filters\n\n" + "Keep search, tags and status.\n".repeat(60);
  const { id } = createIdea(db, cwd, { title: openIdea.title, description });
  const comments = Array.from({ length: 125 }, (_, i) => postIdeaComment(db, cwd, {
    ideaId: id, text: `Comment ${i + 1}\n${ideaComment.text}`, requestId: `comment-${i}`,
  }, ideaComment.author));
  const check = async (revision: number) => {
    const thread = readIdeaThread(db, id);
    expect(thread).toMatchObject({ description, revision, commentCount: comments.length, comments });
    for (const mode of ["json", "toon"] as const) {
      const read = await idea("show", id, `--${mode}`);
      const output = renderShellResult(read, mode);
      const parsed = mode === "json" ? JSON.parse(output) : decode(output);
      expect(parsed).toEqual({ ok: true, command: "idea.show", data: { idea: thread } });
    }
    return thread;
  };
  const open = await check(126);
  const tracker = new MutationService(db, cwd);
  const epic = tracker.createEpic({ title: "Filters", description: "Remember and reset." });
  const taskIds = ["Save", "Reset"].map(title => tracker.createTask({ epicId: epic.id, title, description: title }).id).sort();
  writeTransaction(db, () => linkIdeasToEpic(db, cwd, epic.id, [{ ideaId: id, revision: open.revision, taskIds }]));
  const planned = await check(127);
  expect(planned).toMatchObject({ status: "planned", epicId: epic.id, taskIds });
  expect((await idea("list")).data).toEqual({ ideas: [] });
  expect((await idea("list", "--status", "planned")).data).toMatchObject({ ideas: [{ id, epicId: epic.id, taskIds }] });
  const { human } = await idea("show", id);
  for (const text of [description, "revision 127", comments[0]!.text, comments.at(-1)!.text, epic.id, ...taskIds]) {
    expect(human).toContain(text);
  }
  tracker.updateEpicStatusCascadeWithIfMatch(epic.id, epic.version, "in_progress");
  tracker.updateEpicStatusCascadeWithIfMatch(epic.id, epic.version + 1, "done");
  expect(await check(128)).toMatchObject({ status: "archived", epicId: epic.id, taskIds });
  const missing = await idea("show", "missing", "--json");
  expect(JSON.parse(renderShellResult(missing, "json"))).toMatchObject({
    ok: false, error: { code: "not_found" }, data: { ideaId: "missing" },
  });
});

test("scoped CLI roles can read discussions and cannot write ideas", async () => {
  const { cwd, capture, idea } = fixture();
  const { id } = await capture(openIdea.title);
  const scoped = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/index.ts"), "--json", "idea", ...args], {
      cwd, env: { ...process.env, TREKOON_ROLE_FILE: join(cwd, "scoped.role") },
    });
    const output = (result.exitCode === 0 ? result.stdout : result.stderr).toString();
    expect(output).not.toContain("scoped.role");
    const envelope = JSON.parse(output);
    expect(envelope.ok).toBe(result.exitCode === 0);
    return envelope;
  };
  expect(scoped("list").data).toMatchObject({ ideas: [{ id }] });
  expect(scoped("show", id).data).toMatchObject({ idea: { id, revision: 1, comments: [] } });
  for (const args of [["create", "New"], ["edit", id, "--title", "New"], ["comment", id, "--text", "New"], ["archive", id]]) {
    expect(scoped(...args).error.code).toBe("permission_denied");
  }
  expect((await idea("list")).data).toMatchObject({ ideas: [{ id, revision: 1 }] });
});

test("idea output redacts credentials and private links but keeps local paths for planners", async () => {
  const { idea } = fixture();
  const secret = "never-print-this";
  const created = await idea("create", `token=${secret}`, "--description", `https://example.org/doc?key=${secret}`);
  const { id } = (created.data as { idea: IdeaRecord }).idea;
  const posted = await idea("comment", id, "--text", `Basic filters\nBearer ${secret}\n/Users/me/app/src/board.ts`);
  expect(posted.data).toMatchObject({ comment: { text: "Basic filters\nBearer REDACTED\n/Users/me/app/src/board.ts" } });
  expect((await idea("show", id)).human).toContain("/Users/me/app/src/board.ts");
  for (const result of [created, posted, await idea("list"), await idea("show", id),
    await idea("show", `token=${secret}`), await idea("create", `--token=${secret}`)]) {
    for (const mode of ["human", "json", "toon"] as const) expect(renderShellResult(result, mode)).not.toContain(secret);
  }
});
