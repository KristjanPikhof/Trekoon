import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { postConversation, replyToConversation } from "../../src/domain/conversation";
import { MutationService } from "../../src/domain/mutation-service";
import { type PilotRole, readRole } from "../../src/pilot/role";
import { openFixture } from "../pilot/fixture";

const tasks = {
  source: ["Choose exercise sets", "Teachers can pick a topic and difficulty.", "Robin"],
  layout: ["Lay out the worksheet", "A heading and name line fit on the first page.", "Noor"],
  answers: ["Prepare answer keys", "Answers use the same numbering as the exercises.", "Eli"],
  fonts: ["Embed print fonts", "Fractions print correctly without a network connection.", "Iris"],
  margins: ["Check page margins", "The page number clears the printer margin.", "Ben"],
  export: ["Export a printable worksheet", `The teacher needs to print an exercise sheet for the class and keep a separate answer key. Both files must use the same exercise order. Reopening the worksheet must not change any numbers.

Start with a short set of exercises that fits on one page. Leave space for a name and a date. Keep the question number with the first line of the prompt.

Try a longer set with diagrams and fractions. When the remaining space is too small for a diagram, move the entire exercise to the next page. Keep diagrams inside the printable area.

Export the student copy first, then export the key. Compare the page headings, question numbers and final lines with the preview. Check that the student copy contains no solutions.

Repeat the comparison in landscape orientation. Include a narrow printer margin and an exercise that takes up almost the entire page. Record the page count for both files.`, "Luna"],
  preview: ["Match preview to print", "Page breaks match the downloaded worksheet.", "Theo"],
  save: ["Save the selected exercises", "An interrupted draft reopens in the same order.", "Aya"],
  mobile: ["Fit the phone preview", "A narrow screen shows the whole print area.", "June"],
  keyboard: ["Navigate with the keyboard", "Teachers can reach each preview page by keyboard.", "Oren"],
  copies: ["Print a class set", "Every student copy omits the answer key.", "Pia"],
  share: ["Share a read-only copy", "A shared link opens the saved draft without editing.", "Sam"],
  publish: ["Publish the teacher guide", "The guide covers both print and share.", "Zara"],
} as const;
type Key = keyof typeof tasks;
const keys = Object.keys(tasks) as Key[];
const edges: [Key, Key][] = [
  ["preview", "export"], ["mobile", "preview"], ["keyboard", "preview"], ["copies", "preview"],
  ["share", "save"], ["publish", "preview"], ["publish", "save"],
];
export const worksheetPlan = {
  title: "Printable worksheets",
  description: "Teachers currently have to copy exercises into a separate document before printing.",
  tasks: keys.map(key => ({ key, title: tasks[key][0], description: tasks[key][1] })),
  subtasks: [{ key: "key", parent: "@export", title: "Compare student and teacher copies", description: "Check question numbers." }],
  deps: edges.map(([source, dependsOn]) => ({ source: "@" + source, dependsOn: "@" + dependsOn })),
  pilot: {
    outcome: "Teachers can preview, print and share a worksheet with a separate answer key.",
    constraints: ["The student copy must never include solutions."],
    criteria: [{ id: "print", outcome: "Print and preview agree.", proof: "Compare the complete class set." }],
    tasks: Object.fromEntries(keys.map(key => [key, {
      independentReview: key === "export",
      criteria: [{ id: "result", outcome: key === "export" ? "All questions fit inside the page." : tasks[key][1],
        proof: key === "export" ? "Compare the long worksheet in portrait and landscape with the teacher key." : "Exercise the teacher workflow." }],
    }])),
    deliverables: edges.map(([source, dependsOn]) => ({ source, dependsOn, result: tasks[dependsOn][0].toLowerCase() })),
  },
};

// Synchronous steps also work in a standalone browser harness, outside bun:test.
function at<T>(time: string, run: () => T): T {
  const now = Date.now;
  const stamp = Date.parse("2026-12-23T" + time + "+02:00");
  Date.now = () => stamp;
  try { return run(); } finally { Date.now = now; }
}

export function openWorksheetFixture({ discussion = true, plan = worksheetPlan } = {}) {
  const f = at("09:00:00", () => openFixture(plan, "Paper Studio"));
  mkdirSync(join(f.cwd, ".trekoon/evidence"));
  const mutations = new MutationService(f.db, f.cwd);
  const ordinary = at("08:00:00", () => {
    mutations.createEpic({ title: "Autumn handbook", description: "The autumn edition was printed.", status: "done" });
    mutations.createEpic({ title: "Lesson library", description: "Collect useful lesson plans.", status: "in_progress" });
    const epic = mutations.createEpic({ title: "Reading log", description: "Keep track of this week's reading.", status: "in_progress" });
    const task = mutations.createTask({ epicId: epic.id, title: "Save reading position", description: "Remember the last paragraph.", owner: "Jo" });
    mutations.updateTask(task.id, { status: "in_progress" });
    return epic;
  });
  const ids = Object.fromEntries(keys.map(key => [key, f.graph.pilot!.tasks[key]!.id])) as Record<Key, string>;
  const workers: Partial<Record<Key, PilotRole>> = {};
  const submissions: Partial<Record<Key, string>> = {};
  const revisions = new Map<Key, number>();
  const artifact = (key: Key) => ".trekoon/evidence/" + key + "-" + revisions.get(key) + ".txt";
  function start(key: Key): PilotRole {
    const role = f.worker(key, tasks[key][2]);
    workers[key] = role;
    f.call(role, "claim");
    return role;
  }
  function submit(key: Key, summary: string = tasks[key][0]): string {
    revisions.set(key, (revisions.get(key) ?? 0) + 1);
    writeFileSync(join(f.cwd, artifact(key)), summary);
    const result = f.call(workers[key]!, "submit", { input: {
      criteriaRevision: 1, artifact: artifact(key), summary, evidence: { result: key === "export"
        ? "note: Compared page breaks in a 36-question worksheet. The answer key follows the same order. No solutions appear on the student sheet."
        : "note: " + tasks[key][1] },
    } });
    return submissions[key] = String(result.submission);
  }
  function accept(key: Key): void {
    const ref = submissions[key]!;
    f.call(f.lead, "verify", { task: key, ref, target: artifact(key),
      input: { submissionId: ref, checks: { result: { pass: "Checked the teacher workflow with both copies." } } } });
  }
  const reviewerFile = join(f.cwd, "reviewer.role");
  const steps = {
    returned() {
      at("10:00:00", () => {
        for (const key of keys.slice(0, 5)) { start(key); submit(key); accept(key); }
        const author = start("export");
        f.call(author, "subtask", { ref: f.graph.subtasks[0]!.id, text: "All 36 exercise numbers match." });
        if (!discussion) return;
        const question = postConversation(f.db, f.cwd, { epicId: f.id, taskId: ids.export, kind: "question",
          text: "Will the answer key print separately?", requestId: "question" });
        replyToConversation(f.db, f.cwd, { epicId: f.id, replyTo: question.id, requestId: "reply",
          text: "Yes. Only the teacher copy includes solutions." }, { kind: "owner", name: author.name });
      });
      at("11:00:00", () => {
        const ref = submit("export", "Exported both copies in portrait.");
        f.call(f.lead, "reviewer", { task: "export", name: "Rae", roleOut: reviewerFile });
        f.call(readRole(reviewerFile), "review", { ref, decision: "request-changes", criterion: "result", text: "The last exercise is clipped." });
        f.call(f.lead, "return", { task: "export", ref, criterion: "result", text: "Move the last exercise onto a new page." });
      });
    },
    corrected() {
      at("12:00:00", () => {
        const ref = submit("export", "Kept the final exercise together on a fresh page.");
        f.call(readRole(reviewerFile), "review", { ref, decision: "approve", text: "The last exercise fits." });
      });
    },
    six() {
      at("13:00:00", () => { accept("export"); start("preview"); start("save"); });
    },
    reopened() {
      at("14:00:00", () => f.call(f.lead, "reopen", { task: "export", text: "Landscape printing cuts off the diagram and hides the page number." }));
    },
    recovered() {
      at("15:00:00", () => {
        const ref = submit("export", "Resized the diagram to fit in landscape.");
        f.call(readRole(reviewerFile), "review", { ref, decision: "approve", text: "The entire diagram is visible." });
        accept("export");
        f.call(f.lead, "continue", { task: "preview", ref: "export", text: "The corrected export matches the preview." });
      });
    },
    accepted() {
      at("17:00:00", () => {
        for (const key of keys.slice(6)) {
          if (!workers[key]) start(key);
          submit(key);
          if (key !== "publish") accept(key);
        }
      });
      at("18:41:49", () => accept("publish"));
    },
    closed() {
      at("18:48:18", () => {
        writeFileSync(join(f.cwd, ".trekoon/evidence/print-check.txt"), "Portrait and landscape matched.");
        f.call(f.lead, "close", { input: { version: f.call(f.lead, "resume").version,
          revision: "Worksheet build 3", observed: "Both copies match the preview. Physical printers were not tested.",
          proof: { print: ".trekoon/evidence/print-check.txt" } } });
      });
    },
  };
  let next = 0;
  const sequence = Object.keys(steps) as (keyof typeof steps)[];
  function advanceTo(step: keyof typeof steps): void {
    const index = sequence.indexOf(step);
    if (index < next - 1 || index < 0) throw Error("Worksheet steps must run in order.");
    while (next <= index) steps[sequence[next++]!]();
  }
  return { ...f, ids, ordinary, workers, advanceTo };
}
