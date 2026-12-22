import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, expect, test } from "bun:test";

import { startBoardServer } from "../../src/board/server";
import type { ConversationMessage } from "../../src/domain/conversation";
import { MutationService } from "../../src/domain/mutation-service";
import { openTrekoonDatabase } from "../../src/storage/database";
import { openFixture } from "../pilot/fixture";

const cleanups: (() => void)[] = [];
afterEach(() => { for (const close of cleanups.splice(0).reverse()) close(); });

function cli(cwd: string, args: string[], roleFile?: string) {
  const env = { ...process.env, TREKOON_ROLE_FILE: roleFile ?? "" };
  const result = Bun.spawnSync([process.execPath, resolve(import.meta.dir, "../../src/index.ts"), "--json", ...args], { cwd, env });
  const envelope = JSON.parse((result.exitCode === 0 ? result.stdout : result.stderr).toString());
  expect(result.exitCode === 0).toBe(envelope.ok);
  return envelope;
}

function board(cwd: string, epicId: string) {
  const server = startBoardServer({ cwd });
  cleanups.push(() => server.stop());
  const url = server.origin + "/api/epics/" + epicId + "/conversation";
  const headers = { authorization: "Bearer " + server.token, "content-type": "application/json" };
  return {
    async ask(text: string, taskId: string | null, recipient: string, kind = recipient === "lead" ? "lead" : "owner") {
      const response = await fetch(url, { method: "POST",
        headers: { ...headers, "x-trekoon-idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({ kind: "question", text, taskId,
          expectedRecipient: { kind, name: recipient } }),
      });
      expect(response.ok).toBe(true);
      return (await response.json()).data.message.id as string;
    },
    async reload(): Promise<ConversationMessage[]> {
      const response = await fetch(url, { headers });
      expect(response.ok).toBe(true);
      return (await response.json()).data.messages;
    },
  };
}

test("ordinary board questions reach the named owner or lead and survive independent CLI check-ins", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-ordinary-delivery-"));
  const storage = openTrekoonDatabase(cwd);
  cleanups.push(() => { storage.close(); rmSync(cwd, { recursive: true, force: true }); });
  const tracker = new MutationService(storage.db, cwd);
  const epic = tracker.createEpic({ title: "Guide", description: "Ship a guide." });
  const ada = tracker.createTask({ epicId: epic.id, title: "Review", description: "Read it.", owner: "Ada" });
  const open = tracker.createTask({ epicId: epic.id, title: "Plan", description: "List chapters." });
  const thread = board(cwd, epic.id);
  const general = await thread.ask("When do we publish?", null, "lead");
  const unassigned = await thread.ask("Who will plan?", open.id, "lead");
  const q = await thread.ask("Which chapter?", ada.id, "Ada");
  const session = ["session", "--epic", epic.id];
  const reply = ["epic", "reply", epic.id, "--ref", q, "--text", "Chapter three.", "--request-id", "chapter"];
  expect(cli(cwd, session).data.boardInbox).toMatchObject({ label: "Lead inbox", questions: [{ id: general }, { id: unassigned }] });
  expect(cli(cwd, [...session, "--owner", "Lin"]).data.boardInbox.questions).toEqual([]);
  expect(cli(cwd, ["task", "brief", ada.id]).data.boardInbox).toBeUndefined();
  expect(cli(cwd, ["task", "brief", ada.id, "--owner", "Ada"]).data.boardInbox.questions).toMatchObject([{ id: q }]);
  const check = () => cli(cwd, [...session, "--owner", "Ada"]).data.boardInbox;
  expect(check()).toEqual(check());
  expect(check().questions).toMatchObject([{ id: q, delivery: "addressed" }]);
  expect(cli(cwd, [...session, "--owner"]).error.code).toBe("invalid_input");
  expect(cli(cwd, reply).error.code).toBe("invalid_input");
  expect(cli(cwd, [...reply, "--owner", "Lin"]).error.code).toBe("permission_denied");
  expect(cli(cwd, [...reply, "--lead"]).error.code).toBe("permission_denied");
  const first = cli(cwd, [...reply, "--owner", "Ada"]);
  expect(first).toMatchObject({ ok: true, command: "epic.reply", data: { message: { replyTo: q, author: "Ada" } } });
  expect(cli(cwd, [...reply, "--owner", "Ada"]).data).toEqual(first.data);
  expect(check().questions).toEqual([]);
  expect((await thread.reload()).filter(m => m.replyTo === q)).toEqual([first.data.message]);

  const forwarded = await thread.ask("Any corrections?", ada.id, "Ada");
  tracker.updateTask(ada.id, { owner: "Lin" });
  expect(cli(cwd, [...session, "--owner", "Lin"]).data.boardInbox.questions).toEqual([]);
  expect(cli(cwd, session).data.boardInbox.questions.at(-1)).toMatchObject({ id: forwarded, recipient: "Ada", delivery: "lead_fallback" });
  const answer = cli(cwd, ["epic", "reply", epic.id, "--ref", forwarded, "--text", "One typo.", "--request-id", "typo", "--lead"]);
  expect(answer.data.message.author).toBe("lead");
  expect(cli(cwd, ["task", "show", ada.id]).data.task.status).toBe(ada.status);

  // An owner named "lead" still answers in the owner role.
  tracker.updateTask(ada.id, { owner: "lead" });
  const namedLead = await thread.ask("What is missing?", ada.id, "lead", "owner");
  const sameName = ["epic", "reply", epic.id, "--ref", namedLead, "--text", "The index.", "--request-id", "index"];
  expect(cli(cwd, [...sameName, "--owner", "lead"]).ok).toBe(true);
  expect(cli(cwd, [...sameName, "--lead"]).error.code).toBe("permission_denied");
});

test("pilot board replies verify the current scoped role, retain private inboxes and leave status and revision alone", async () => {
  const f = openFixture();
  cleanups.push(f.close);
  const ada = f.worker("api", "Ada");
  const lin = f.worker("docs", "Lin");
  const leadFile = join(f.cwd, "lead");
  const adaFile = join(f.cwd, "Ada.role");
  const linFile = join(f.cwd, "Lin.role");
  const reviewerFile = join(f.cwd, "reviewer.role");
  f.call(f.lead, "reviewer", { task: "api", name: "Reviewer", roleOut: reviewerFile });
  const thread = board(f.cwd, f.id);
  const resume = ["pilot", "resume", f.id];
  const original = cli(f.cwd, resume, adaFile).data;
  const q = await thread.ask("Which response field?", ada.taskId, "Ada");
  const general = await thread.ask("What is the deadline?", null, "lead");
  const reply = ["epic", "reply", f.id, "--ref", q, "--text", "Use expiresAt.", "--request-id", "field"];
  for (const role of [undefined, linFile, leadFile, reviewerFile]) {
    expect(cli(f.cwd, reply, role).error.code).toBe("permission_denied");
  }
  expect(cli(f.cwd, [...reply, "--owner", "Ada"], linFile).error.code).toBe("invalid_input");
  expect(cli(f.cwd, resume, reviewerFile).data.boardInbox).toBeUndefined();
  expect(cli(f.cwd, ["session", "--epic", f.id, "--owner", "Ada"]).data.boardInbox).toBeUndefined();
  expect(cli(f.cwd, ["task", "brief", ada.taskId!, "--owner", "Ada"]).data.boardInbox).toBeUndefined();
  expect(cli(f.cwd, resume, linFile).data.boardInbox.questions).toEqual([]);
  expect(cli(f.cwd, resume, leadFile).data.boardInbox.questions).toMatchObject([{ id: general }]);
  const current = cli(f.cwd, resume, adaFile).data;
  expect(current.boardInbox.questions).toMatchObject([{ id: q }]);
  expect(cli(f.cwd, [...resume, "--summary"], adaFile).data.boardInbox).toEqual(current.boardInbox);
  expect(cli(f.cwd, ["pilot", "brief", f.id], adaFile).data.boardInbox).toEqual(current.boardInbox);
  const first = cli(f.cwd, reply, adaFile);
  expect(first.data.message).toMatchObject({ author: "Ada", replyTo: q, taskId: ada.taskId });
  expect(cli(f.cwd, reply, adaFile).data).toEqual(first.data);
  expect((await thread.reload()).filter(m => m.replyTo === q)).toEqual([first.data.message]);
  const after = cli(f.cwd, resume, adaFile).data;
  expect(after).toMatchObject({ state: original.state, revision: original.revision, inbox: original.inbox, boardInbox: { questions: [] } });

  const next = await thread.ask("Which retry delay?", ada.taskId, "Ada");
  f.call(f.lead, "assign", { task: "api", ref: String(after.revision), name: "Lin", roleOut: join(f.cwd, "replacement") });
  const fallback = ["epic", "reply", f.id, "--ref", next, "--text", "One second.", "--request-id", "delay"];
  expect(cli(f.cwd, fallback, adaFile).error.code).toBe("permission_denied");
  expect(cli(f.cwd, fallback, linFile).error.code).toBe("permission_denied");
  expect(cli(f.cwd, resume, join(f.cwd, "replacement")).data.boardInbox.questions).toEqual([]);
  expect(cli(f.cwd, resume, leadFile).data.boardInbox.questions.at(-1)).toMatchObject({ id: next, recipient: "Ada", delivery: "lead_fallback" });
  expect(cli(f.cwd, fallback, leadFile).data.message.author).toBe("lead");
  expect(cli(f.cwd, ["task", "show", lin.taskId!]).ok).toBe(true);
});
