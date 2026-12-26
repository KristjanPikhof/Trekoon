import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { preserveFormState } from "../../src/board/assets/components/Component.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderTaskSurface } from "../../src/board/assets/components/Inspector.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { taskNavigation } from "../../src/board/assets/components/TaskModal.js";
// @ts-expect-error Untyped browser asset module is exercised directly in tests.
import { renderReadingBrief } from "../../src/board/assets/components/helpers.js";

type MockControl = {
  tagName: string;
  id: string;
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  form: MockForm;
  name: string | null;
  type: string | null;
  dataControlId: string | null;
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
  matches: (selector: string) => boolean;
  closest: () => MockForm;
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
};

type MockForm = {
  id: string;
  identity: string;
  controls: MockControl[];
  hasAttribute: (name: string) => boolean;
  getAttribute: (name: string) => string | null;
  matches: (selector: string) => boolean;
  closest: () => MockForm;
  querySelectorAll: (selector: string) => MockControl[];
};

type FormSeed = {
  identity: string;
  controls: Array<{
    tagName: "INPUT" | "TEXTAREA" | "SELECT";
    name: string;
    value: string;
    dataControlId?: string;
    type?: string;
  }>;
};

function createForm(identity: string, controls: FormSeed["controls"]): MockForm {
  const form: MockForm = {
    id: "",
    identity,
    controls: [],
    hasAttribute(name: string) {
      return name === "data-form-id";
    },
    getAttribute(name: string) {
      return name === "data-form-id" ? identity : null;
    },
    matches(selector: string) {
      return selector.includes("[data-form-id]") || selector.includes("form");
    },
    closest() {
      return form;
    },
    querySelectorAll(selector: string) {
      return selector === "input, textarea, select" ? form.controls : [];
    },
  } satisfies MockForm;

  form.controls = controls.map((control) => ({
    tagName: control.tagName,
    id: "",
    value: control.value,
    selectionStart: control.tagName === "SELECT" ? null : control.value.length,
    selectionEnd: control.tagName === "SELECT" ? null : control.value.length,
    form,
    name: control.name,
    type: control.type ?? null,
    dataControlId: control.dataControlId ?? null,
    getAttribute(name: string) {
      if (name === "name") return this.name;
      if (name === "type") return this.type;
      if (name === "data-control-id") return this.dataControlId;
      if (name === "id") return this.id || null;
      return null;
    },
    hasAttribute(name: string) {
      return this.getAttribute(name) !== null;
    },
    matches() {
      return false;
    },
    closest() {
      return form;
    },
    focus() {},
    setSelectionRange(start: number, end: number) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  }));

  return form;
}

function createMockContainer(forms: FormSeed[]) {
  let currentForms = forms.map((form) => createForm(form.identity, form.controls));

  const container = {
    ownerDocument: { body: {} },
    querySelectorAll(selector: string) {
      if (selector === "input, textarea, select") {
        return currentForms.flatMap((form) => form.controls);
      }

      if (selector.includes("[data-form-id]")) {
        return currentForms;
      }

      return [];
    },
    setForms(nextForms: FormSeed[]) {
      currentForms = nextForms.map((form) => createForm(form.identity, form.controls));
    },
  } as unknown as HTMLElement & {
    ownerDocument: { body: object };
    setForms: (nextForms: FormSeed[]) => void;
    querySelectorAll: (selector: string) => Array<MockForm | MockControl>;
  };

  return {
    container,
    getControl(formIdentity: string, controlName: string) {
      const form = currentForms.find((candidate) => candidate.identity === formIdentity);
      const control = form?.controls.find((candidate) => candidate.name === controlName);
      if (!control) {
        throw new Error(`Missing control ${formIdentity}:${controlName}`);
      }
      return control;
    },
  };
}

describe("task create-form preservation", () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      Reflect.deleteProperty(globalThis, "document");
      return;
    }

    globalThis.document = originalDocument;
  });

  test("preserves in-progress drafts on same-task rerenders", () => {
    globalThis.document = { activeElement: null } as Document;
    const { container, getControl } = createMockContainer([
      {
        identity: "task-create-subtask:task-1",
        controls: [
          { tagName: "INPUT", name: "title", value: "Draft subtask", dataControlId: "subtask-title" },
          { tagName: "TEXTAREA", name: "description", value: "Keep this draft", dataControlId: "subtask-description" },
        ],
      },
    ]);

    preserveFormState(container, () => {
      container.setForms([
        {
          identity: "task-create-subtask:task-1",
          controls: [
            { tagName: "INPUT", name: "title", value: "", dataControlId: "subtask-title" },
            { tagName: "TEXTAREA", name: "description", value: "", dataControlId: "subtask-description" },
          ],
        },
      ]);
    });

    expect(getControl("task-create-subtask:task-1", "title").value).toBe("Draft subtask");
    expect(getControl("task-create-subtask:task-1", "description").value).toBe("Keep this draft");
  });

  test("skips restoring submitted create-form values after success", () => {
    globalThis.document = { activeElement: null } as Document;
    const { container, getControl } = createMockContainer([
      {
        identity: "task-create-subtask:task-1",
        controls: [
          { tagName: "INPUT", name: "title", value: "Draft subtask", dataControlId: "subtask-title" },
          { tagName: "TEXTAREA", name: "description", value: "Keep this draft", dataControlId: "subtask-description" },
        ],
      },
      {
        identity: "task-dependency:task-1",
        controls: [{ tagName: "SELECT", name: "dependsOnId", value: "task-2", dataControlId: "dependency-target" }],
      },
    ]);

    preserveFormState(container, () => {
      container.setForms([
        {
          identity: "task-create-subtask:task-1",
          controls: [
            { tagName: "INPUT", name: "title", value: "", dataControlId: "subtask-title" },
            { tagName: "TEXTAREA", name: "description", value: "", dataControlId: "subtask-description" },
          ],
        },
        {
          identity: "task-dependency:task-1",
          controls: [{ tagName: "SELECT", name: "dependsOnId", value: "", dataControlId: "dependency-target" }],
        },
      ]);
    }, {
      resetFormIds: [
        "form:task-create-subtask:task-1",
        "form:task-dependency:task-1",
      ],
    });

    expect(getControl("task-create-subtask:task-1", "title").value).toBe("");
    expect(getControl("task-create-subtask:task-1", "description").value).toBe("");
    expect(getControl("task-dependency:task-1", "dependsOnId").value).toBe("");
  });
});

describe("task detail review surface", () => {
  const epic = { id: "epic-1", title: "Board polish" };
  const task = {
    id: "task-1",
    epicId: "epic-1",
    title: "Ship read-first task modal",
    description: "Summarize the work before exposing edit controls.",
    status: "blocked",
    blockedBy: ["task-2"],
    blocks: ["task-3"],
    subtasks: [
      {
        id: "subtask-1",
        taskId: "task-1",
        title: "Preserve form state",
        description: "Keep drafts and focus stable during rerenders.",
        status: "in_progress",
      },
    ],
    updatedAt: 1_780_901_000_000,
  };

  const snapshot = {
    tasks: [
      task,
      {
        id: "task-2",
        epicId: "epic-1",
        title: "Resolve blocker",
        description: "Dependency context",
        status: "todo",
      },
      {
        id: "task-3",
        epicId: "epic-1",
        title: "Follow-up",
        description: "",
        status: "todo",
      },
    ],
    subtasks: task.subtasks,
    dependencies: [],
  };

  test("a single result and a linked task outside the results have no neighbors", () => {
    const only = taskNavigation(task, [task]);
    expect(only).toEqual({ position: "Task 1 of 1", previous: undefined, next: undefined });
    expect(renderTaskSurface({ task, epic, snapshot }, only.position)).toContain("Task 1 of 1");
    for (const visible of [[], snapshot.tasks.slice(1)]) {
      expect(taskNavigation(task, visible)).toEqual({ position: "Outside current results" });
    }
  });

  test("shows the board label while keeping the original status in the editor", () => {
    for (const [state, raw, prerequisite, label] of [
      ["ready", "todo", false, "To do"],
      ["blocked", "todo", true, "Waiting"],
      ["blocked", "blocked", false, "Blocked"],
      ["done", "done", false, "Done"],
    ] as const) {
      const progress = { state, unfinishedPrerequisiteIds: prerequisite ? task.blockedBy : [] };
      const epic = { progress: { tasks: { [task.id]: progress } } };
      const html = renderTaskSurface({ task: { ...task, status: raw }, epic, snapshot });
      expect(html).toContain(`>${label}</span></dd>`);
      expect(html).toContain(`<option value="${raw}" selected>`);
    }
  });

  test("renders work brief, blockers, and subtasks before the full editor", () => {
    const html = renderTaskSurface({ task, epic, snapshot });
    expect(html).not.toContain("undefined");

    const workBriefIndex = html.indexOf("Work brief");
    const blockersIndex = html.indexOf('data-dependency-form="task-1"');
    const subtasksIndex = html.indexOf('data-create-subtask-form="task-1"');
    const editIndex = html.indexOf(">Edit task<");

    expect(workBriefIndex).toBeGreaterThan(-1);
    expect(blockersIndex).toBeGreaterThan(workBriefIndex);
    expect(subtasksIndex).toBeGreaterThan(blockersIndex);
    expect(editIndex).toBeGreaterThan(subtasksIndex);
  });

  test("separates labeled brief sections without splitting paths or ordinary continuation lines", () => {
    const description = "Check the printout.\r\nRead first: GUIDE.md\r\nhttps://example.test/a\nAt 12:30 bring <copies>.\n\n"
      + "Scope & limits:\nOnly the preview.\nVerify: bun test print.ts";
    const html = renderTaskSurface({ task: { ...task, description }, epic, snapshot, review: {} });
    expect(html.match(/data-reading-key="brief-\d+"/gu)).toHaveLength(4);
    expect(html).toContain("<h3>Read first</h3>");
    expect(html).toContain("<code>GUIDE.md</code>\nhttps://example.test/a\nAt 12:30 bring &lt;copies&gt;.");
    expect(html).toContain("<h3>Scope &amp; limits</h3>");
    expect(html).toContain("<p>Only the preview.</p>");
    expect(html).toContain("<h3>Verify</h3>");
    expect(html).toContain("<code>bun test print.ts</code>");
  });

  test("brief headings agree across views and standalone headings have no empty paragraph", () => {
    const intro = "Copy the results.\noutput: summary\nsrc/a: config\nDocs/API: guide";
    const description = intro + "\nScope & limits:\n\nCheck the heading.\nVerify:\nResult: Done";
    const html = renderTaskSurface({ task: { ...task, description }, epic, snapshot, review: {} });
    expect(html).toContain("<p>" + intro + "</p>");
    expect(html).toContain("<h3>Scope &amp; limits</h3>");
    expect(html).toContain("<h3>Verify</h3>");
    expect(html).not.toContain("<p></p>");
    expect(renderReadingBrief(description, "Full brief")).toContain('<p class="reader-summary">' + intro + "</p>");
  });

  test("keeps status correction fast while the full editor is collapsed", () => {
    const html = renderTaskSurface({ task, epic, snapshot });

    expect(html).toContain('data-form-id="task-status:task-1"');
    expect(html).not.toContain('type="hidden" name="description"');
    expect(html).not.toContain('type="hidden" name="title"');
    expect(html).toContain(">Update status</button>");
    const editor = html.match(/<details class="board-detail-edit[^>]*>/)?.[0];
    expect(editor).toBeDefined();
    expect(editor).not.toContain(" open");
  });

  test("uses compact task-detail controls for status and subtask actions", () => {
    const html = renderTaskSurface({ task, epic, snapshot });

    expect(html).toMatch(/<button[^>]+class="board-button board-button--primary"[^>]*>Update status<\/button>/);
    expect(html).toMatch(/<button[^>]+class="board-button board-button--primary"[^>]*>Add subtask<\/button>/);
    expect(html).toContain("board-related-actions");
    expect(html).toContain("board-related-status");
    expect(html).toContain('class="board-inline-action" data-open-subtask');
    expect(html).toContain('class="board-inline-action board-detail-action--danger" data-delete-subtask');
  });

  test("keeps related rows softly framed in modal detail", () => {
    const html = renderTaskSurface({ task, epic, snapshot });
    const cssSource = readFileSync(join(process.cwd(), "src/board/assets/styles/board.css"), "utf8");
    const relatedRule =
      cssSource.match(/\.board-detail-surface--modal \.board-related-item,[\s\S]+?padding-inline: 12px;\n\}/)?.[0] ?? "";

    expect(html).toContain("board-related-item");
    expect(cssSource).toContain(".board-detail-surface--modal .board-related-item");
    expect(relatedRule).toContain("border-radius: 10px;");
    expect(relatedRule).toContain("padding-inline: 12px;");
    expect(relatedRule).not.toContain("padding-inline: 0;");
    expect(relatedRule).not.toContain("padding-top: 0;");
  });

  test("keeps modal detail actions visually aligned with form controls", () => {
    const html = renderTaskSurface({ task, epic, snapshot });
    expect(html).toMatch(/<button[^>]+class="board-button board-button--primary[^"]*"[^>]*>Save task/);
    expect(html).toMatch(/<select class="board-field" name="status"/);
    const css = readFileSync(join(process.cwd(), "src/board/assets/styles/reading.css"), "utf8");
    for (const selector of [".board-button, .thread-send", '.board-field, input[type="search"], .thread-compose textarea']) {
      const rule = css.split(`.reader-shell :is(${selector}) {`)[1]?.split("}")[0] ?? "";
      expect(rule).toContain("min-height: 40px;");
      expect(rule).toContain("border-radius: 7px;");
    }
  });

  test("uses quiet rounded metadata chips in task detail", () => {
    const html = renderTaskSurface({ task, epic, snapshot });

    expect(html).toContain("rounded-full");
    expect(html).toContain("border-white/10");
    expect(html).not.toContain("rounded-md border border-[var(--board-border)] bg-white/[0.025]");
  });

  test("keeps full UUIDs available but hidden in task detail by default", () => {
    const html = renderTaskSurface({ task, epic, snapshot });

    expect(html).toContain(">IDs</summary>");
    expect(html).toContain(">Task UUID</dt>");
    expect(html).toContain(">Epic UUID</dt>");
    expect(html).toContain("task-1");
    expect(html).toContain("epic-1");
    expect(html).toMatch(/<details\b(?![^>]*\bopen\b)[^>]*>\s*<summary[^>]*>IDs<\/summary>/);
  });
});
