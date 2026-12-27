import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

import { expect, test } from "bun:test";

// @ts-expect-error The board ships plain JavaScript.
import { copyIdeaPrompt } from "../../src/board/assets/components/IdeaPrompt.js";
import { startBoardServer } from "../../src/board/server";
import type { BoardSnapshot } from "../../src/board/snapshot";
import type { IdeaRecord, IdeaThread } from "../../src/domain/ideas";
import type { IdeaSelection, PilotPlan } from "../../src/planning/pilot-plan";
import { installedProject } from "./installed-project";

async function copySelection(snapshot: BoardSnapshot, selected: IdeaRecord[]): Promise<string[]> {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let prompt = "";
  try {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text: string) { prompt = text; },
    } });
    await copyIdeaPrompt({ dataset: { copyIdeaPrompt: "selection" }, parentElement: { querySelector: () => ({}) } }, {
      screen: "ideas", snapshot, selectedIdeaIds: new Set(selected.map(idea => idea.id)),
    });
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
  expect(prompt).toContain("trekoon --toon idea show <id>");
  const pasted: Pick<IdeaRecord, "id" | "title">[] = JSON.parse(prompt.split("\n")[1]!);
  expect(pasted).toHaveLength(selected.length);
  for (const { id, title } of selected) expect(pasted).toContainEqual({ id, title });
  return pasted.map(idea => idea.id);
}

test("board prompts become ready, unassigned epics from the latest selected discussions", async () => {
  const { cwd, run, file, installExamples } = installedProject("--toon");
  execFileSync("git", ["init", "-q"], { cwd });
  const board = startBoardServer({ cwd });
  try {
    const examples = await installExamples();
    async function api(path: string, body?: object) {
      const response = await fetch(`${board.origin}/api/${path}`, {
        headers: {
          cookie: `trekoon_board_session=${board.token}`, "content-type": "application/json",
          "x-trekoon-idempotency-key": crypto.randomUUID(),
        },
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      });
      expect(response.ok, `${path}: HTTP ${response.status}`).toBeTrue();
      return (await response.json()).data;
    }
    const capture = async (title: string): Promise<IdeaRecord> => (await api("ideas", { title })).idea;
    const comment = (id: string, text: string) => api(`ideas/${id}/comments`, { text });
    const snapshot = async (): Promise<BoardSnapshot> => (await api("snapshot")).snapshot;
    async function read(id: string): Promise<IdeaThread> {
      const { idea } = await run(null, ["idea", "show", id]);
      expect(idea).toEqual((await api(`ideas/${id}`)).idea);
      expect(idea.comments).toHaveLength(idea.commentCount);
      return idea;
    }
    const args = ["epic", "create", "--from-file", "plan.json", "--quality", "strict"];
    const preview = (failure?: string) => run(null, [...args, "--dry-run"], failure);
    const save = (failure?: string) => run(null, [...args, "--summary"], failure);
    async function unchanged<T>(operation: () => Promise<T>): Promise<T> {
      const before = await snapshot();
      const result = await operation();
      expect(await snapshot()).toEqual({ ...before, generatedAt: expect.any(Number) });
      return result;
    }
    async function importPlan(input: { ideas: IdeaSelection }, threads: IdeaThread[]): Promise<PilotPlan> {
      file("plan.json", input);
      const draft = await unchanged(preview);
      expect(draft).toMatchObject({ ideas: input.ideas, readiness: { status: "ready" }, fingerprint: expect.any(String) });
      const saved = await save();
      expect(saved).toMatchObject({ fingerprint: draft.fingerprint, ideas: input.ideas });
      const { pilot, ideas } = await run(null, ["epic", "show", saved.epic.id]);
      expect(ideas).toEqual(saved.ideas);
      for (const thread of threads) {
        const source = input.ideas.sources.find(item => item.ideaId === thread.id)!;
        const taskIds = source.taskKeys.map(key => pilot.tasks[key].id);
        expect(ideas.sources).toContainEqual({ ...source, taskIds });
        expect(await read(thread.id)).toEqual({
          ...thread, revision: thread.revision + 1, updatedAt: expect.any(Number),
          status: "planned", epicId: saved.epic.id, taskIds: taskIds.sort(),
        });
      }
      return pilot;
    }

    const filters = await capture("Remember board filters");
    const other = await capture("Email alerts");
    await comment(other.id, "Send a daily digest.");
    const control = await read(other.id);
    await comment(filters.id, "Remember filters per repository.");
    const [id] = await copySelection(await snapshot(), [filters]);
    await comment(filters.id, "Add Reset filters for the current repository.");
    const first = await read(id!);
    expect(first.comments.map(c => c.text)).toEqual(["Remember filters per repository.", "Add Reset filters for the current repository."]);

    // Adapt the installed filter example to the one selected discussion. Stop at preview.
    const draft = JSON.parse(examples("plan-ideas.md")[1]!);
    const selection = ({ id, revision }: IdeaThread) => ({
      selectedIds: [id], sources: [{ ideaId: id, revision, taskKeys: ["save", "reset"] }],
    });
    draft.ideas = selection(first);
    file("plan.json", draft);
    expect(await unchanged(preview)).toMatchObject({ readiness: { status: "ready" }, ideas: draft.ideas });
    expect((await snapshot()).epics).toEqual([]);

    await comment(first.id, "Suggestion: leave the search text alone on reset.");
    await comment(first.id, "Suggestion: clear the search text on reset.");
    expect(await unchanged(() => save("precondition_failed"))).toMatchObject({ ideaId: first.id, providedVersion: 3, currentVersion: 5 });
    const conflict = await read(first.id);
    expect(conflict.comments.slice(2).map(c => c.text)).toEqual([
      "Suggestion: leave the search text alone on reset.", "Suggestion: clear the search text on reset.",
    ]);
    const question = "Should Reset filters clear the search text?";
    draft.ideas = selection(conflict);
    draft.pilot.questions = [{ text: question, tasks: ["reset"] }];
    file("plan.json", draft);
    expect(await unchanged(() => save("invalid_input"))).toMatchObject({
      readiness: { status: "partial", tasks: { reset: [question] } },
    });

    await comment(first.id, "Keep the search text when using Reset filters.");
    const clarified = await read(first.id);
    const answer = clarified.comments.at(-1)!.text;
    draft.ideas = selection(clarified);
    draft.pilot.questions = [];
    draft.pilot.decisions = [answer];
    draft.pilot.tasks.reset.criteria.push({ id: "search", outcome: answer, proof: "Enter a query, reset filters and compare the search text." });
    const single = await importPlan(draft, [clarified]);
    expect(single.decisions).toEqual(["Keep the search text when using Reset filters."]);
    expect(single.tasks.save!.criteria).toMatchObject([
      { outcome: "Repositories keep distinct filters.", proof: "Reopen two repositories and compare filters." },
    ]);
    expect(single.tasks.reset!.criteria).toMatchObject([
      { outcome: "Reset clears only the current board.", proof: "Reset one board and reopen both boards." },
      { outcome: "Keep the search text when using Reset filters.", proof: "Enter a query, reset filters and compare the search text." },
    ]);
    const { epics: [saved] } = await snapshot();
    expect(await unchanged(() => save("invalid_state"))).toMatchObject({ status: "planned", epicId: saved!.id });

    const rows = await capture("Export tasks");
    const { idea: dates } = await run(null, ["idea", "create", "Format export dates", "--description", "For CSV files.\nUse UTC."]);
    const selectedIds = await copySelection(await snapshot(), [rows, dates]);
    await comment(rows.id, "Export only visible tasks.");
    await comment(dates.id, "Use ISO 8601 timestamps.");
    const threads = await Promise.all(selectedIds.map(read));
    const keyOf = ({ id }: IdeaThread) => id === rows.id ? "rows" : "dates";
    const sources = threads.map(t => ({ ideaId: t.id, revision: t.revision, taskKeys: [keyOf(t)] }));
    const tasks = threads.map(t => ({
      key: keyOf(t), title: t.title, description: [t.description, t.comments[0]!.text].filter(Boolean).join(" "),
    }));
    const checks = tasks.map(({ key, description }) => {
      const proof = key === "rows" ? "Hide a task and verify it is absent from the CSV." : "Compare a known instant across two time zones.";
      return [key, { criteria: [{ id: key, outcome: description, proof }] }];
    });
    const exportPlan = {
      title: "Export the filtered board as CSV", description: "The board has no filtered export.", tasks,
      ideas: { selectedIds, sources },
      pilot: {
        outcome: "Readers can export visible tasks with UTC dates.",
        criteria: [{ id: "csv", outcome: "The CSV reflects the view.", proof: "Compare the CSV with a filtered board." }],
        tasks: Object.fromEntries(checks),
      },
    };
    const grouped = await importPlan(exportPlan, threads);
    expect(grouped.tasks.rows!.criteria[0]!.outcome).toBe("Export only visible tasks.");
    expect(grouped.tasks.dates!.criteria[0]!.outcome).toBe("For CSV files.\nUse UTC. Use ISO 8601 timestamps.");
    const final = await snapshot();
    expect(final.epics).toHaveLength(2);
    expect(final.tasks).toHaveLength(4);
    for (const epic of final.epics) {
      expect(epic.status).toBe("todo");
      for (const task of epic.pilot!.tasks) expect(task).toMatchObject({ state: "ready", worker: null, submission: null });
    }
    for (const task of final.tasks) expect(task).toMatchObject({ status: "todo", owner: null });
    expect(JSON.stringify(final.epics)).not.toMatch(/Email alerts|daily digest/);
    expect(await read(other.id)).toEqual(control);
  } finally {
    board.stop();
    rmSync(cwd, { force: true, recursive: true });
  }
}, 30_000);
