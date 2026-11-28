import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { runDep } from "../../src/commands/dep";
import { EPIC_PLAN_MAX_BYTES, runEpic } from "../../src/commands/epic";
import { runSubtask } from "../../src/commands/subtask";
import { runTask } from "../../src/commands/task";
import { openTrekoonDatabase } from "../../src/storage/database";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "trekoon-epic-"));
  tempDirs.push(workspace);
  return workspace;
}

async function createEpic(
  cwd: string,
  input: { title: string; description: string; status?: string },
): Promise<{ id: string; status: string; title: string }> {
  const args = ["create", "--title", input.title, "--description", input.description];
  if (input.status !== undefined) {
    args.push("--status", input.status);
  }

  const result = await runEpic({
    cwd,
    mode: "human",
    args,
  });

  expect(result.ok).toBeTrue();
  return (result.data as { epic: { id: string; status: string; title: string } }).epic;
}

interface StorageCounts {
  readonly epics: number;
  readonly tasks: number;
  readonly subtasks: number;
  readonly dependencies: number;
  readonly events: number;
}

interface PlanQualityIssueData {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly path: string;
  readonly message: string;
  readonly evidence: string;
  readonly remediation: string;
}

interface PlanQualityReportData {
  readonly mode: "warn" | "strict";
  readonly handoffReady: boolean;
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly total: number;
  };
  readonly coverage: {
    readonly taskCount: number;
    readonly subtaskCount: number;
    readonly tasksWithOwner: number;
    readonly tasksWithRequiredSections: number;
    readonly tasksWithSubtasks: number;
    readonly subtasksWithCompletion: number;
    readonly subtasksWithVerification: number;
  };
  readonly issues: readonly PlanQualityIssueData[];
}

function writeCompliantQualityPlan(
  cwd: string,
  deps: readonly { readonly source: string; readonly dependsOn: string }[] = [],
): string {
  const filename = "quality-plan.json";
  writeFileSync(
    join(cwd, filename),
    JSON.stringify({
      title: "Parser: normalize plan input for reliable execution",
      description: [
        "Goal: Make parser input normalization predictable for callers.",
        "In scope: Parser normalization, focused tests, documentation, review, and fixes.",
        "Out of scope: Network and billing behavior.",
        "Success: Valid input is normalized and malformed input returns invalid_input.",
        "Verification gates: Parser tests and TypeScript compilation pass before handoff.",
      ].join("\n"),
      tasks: [
        {
          key: "parser",
          title: "[Parser] normalize plan input to stable records",
          description: [
            "Target files: src/parser.ts, tests/parser.test.ts",
            "Read first: src/legacy-parser.ts validation flow",
            "Do not touch: src/billing/*",
            "Acceptance: Valid input returns normalized records and malformed input returns invalid_input.",
            "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and parser cases pass.",
            "Evidence: Append the command exit code and passing test count.",
            "Parallelism: This lane owns parser paths and is safe with docs work.",
          ].join("\n"),
          owner: "parser-lane",
        },
      ],
      subtasks: [
        {
          parent: "@parser",
          key: "parser-tests",
          title: "Add parser contract cases",
          description: [
            "Artifact: tests/parser.test.ts",
            "Completion: Success and malformed-input cases assert normalized output and error codes.",
            "Verify: run `bun test tests/parser.test.ts`; expect exit 0 and parser rows pass.",
          ].join("\n"),
        },
      ],
      deps,
    }),
  );
  return filename;
}

function writeIncompleteQualityPlan(cwd: string): string {
  const filename = "quality-plan.json";
  writeFileSync(
    join(cwd, filename),
    JSON.stringify({
      title: "Parser cleanup",
      description: "Improve parser behavior.",
      tasks: [
        {
          key: "parser",
          title: "Update parser",
          description: "Implement parser changes.",
        },
      ],
      subtasks: [
        {
          parent: "@parser",
          key: "parser-tests",
          title: "Add tests",
          description: "Add parser tests.",
        },
      ],
      deps: [],
    }),
  );
  return filename;
}

function readStorageCounts(cwd: string): StorageCounts {
  const storage = openTrekoonDatabase(cwd);
  try {
    return {
      epics: (storage.db.query("SELECT COUNT(*) AS count FROM epics;").get() as { count: number }).count,
      tasks: (storage.db.query("SELECT COUNT(*) AS count FROM tasks;").get() as { count: number }).count,
      subtasks: (storage.db.query("SELECT COUNT(*) AS count FROM subtasks;").get() as { count: number }).count,
      dependencies: (storage.db.query("SELECT COUNT(*) AS count FROM dependencies;").get() as { count: number }).count,
      events: (storage.db.query("SELECT COUNT(*) AS count FROM events;").get() as { count: number }).count,
    };
  } finally {
    storage.close();
  }
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("epic command", (): void => {
  test("requires description on create", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("creates uuid epic with default status", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });

    expect(result.ok).toBeTrue();
    const epic = (result.data as { epic: { id: string; status: string } }).epic;
    expect(epic.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(epic.status).toBe("todo");
  });

  test("create accepts task, subtask, and dep specs in one invocation", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "task-1|Build parser|Parser desc|todo",
        "--subtask",
        "@task-1|sub-1|Write tests|Test desc|todo",
        "--dep",
        "@task-1|@sub-1",
      ],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      epic: { id: string; title: string; description: string };
      tasks: Array<{ id: string; epicId: string; title: string; description: string }>;
      subtasks: Array<{ id: string; taskId: string; title: string; description: string }>;
      dependencies: Array<{ sourceId: string; dependsOnId: string }>;
      result: {
        mappings: Array<{ kind: string; tempKey: string; id: string }>;
        counts: { tasks: number; subtasks: number; dependencies: number };
      };
    };

    expect(data.epic.title).toBe("Roadmap");
    expect(data.epic.description).toBe("Top-level work");
    expect(data.tasks).toHaveLength(1);
    expect(data.tasks[0]).toMatchObject({ epicId: data.epic.id, title: "Build parser", description: "Parser desc" });
    expect(data.subtasks).toHaveLength(1);
    expect(data.subtasks[0]).toMatchObject({ taskId: data.tasks[0]?.id, title: "Write tests", description: "Test desc" });
    expect(data.dependencies).toMatchObject([
      { sourceId: data.tasks[0]?.id, dependsOnId: data.subtasks[0]?.id },
    ]);
    expect(data.result.mappings).toEqual([
      { kind: "task", tempKey: "task-1", id: data.tasks[0]?.id ?? "" },
      { kind: "subtask", tempKey: "sub-1", id: data.subtasks[0]?.id ?? "" },
    ]);
    expect(data.result.counts).toEqual({ tasks: 1, subtasks: 1, dependencies: 1 });
  });

  test("create sets owner from 5-field task spec", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "task-1|Build parser|Parser desc|todo|parser-lane",
        "--task",
        "task-2|Default status|Desc two||docs-lane",
      ],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as { tasks: Array<{ title: string; status: string; owner: string | null }> };
    expect(data.tasks).toMatchObject([
      { title: "Build parser", status: "todo", owner: "parser-lane" },
      { title: "Default status", status: "todo", owner: "docs-lane" },
    ]);
  });

  test("create rejects invalid status field in task spec", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "task-1|Build parser|Desc with shifted|field|lane",
      ],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Invalid status 'field'");
  });

  test("create --from-file builds graph with pipes and regex chars intact", async (): Promise<void> => {
    const cwd = createWorkspace();
    const hazardousDescription = String.raw`Search for currentUpdatedAt|updatedAt-ms and /stream\?token=\{token\} patterns. Also != operators.`;
    const planPath = join(cwd, "plan.json");
    writeFileSync(
      planPath,
      JSON.stringify({
        title: "Roadmap",
        description: "Top-level | piped description",
        tasks: [
          { key: "t1", title: "Task one", description: hazardousDescription, owner: "lane-1" },
          { key: "t2", title: "Task two", description: "Plain", status: "todo" },
        ],
        subtasks: [{ parent: "@t1", key: "t1-s1", title: "Sub one", description: "Sub | desc" }],
        deps: [{ source: "@t2", dependsOn: "@t1" }],
      }),
    );

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });
    expect(result.ok).toBeTrue();

    const data = result.data as {
      epic: { id: string };
      result: { counts: { tasks: number; subtasks: number; dependencies: number } };
    };
    expect(data.result.counts).toEqual({ tasks: 2, subtasks: 1, dependencies: 1 });

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", data.epic.id, "--view", "detail"] });
    const tree = (shown.data as {
      tree: { description: string; tasks: Array<{ title: string; description: string; owner?: string | null }> };
    }).tree;
    expect(tree.description).toBe("Top-level | piped description");
    expect(tree.tasks.find((task) => task.title === "Task one")?.description).toBe(hazardousDescription);
  });

  test("epic show preserves task owner in tree payload and compact human output", async (): Promise<void> => {
    const cwd = createWorkspace();
    const created = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "task-1|Build parser|Parser desc|todo|parser-lane",
      ],
    });
    const epicId = (created.data as { epic: { id: string } }).epic.id;

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", epicId] });

    expect(shown.ok).toBeTrue();
    const tree = (shown.data as { tree: { tasks: Array<{ owner: string | null }> } }).tree;
    expect(tree.tasks[0]?.owner).toBe("parser-lane");
    expect(shown.human).toContain("owner=parser-lane");
  });

  test("create --from-file rejects invalid JSON with invalid_input", async (): Promise<void> => {
    const cwd = createWorkspace();
    writeFileSync(join(cwd, "plan.json"), "{ not json");

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Invalid JSON");
  });

  test("create --from-file rejects unknown keys and missing fields", async (): Promise<void> => {
    const cwd = createWorkspace();
    writeFileSync(
      join(cwd, "plan.json"),
      JSON.stringify({
        title: "Roadmap",
        description: "desc",
        bogus: true,
        tasks: [{ key: "t1", title: "Task one" }],
      }),
    );

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Unknown key 'bogus'");
    expect(result.human).toContain("$.tasks[0].description");
  });

  test("create --from-file is mutually exclusive with inline specs", async (): Promise<void> => {
    const cwd = createWorkspace();
    writeFileSync(join(cwd, "plan.json"), JSON.stringify({ title: "Roadmap", description: "desc" }));

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", "plan.json", "--task", "t1|Title|Desc"],
    });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("mutually exclusive");
  });

  test("create --from-file rejects directories before reading", async (): Promise<void> => {
    const cwd = createWorkspace();
    mkdirSync(join(cwd, "plan-dir"));

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan-dir"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("must be a regular file");
    expect((result.data as { fileType: string }).fileType).toBe("non_regular");
  });

  test("create --from-file rejects oversized files before parsing", async (): Promise<void> => {
    const cwd = createWorkspace();
    writeFileSync(join(cwd, "plan.json"), "{".padEnd(EPIC_PLAN_MAX_BYTES + 1, "x"));

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("exceeds the maximum plan size");
    expect((result.data as { maxBytes: number; sizeBytes: number }).maxBytes).toBe(EPIC_PLAN_MAX_BYTES);
    expect((result.data as { sizeBytes: number }).sizeBytes).toBe(EPIC_PLAN_MAX_BYTES + 1);
  });

  test("create --from-file accepts valid small files under the cap", async (): Promise<void> => {
    const cwd = createWorkspace();
    writeFileSync(join(cwd, "plan.json"), JSON.stringify({ title: "Small", description: "desc" }));

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", "plan.json"] });

    expect(result.ok).toBeTrue();
    expect((result.data as { epic: { title: string } }).epic.title).toBe("Small");
  });

  test("create --from-file keeps plan quality checks opt-in", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeIncompleteQualityPlan(cwd);

    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", filename] });

    expect(result.ok).toBeTrue();
    expect(result.data).not.toHaveProperty("quality");
    expect(readStorageCounts(cwd)).toEqual({ epics: 1, tasks: 1, subtasks: 1, dependencies: 0, events: 3 });
  });

  test("create --quality warn reports issues and still creates the graph", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeIncompleteQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "warn"],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      quality: PlanQualityReportData;
      result: { counts: { tasks: number; subtasks: number; dependencies: number } };
    };
    expect(data.result.counts).toEqual({ tasks: 1, subtasks: 1, dependencies: 0 });
    expect(data.quality).toMatchObject({
      mode: "warn",
      handoffReady: false,
      summary: { errors: 14, warnings: 2, total: 16 },
      coverage: {
        taskCount: 1,
        subtaskCount: 1,
        tasksWithOwner: 0,
        tasksWithRequiredSections: 0,
        tasksWithSubtasks: 1,
        subtasksWithCompletion: 0,
        subtasksWithVerification: 0,
      },
    });
    for (const issue of data.quality.issues) {
      expect(Object.keys(issue).sort()).toEqual([
        "code",
        "evidence",
        "message",
        "path",
        "remediation",
        "severity",
      ]);
    }
    const issueLocations = data.quality.issues.map((issue) => ({
      code: issue.code,
      path: issue.path,
      severity: issue.severity,
    }));
    expect(issueLocations).toContainEqual({
      code: "plan_epic_contract_missing",
      path: "$.description",
      severity: "error",
    });
    expect(issueLocations).toContainEqual({
      code: "plan_task_contract_missing",
      path: "$.tasks[0].owner",
      severity: "error",
    });
    expect(issueLocations).toContainEqual({
      code: "plan_verification_not_runnable",
      path: "$.tasks[0].description",
      severity: "error",
    });
    expect(issueLocations).toContainEqual({
      code: "plan_subtask_not_closeable",
      path: "$.subtasks[0].description",
      severity: "error",
    });
    expect(issueLocations).toContainEqual({
      code: "plan_verification_not_runnable",
      path: "$.subtasks[0].description",
      severity: "error",
    });
    expect(result.human).toContain("Plan quality (warn): 14 error(s), 2 warning(s); handoff not ready.");
    expect(readStorageCounts(cwd)).toEqual({ epics: 1, tasks: 1, subtasks: 1, dependencies: 0, events: 3 });
  });

  test("create --quality strict blocks quality errors before writing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeIncompleteQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "strict"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error).toEqual({ code: "invalid_input", message: "Plan quality validation failed" });
    const data = result.data as { fromFile: string; quality: PlanQualityReportData };
    expect(data.fromFile).toBe(filename);
    expect(data.quality.mode).toBe("strict");
    expect(data.quality.handoffReady).toBeFalse();
    expect(data.quality.summary).toEqual({ errors: 14, warnings: 2, total: 16 });
    expect(data.quality.issues).toContainEqual(expect.objectContaining({
      code: "plan_task_contract_missing",
      path: "$.tasks[0].owner",
      severity: "error",
    }));
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --quality strict dry-run accepts a complete plan and writes nothing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeCompliantQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "strict", "--dry-run"],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as { dryRun: boolean; quality: PlanQualityReportData };
    expect(data.dryRun).toBeTrue();
    expect(data.quality).toEqual({
      mode: "strict",
      handoffReady: true,
      summary: { errors: 0, warnings: 0, total: 0 },
      coverage: {
        taskCount: 1,
        subtaskCount: 1,
        tasksWithOwner: 1,
        tasksWithRequiredSections: 1,
        tasksWithSubtasks: 1,
        subtasksWithCompletion: 1,
        subtasksWithVerification: 1,
      },
      issues: [],
    });
    expect(result.human).toContain("Plan quality (strict): 0 error(s), 0 warning(s); handoff ready.");
    expect(result.human).toContain("No changes written.");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --quality strict creates a complete plan with its report", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeCompliantQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "strict"],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      quality: PlanQualityReportData;
      result: { counts: { tasks: number; subtasks: number; dependencies: number } };
    };
    expect(data.result.counts).toEqual({ tasks: 1, subtasks: 1, dependencies: 0 });
    expect(data.quality).toEqual({
      mode: "strict",
      handoffReady: true,
      summary: { errors: 0, warnings: 0, total: 0 },
      coverage: {
        taskCount: 1,
        subtaskCount: 1,
        tasksWithOwner: 1,
        tasksWithRequiredSections: 1,
        tasksWithSubtasks: 1,
        subtasksWithCompletion: 1,
        subtasksWithVerification: 1,
      },
      issues: [],
    });
    expect(result.human).toContain("Plan quality (strict): 0 error(s), 0 warning(s); handoff ready.");
    expect(readStorageCounts(cwd)).toEqual({ epics: 1, tasks: 1, subtasks: 1, dependencies: 0, events: 3 });
  });

  test("create --quality warn retains its report on graph validation failure", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeCompliantQualityPlan(cwd, [
      { source: "@parser", dependsOn: "@parser" },
    ]);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "warn", "--dry-run"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    const data = result.data as { quality: PlanQualityReportData };
    expect(data.quality).toEqual({
      mode: "warn",
      handoffReady: true,
      summary: { errors: 0, warnings: 0, total: 0 },
      coverage: {
        taskCount: 1,
        subtaskCount: 1,
        tasksWithOwner: 1,
        tasksWithRequiredSections: 1,
        tasksWithSubtasks: 1,
        subtasksWithCompletion: 1,
        subtasksWithVerification: 1,
      },
      issues: [],
    });
    expect(result.human).toContain("Plan quality (warn): 0 error(s), 0 warning(s); handoff ready.");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --quality requires a mode value", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeCompliantQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toBe("Option --quality requires a value.");
    expect(result.data).toEqual({ code: "invalid_input", option: "quality" });
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --quality rejects unknown modes", async (): Promise<void> => {
    const cwd = createWorkspace();
    const filename = writeCompliantQualityPlan(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--from-file", filename, "--quality", "enforce"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Invalid --quality value 'enforce'");
    expect(result.data).toEqual({ value: "enforce", allowedValues: ["warn", "strict"] });
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --quality rejects inline plan input", async (): Promise<void> => {
    const cwd = createWorkspace();

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "desc", "--quality", "warn"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("--quality requires --from-file");
    expect(result.data).toEqual({ quality: "warn" });
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --dry-run validates and writes nothing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "desc",
        "--task",
        "t1|Task one|Desc one||lane-1",
        "--subtask",
        "@t1|t1-s1|Sub one|Sub desc",
        "--dep",
        "@t1|@t1-s1",
        "--dry-run",
      ],
    });

    expect(result.ok).toBeTrue();
    const data = result.data as {
      dryRun: boolean;
      counts: { tasks: number; subtasks: number; dependencies: number };
      tasks: Array<{ tempKey: string; owner: string | null; descriptionChars: number }>;
      warnings: string[];
    };
    expect(data.dryRun).toBeTrue();
    expect(data.counts).toEqual({ tasks: 1, subtasks: 1, dependencies: 1 });
    expect(data.tasks[0]).toMatchObject({ tempKey: "t1", owner: "lane-1" });
    expect(data.warnings).toEqual([]);
    expect(result.human).toContain("No changes written.");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --dry-run rejects missing inline title and writes nothing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--description", "desc", "--dry-run"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("title must be a non-empty string");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --dry-run rejects missing inline description and writes nothing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--dry-run"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("description must be a non-empty string");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --dry-run rejects invalid refs and leaves no partial graph", async (): Promise<void> => {
    const cases: Array<{ readonly name: string; readonly args: readonly string[]; readonly message: string }> = [
      {
        name: "unknown temp ref",
        args: ["--task", "t1|Task one|Desc one", "--dep", "@t1|@missing"],
        message: "Unknown temp key @missing",
      },
      {
        name: "missing bare id ref",
        args: ["--task", "t1|Task one|Desc one", "--dep", `@t1|${randomUUID()}`],
        message: "node not found",
      },
      {
        name: "duplicate dependency edge",
        args: ["--task", "a|Task A|Desc a", "--task", "b|Task B|Desc b", "--dep", "@b|@a", "--dep", "@b|@a"],
        message: "dependency batch contains duplicate edges",
      },
      {
        name: "dependency cycle",
        args: ["--task", "a|Task A|Desc a", "--task", "b|Task B|Desc b", "--dep", "@a|@b", "--dep", "@b|@a"],
        message: "dependency batch contains cycles",
      },
    ];

    for (const testCase of cases) {
      const cwd = createWorkspace();
      const result = await runEpic({
        cwd,
        mode: "toon",
        args: ["create", "--title", "Roadmap", "--description", "desc", ...testCase.args, "--dry-run"],
      });

      expect(result.ok, testCase.name).toBeFalse();
      expect(result.error?.code, testCase.name).toBe("invalid_input");
      expect(result.human, testCase.name).toContain(testCase.message);
      expect(readStorageCounts(cwd), testCase.name).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
    }
  });

  test("create --dry-run rejects wrong parent kind without mutating existing graph", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epic = await createEpic(cwd, { title: "Existing", description: "desc" });
    const task = await runTask({ cwd, mode: "toon", args: ["create", "--epic", epic.id, "--title", "Task", "--description", "desc"] });
    const taskId = (task.data as { task: { id: string } }).task.id;
    const subtask = await runSubtask({ cwd, mode: "toon", args: ["create", "--task", taskId, "--title", "Sub", "--description", "desc"] });
    const subtaskId = (subtask.data as { subtask: { id: string } }).subtask.id;
    const before = readStorageCounts(cwd);

    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "desc",
        "--subtask",
        `${subtaskId}|child|Child|Desc`,
        "--dry-run",
      ],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Subtask parent must resolve to a task");
    expect(readStorageCounts(cwd)).toEqual(before);
  });

  test("create --dry-run and real create agree on graph validity failures", async (): Promise<void> => {
    const invalidGraphArgs = [
      "create",
      "--title",
      "Roadmap",
      "--description",
      "desc",
      "--task",
      "a|Task A|Desc a",
      "--task",
      "b|Task B|Desc b",
      "--dep",
      "@a|@b",
      "--dep",
      "@b|@a",
    ];

    const dryRunCwd = createWorkspace();
    const dryRun = await runEpic({ cwd: dryRunCwd, mode: "toon", args: [...invalidGraphArgs, "--dry-run"] });
    const realCwd = createWorkspace();
    const real = await runEpic({ cwd: realCwd, mode: "toon", args: invalidGraphArgs });

    expect(dryRun.ok).toBeFalse();
    expect(real.ok).toBeFalse();
    expect(dryRun.error?.code).toBe(real.error?.code);
    expect((dryRun.data as { firstIssue: { type: string } }).firstIssue.type).toBe("cycle");
    expect((real.data as { firstIssue: { type: string } }).firstIssue.type).toBe("cycle");
    expect(readStorageCounts(dryRunCwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
    expect(readStorageCounts(realCwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --dry-run with a swallowed value fails instead of writing", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--dry-run", "true", "--title", "Roadmap", "--description", "desc"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("--dry-run takes no value");
    expect(readStorageCounts(cwd)).toEqual({ epics: 0, tasks: 0, subtasks: 0, dependencies: 0, events: 0 });
  });

  test("create --from-file - reads the plan from stdin verbatim", async (): Promise<void> => {
    const cwd = createWorkspace();
    const plan = JSON.stringify({
      title: "Stdin epic",
      description: "Created over stdin",
      tasks: [
        { key: "t1", title: "Task | with pipe", description: "regex \\d+ and | pipes stay verbatim", owner: "lane-1" },
        { key: "t2", title: "Task two", description: "Second" },
      ],
      deps: [{ source: "@t2", dependsOn: "@t1" }],
    });

    const entrypoint = join(import.meta.dir, "../../src/index.ts");
    const proc = Bun.spawn(["bun", "run", entrypoint, "epic", "create", "--from-file", "-", "--json"], {
      cwd,
      stdin: new TextEncoder().encode(plan),
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;

    expect(exitCode).toBe(0);
    const envelope = JSON.parse(stdout) as {
      ok: boolean;
      data: {
        tasks: Array<{ title: string; owner: string | null }>;
        result: { counts: { tasks: number; subtasks: number; dependencies: number } };
      };
    };
    expect(envelope.ok).toBeTrue();
    expect(envelope.data.result.counts).toEqual({ tasks: 2, subtasks: 0, dependencies: 1 });
    const titles = envelope.data.tasks.map((task) => task.title).sort();
    expect(titles).toEqual(["Task two", "Task | with pipe"]);
    expect(envelope.data.tasks.find((task) => task.title.includes("|"))?.owner).toBe("lane-1");
  });

  test("create --from-file - rejects oversized stdin", async (): Promise<void> => {
    const cwd = createWorkspace();
    const entrypoint = join(import.meta.dir, "../../src/index.ts");
    const proc = Bun.spawn(
      [
        "bash",
        "-lc",
        `python3 -c 'import sys; sys.stdout.write("{" + "x" * ${EPIC_PLAN_MAX_BYTES})' | bun run ${JSON.stringify(entrypoint)} epic create --from-file - --json`,
      ],
      {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(exitCode).toBe(1);
    const envelopeText = stdout.trim().length > 0 ? stdout : stderr;
    const envelope = JSON.parse(envelopeText) as { ok: boolean; error: { code: string }; data: { maxBytes: number; sizeBytes: number } };
    expect(envelope.ok).toBeFalse();
    expect(envelope.error.code).toBe("invalid_input");
    expect(envelope.data.maxBytes).toBe(EPIC_PLAN_MAX_BYTES);
    expect(envelope.data.sizeBytes).toBe(EPIC_PLAN_MAX_BYTES + 1);
  });

  test("waves groups tasks into topological layers with blockedBy", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "a|Task A|Desc a||lane-1",
        "--task",
        "b|Task B|Desc b||lane-2",
        "--task",
        "c|Task C|Desc c",
        "--task",
        "d|Task D|Desc d",
        "--dep",
        "@c|@a",
        "--dep",
        "@c|@b",
        "--dep",
        "@d|@c",
      ],
    });
    expect(result.ok).toBeTrue();
    const epicId = (result.data as { epic: { id: string } }).epic.id;
    const mappings = (result.data as { result: { mappings: Array<{ tempKey: string; id: string }> } }).result.mappings;
    const idByKey = new Map(mappings.map((mapping) => [mapping.tempKey, mapping.id]));

    const waves = await runEpic({ cwd, mode: "toon", args: ["waves", epicId] });
    expect(waves.ok).toBeTrue();

    const data = waves.data as {
      waveCount: number;
      waves: Array<{
        wave: number;
        tasks: Array<{ id: string; title: string; owner: string | null; ready: boolean; blockedBy: string[] }>;
      }>;
      summary: { taskCount: number; readyCount: number };
      warnings: Array<{ code: string }>;
    };

    expect(data.waveCount).toBe(3);
    expect(data.summary.taskCount).toBe(4);
    expect(data.summary.readyCount).toBe(2);
    expect(data.warnings).toEqual([]);

    const waveOne = data.waves[0]?.tasks.map((task) => task.title).sort();
    expect(waveOne).toEqual(["Task A", "Task B"]);
    expect(data.waves[1]?.tasks.map((task) => task.title)).toEqual(["Task C"]);
    expect(data.waves[2]?.tasks.map((task) => task.title)).toEqual(["Task D"]);

    const taskC = data.waves[1]?.tasks[0];
    expect(taskC?.ready).toBeFalse();
    expect(taskC?.blockedBy.sort()).toEqual([idByKey.get("a") ?? "", idByKey.get("b") ?? ""].sort());
    expect(taskC).not.toHaveProperty("blocks");

    const taskA = data.waves[0]?.tasks.find((task) => task.title === "Task A");
    expect(taskA?.ready).toBeTrue();
    expect(taskA?.owner).toBe("lane-1");

    expect(waves.human).toContain("Wave 1");
    expect(waves.human).toContain("Wave 3");
    expect(waves.human).toContain("Blocked by: Task C");
  });

  test("waves returns not_found for unknown epic", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "toon", args: ["waves", randomUUID()] });
    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("not_found");
  });

  test("create rolls back epic when temp-key refs are invalid", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "task-1|Build parser|Parser desc|todo",
        "--dep",
        "@task-1|@missing-subtask",
      ],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Unknown temp key @missing-subtask");

    const listed = await runEpic({ cwd, mode: "toon", args: ["list", "--all"] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { epics: unknown[] }).epics).toEqual([]);
  });

  test("create surfaces flat-namespace remediation on duplicate temp key", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "create",
        "--title",
        "Roadmap",
        "--description",
        "Top-level work",
        "--task",
        "shared-key|Build parser|Parser desc|todo",
        "--subtask",
        "@shared-key|shared-key|Write tests|Test desc|todo",
      ],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
    expect(result.human).toContain("Duplicate temp key 'shared-key'");
    expect(result.human).toContain("flat namespace");
    expect(result.human).toContain("prefix subtask temp keys with the parent task key");
  });

  test("expand surfaces flat-namespace remediation on duplicate temp key", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epic = await createEpic(cwd, { title: "Roadmap", description: "Top-level work" });

    const expanded = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "expand",
        epic.id,
        "--task",
        "shared-key|Build parser|Parser desc|todo",
        "--subtask",
        "@shared-key|shared-key|Write tests|Test desc|todo",
      ],
    });

    expect(expanded.ok).toBeFalse();
    expect(expanded.error?.code).toBe("invalid_input");
    expect(expanded.human).toContain("Duplicate temp key 'shared-key'");
    expect(expanded.human).toContain("flat namespace");
    expect(expanded.human).toContain("per epic expand");
  });

  test("epic show returns aggregate tree", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work", "--status", "backlog"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const createdTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "Task desc"],
    });
    const taskId = (createdTask.data as { task: { id: string } }).task.id;

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Write tests"],
    });

    const show = await runEpic({ cwd, mode: "toon", args: ["show", epicId, "--all"] });

    expect(show.ok).toBeTrue();
    const tree = (
      show.data as {
        tree: {
          id: string;
          status: string;
          description: string;
          tasks: Array<{ description: string; subtasks: Array<{ description: string }> }>;
        };
      }
    ).tree;
    expect(tree.id).toBe(epicId);
    expect(tree.status).toBe("backlog");
    expect(tree.description).toBe("Top-level work");
    expect(tree.tasks.length).toBe(1);
    expect(tree.tasks[0]?.subtasks.length).toBe(1);
    expect(tree.tasks[0]?.description).toBe("Task desc");
    expect(tree.tasks[0]?.subtasks[0]?.description).toBe("");
  });

  test("list defaults to table and supports compact view", async (): Promise<void> => {
    const cwd = createWorkspace();
    await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });

    const listedDefault = await runEpic({ cwd, mode: "human", args: ["list"] });
    expect(listedDefault.ok).toBeTrue();
    expect(listedDefault.human).toContain("ID");
    expect(listedDefault.human).toContain("TITLE");
    expect(listedDefault.human).toContain("STATUS");

    const listedCompact = await runEpic({ cwd, mode: "human", args: ["list", "--view", "compact"] });
    expect(listedCompact.ok).toBeTrue();
    expect(listedCompact.human).not.toContain("ID | TITLE | STATUS");
    expect(listedCompact.human).toContain("Roadmap");
  });

  test("expand rejects unknown temp keys without persisting partial mutations", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epic = await createEpic(cwd, { title: "Roadmap", description: "Top-level work" });

    const expanded = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "expand",
        epic.id,
        "--task",
        "task-1|Build parser|Parser desc|todo",
        "--subtask",
        "@missing-task|sub-1|Write tests|Test desc|todo",
      ],
    });

    expect(expanded.ok).toBeFalse();
    expect(expanded.error?.code).toBe("invalid_input");
    expect(expanded.human).toContain("Unknown temp key @missing-task");

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", epic.id, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { tree: { tasks: unknown[] } }).tree.tasks).toEqual([]);
  });

  test("expand rejects dependency cycles without persisting partial mutations", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epic = await createEpic(cwd, { title: "Roadmap", description: "Top-level work" });

    const expanded = await runEpic({
      cwd,
      mode: "toon",
      args: [
        "expand",
        epic.id,
        "--task",
        "task-1|Task A|Desc A|todo",
        "--task",
        "task-2|Task B|Desc B|todo",
        "--dep",
        "@task-1|@task-2",
        "--dep",
        "@task-2|@task-1",
      ],
    });

    expect(expanded.ok).toBeFalse();
    expect(expanded.error?.code).toBe("invalid_dependency");
    expect((expanded.data as { issues: Array<{ index: number; type: string }> }).issues).toMatchObject([
      { index: 1, type: "cycle" },
    ]);

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", epic.id, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { tree: { tasks: unknown[] } }).tree.tasks).toEqual([]);
  });

  test("expand rejects unexpected positional args before parsing specs", async (): Promise<void> => {
    const cwd = createWorkspace();
    const epic = await createEpic(cwd, { title: "Roadmap", description: "Top-level work" });

    const expanded = await runEpic({
      cwd,
      mode: "toon",
      args: ["expand", epic.id, "extra", "--task", "task-1|Build parser|Parser desc|todo"],
    });

    expect(expanded.ok).toBeFalse();
    expect(expanded.error?.code).toBe("invalid_input");
    expect(expanded.human).toContain("Unexpected positional arguments: extra.");
  });

  test("show defaults to table and handles empty task tree", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const shown = await runEpic({ cwd, mode: "human", args: ["show", epicId] });
    expect(shown.ok).toBeTrue();
    expect(shown.human).toContain("EPIC");
    expect(shown.human).toContain("TASKS");
    expect(shown.human).toContain("No tasks found.");
  });

  test("show compact and tree views are distinct", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const createdTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "Task desc"],
    });
    const taskId = (createdTask.data as { task: { id: string } }).task.id;

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", "Write tests"],
    });

    const compact = await runEpic({ cwd, mode: "human", args: ["show", epicId, "--view", "compact"] });
    const tree = await runEpic({ cwd, mode: "human", args: ["show", epicId, "--view", "tree"] });

    expect(compact.ok).toBeTrue();
    expect(tree.ok).toBeTrue();
    expect(compact.human).toContain("Roadmap");
    expect(compact.human).not.toContain("task ");
    expect(tree.human).toContain("Roadmap");
    expect(tree.human).toContain("task ");
    expect(tree.human).not.toBe(compact.human);
  });

  test("bulk update supports --all with --append and --status", async (): Promise<void> => {
    const cwd = createWorkspace();
    await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Release", "--description", "Ship candidate"],
    });

    const updated = await runEpic({
      cwd,
      mode: "human",
      args: ["update", "--all", "--append", "follow policy", "--status", "in_progress"],
    });

    expect(updated.ok).toBeTrue();
    const epics = (updated.data as { epics: Array<{ description: string; status: string }> }).epics;
    expect(epics.length).toBe(2);
    expect(epics[0]?.description).toContain("follow policy");
    expect(epics[1]?.description).toContain("follow policy");
    expect(epics[0]?.status).toBe("in_progress");
    expect(epics[1]?.status).toBe("in_progress");
  });

  test("bulk update rejects title field", async (): Promise<void> => {
    const cwd = createWorkspace();
    await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });

    const result = await runEpic({
      cwd,
      mode: "human",
      args: ["update", "--all", "--title", "Renamed", "--append", "follow policy"],
    });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("update <id> --all --status done cascades descendants with machine metadata", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const todoTask = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "Build it", "--status", "todo"],
    });
    const todoTaskId = (todoTask.data as { task: { id: string } }).task.id;
    const todoSubtask = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", todoTaskId, "--title", "Write tests", "--status", "todo"],
    });
    const todoSubtaskId = (todoSubtask.data as { subtask: { id: string } }).subtask.id;

    const doneTask = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Ship", "--description", "Release it", "--status", "done"],
    });
    const doneTaskId = (doneTask.data as { task: { id: string } }).task.id;
    const doneSubtask = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", doneTaskId, "--title", "Announce", "--status", "done"],
    });
    const doneSubtaskId = (doneSubtask.data as { subtask: { id: string } }).subtask.id;

    const updated = await runEpic({ cwd, mode: "toon", args: ["update", epicId, "--all", "--status", "done"] });
    expect(updated.ok).toBeTrue();

    const data = updated.data as {
      epic: { status: string };
      cascade: {
        mode: string;
        root: { kind: string; id: string };
        targetStatus: string;
        atomic: boolean;
        changedIds: string[];
        unchangedIds: string[];
        counts: {
          scope: number;
          changed: number;
          unchanged: number;
          changedEpics: number;
          changedTasks: number;
          changedSubtasks: number;
        };
      };
    };
    expect(data.epic.status).toBe("done");
    expect(data.cascade).toMatchObject({
      mode: "descendants",
      root: { kind: "epic", id: epicId },
      targetStatus: "done",
      atomic: true,
      counts: {
        scope: 5,
        changed: 3,
        unchanged: 2,
        changedEpics: 1,
        changedTasks: 1,
        changedSubtasks: 1,
      },
    });
    expect(data.cascade.changedIds).toEqual(expect.arrayContaining([epicId, todoTaskId, todoSubtaskId]));
    expect(data.cascade.unchangedIds).toEqual(expect.arrayContaining([doneTaskId, doneSubtaskId]));

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", epicId, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { tree: { status: string } }).tree.status).toBe("done");
    expect((shown.data as { tree: { tasks: Array<{ status: string; subtasks: Array<{ status: string }> }> } }).tree.tasks).toMatchObject([
      { status: "done", subtasks: [{ status: "done" }] },
      { status: "done", subtasks: [{ status: "done" }] },
    ]);
  });

  test("update <id> --all --status done honors subtask dependency on its parent task", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const createdTask = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", epicId, "--title", "Implement", "--description", "Build it", "--status", "todo"],
    });
    const taskId = (createdTask.data as { task: { id: string } }).task.id;
    const createdSubtask = await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", taskId, "--title", "Release", "--status", "todo"],
    });
    const subtaskId = (createdSubtask.data as { subtask: { id: string } }).subtask.id;
    const dependency = await runDep({ cwd, mode: "toon", args: ["add", subtaskId, taskId] });
    expect(dependency.ok).toBeTrue();

    const updated = await runEpic({ cwd, mode: "toon", args: ["update", epicId, "--all", "--status", "done"] });
    expect(updated.ok).toBeTrue();
    const changedIds = (updated.data as { cascade: { changedIds: string[] } }).cascade.changedIds;
    expect(changedIds).toEqual(expect.arrayContaining([epicId, taskId, subtaskId]));
    expect(changedIds.indexOf(taskId)).toBeLessThan(changedIds.indexOf(subtaskId));

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", epicId, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { tree: { status: string; tasks: Array<{ id: string; status: string; subtasks: Array<{ id: string; status: string }> }> } }).tree)
      .toMatchObject({
        status: "done",
        tasks: [{ id: taskId, status: "done", subtasks: [{ id: subtaskId, status: "done" }] }],
      });
  });

  test("update <id> --all rejects non-status cascade fields", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const missingStatus = await runEpic({ cwd, mode: "toon", args: ["update", epicId, "--all"] });
    expect(missingStatus.ok).toBeFalse();
    expect(missingStatus.error?.code).toBe("invalid_input");

    const withAppend = await runEpic({
      cwd,
      mode: "toon",
      args: ["update", epicId, "--all", "--status", "done", "--append", "note"],
    });
    expect(withAppend.ok).toBeFalse();
    expect(withAppend.error?.code).toBe("invalid_input");
  });

  test("update <id> --all fails atomically when descendant has external blocker", async (): Promise<void> => {
    const cwd = createWorkspace();
    const targetEpic = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const targetEpicId = (targetEpic.data as { epic: { id: string } }).epic.id;
    const externalEpic = await runEpic({
      cwd,
      mode: "toon",
      args: ["create", "--title", "External", "--description", "External work"],
    });
    const externalEpicId = (externalEpic.data as { epic: { id: string } }).epic.id;

    const targetTask = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", targetEpicId, "--title", "Blocked task", "--description", "desc", "--status", "todo"],
    });
    const targetTaskId = (targetTask.data as { task: { id: string } }).task.id;
    await runSubtask({
      cwd,
      mode: "toon",
      args: ["create", "--task", targetTaskId, "--title", "Child work", "--status", "todo"],
    });

    const blockerTask = await runTask({
      cwd,
      mode: "toon",
      args: ["create", "--epic", externalEpicId, "--title", "External blocker", "--description", "desc", "--status", "todo"],
    });
    const blockerTaskId = (blockerTask.data as { task: { id: string } }).task.id;
    await runDep({ cwd, mode: "toon", args: ["add", targetTaskId, blockerTaskId] });

    const updated = await runEpic({ cwd, mode: "toon", args: ["update", targetEpicId, "--all", "--status", "done"] });
    expect(updated.ok).toBeFalse();
    expect(updated.error?.code).toBe("dependency_blocked");
    expect((updated.data as { atomic: boolean }).atomic).toBeTrue();
    expect((updated.data as { blockedNodeIds: string[] }).blockedNodeIds).toEqual([targetTaskId]);

    const shown = await runEpic({ cwd, mode: "toon", args: ["show", targetEpicId, "--all"] });
    expect(shown.ok).toBeTrue();
    expect((shown.data as { tree: { status: string; tasks: Array<{ status: string; subtasks: Array<{ status: string }> }> } }).tree).toMatchObject({
      status: "todo",
      tasks: [{ status: "todo", subtasks: [{ status: "todo" }] }],
    });
  });

  test("default list includes only open statuses and max 10", async (): Promise<void> => {
    const cwd = createWorkspace();

    for (let index = 0; index < 7; index += 1) {
      await createEpic(cwd, {
        title: `In progress ${index}`,
        description: "Top-level work",
        status: "in_progress",
      });
    }

    for (let index = 0; index < 7; index += 1) {
      await createEpic(cwd, {
        title: `Done ${index}`,
        description: "Top-level work",
        status: "done",
      });
    }

    const listed = await runEpic({ cwd, mode: "human", args: ["list"] });
    expect(listed.ok).toBeTrue();

    const epics = (listed.data as { epics: Array<{ status: string }> }).epics;
    expect(epics.length).toBe(7);
    expect(epics.every((epic) => ["in_progress", "todo"].includes(epic.status))).toBeTrue();

    for (let index = 0; index < 5; index += 1) {
      await createEpic(cwd, {
        title: `Todo ${index}`,
        description: "Top-level work",
        status: "todo",
      });
    }

    const listedLimited = await runEpic({ cwd, mode: "human", args: ["list"] });
    expect(listedLimited.ok).toBeTrue();
    const limitedEpics = (listedLimited.data as { epics: Array<{ status: string }> }).epics;
    expect(limitedEpics.length).toBe(10);
    expect(limitedEpics.every((epic) => ["in_progress", "todo"].includes(epic.status))).toBeTrue();
  });

  test("default ordering puts in_progress before todo", async (): Promise<void> => {
    const cwd = createWorkspace();
    await createEpic(cwd, { title: "Todo", description: "Top-level work", status: "todo" });
    await createEpic(cwd, { title: "In progress 1", description: "Top-level work", status: "in_progress" });
    await createEpic(cwd, { title: "In progress 2", description: "Top-level work", status: "in_progress" });

    const listed = await runEpic({ cwd, mode: "human", args: ["list"] });
    expect(listed.ok).toBeTrue();

    const statuses = (listed.data as { epics: Array<{ status: string }> }).epics.map((epic) => epic.status);
    const todoIndex = statuses.indexOf("todo");
    const inProgressIndex = statuses.findIndex((status) => status === "in_progress");

    expect(inProgressIndex).toBeGreaterThanOrEqual(0);
    expect(todoIndex).toBeGreaterThanOrEqual(0);
    expect(inProgressIndex).toBeLessThan(todoIndex);
  });

  test("list uses id tie-break when timestamps match", async (): Promise<void> => {
    const cwd = createWorkspace();
    const originalNow = Date.now;
    Date.now = (): number => 1_700_000_000_000;

    try {
      await createEpic(cwd, { title: "C", description: "Top-level work", status: "todo" });
      await createEpic(cwd, { title: "A", description: "Top-level work", status: "todo" });
      await createEpic(cwd, { title: "B", description: "Top-level work", status: "todo" });
    } finally {
      Date.now = originalNow;
    }

    const listed = await runEpic({ cwd, mode: "toon", args: ["list", "--all"] });
    expect(listed.ok).toBeTrue();

    const ids = (listed.data as { epics: Array<{ id: string }> }).epics.map((epic) => epic.id);
    expect(ids).toEqual([...ids].sort());
  });

  test("--status done returns only done", async (): Promise<void> => {
    const cwd = createWorkspace();
    await createEpic(cwd, { title: "Done", description: "Top-level work", status: "done" });
    await createEpic(cwd, { title: "Todo", description: "Top-level work", status: "todo" });

    const listed = await runEpic({ cwd, mode: "human", args: ["list", "--status", "done"] });
    expect(listed.ok).toBeTrue();

    const epics = (listed.data as { epics: Array<{ status: string }> }).epics;
    expect(epics.length).toBe(1);
    expect(epics[0]?.status).toBe("done");
  });

  test("short list aliases apply status filtering and limits", async (): Promise<void> => {
    const cwd = createWorkspace();
    await createEpic(cwd, { title: "Done 1", description: "Top-level work", status: "done" });
    await createEpic(cwd, { title: "Done 2", description: "Top-level work", status: "done" });
    await createEpic(cwd, { title: "Todo", description: "Top-level work", status: "todo" });

    const listed = await runEpic({ cwd, mode: "toon", args: ["list", "--s", "done", "--l", "1"] });
    expect(listed.ok).toBeTrue();
    expect((listed.data as { epics: Array<{ status: string }> }).epics).toMatchObject([{ status: "done" }]);
    expect((listed.data as { epics: unknown[] }).epics).toHaveLength(1);
  });

  test("--all includes done and bypasses limit", async (): Promise<void> => {
    const cwd = createWorkspace();

    for (let index = 0; index < 12; index += 1) {
      await createEpic(cwd, {
        title: `Done ${index}`,
        description: "Top-level work",
        status: "done",
      });
    }

    const listed = await runEpic({ cwd, mode: "human", args: ["list", "--all"] });
    expect(listed.ok).toBeTrue();

    const epics = (listed.data as { epics: Array<{ status: string }> }).epics;
    expect(epics.length).toBe(12);
    expect(epics.some((epic) => epic.status === "done")).toBeTrue();
  });

  test("machine list exposes pagination metadata", async (): Promise<void> => {
    const cwd = createWorkspace();

    for (let index = 0; index < 3; index += 1) {
      await createEpic(cwd, {
        title: `Todo ${index}`,
        description: "Top-level work",
        status: "todo",
      });
    }

    const firstPage = await runEpic({ cwd, mode: "toon", args: ["list", "--status", "todo", "--limit", "2"] });
    expect(firstPage.ok).toBeTrue();
    expect(firstPage.meta).toMatchObject({
      pagination: { hasMore: true, nextCursor: "2" },
      defaults: { statuses: null, limit: null, cursor: 0, view: "table" },
      filters: { statuses: ["todo"], includeAll: false },
      truncation: { applied: true, returned: 2, limit: 2 },
    });
    expect((firstPage.data as { epics: unknown[] }).epics.length).toBe(2);

    const secondPage = await runEpic({
      cwd,
      mode: "toon",
      args: ["list", "--status", "todo", "--limit", "2", "--cursor", "2"],
    });
    expect(secondPage.ok).toBeTrue();
    expect(secondPage.meta).toMatchObject({
      pagination: { hasMore: false, nextCursor: null },
      defaults: { statuses: null, limit: null, cursor: null, view: "table" },
      filters: { statuses: ["todo"], includeAll: false },
      truncation: { applied: false, returned: 1, limit: 2 },
    });
    expect((secondPage.data as { epics: unknown[] }).epics.length).toBe(1);
  });

  test("rejects --all with --status", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "human", args: ["list", "--all", "--status", "done"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("rejects --all with short status alias", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "human", args: ["list", "--all", "--s", "done"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("rejects --all with --limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "human", args: ["list", "--all", "--limit", "5"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("rejects invalid --limit", async (): Promise<void> => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "human", args: ["list", "--limit", "0"] });

    expect(result.ok).toBeFalse();
    expect(result.error?.code).toBe("invalid_input");
  });

  test("rejects strict edge-case --limit values", async (): Promise<void> => {
    const cwd = createWorkspace();
    const leadingZero = await runEpic({ cwd, mode: "human", args: ["list", "--limit", "01"] });

    expect(leadingZero.ok).toBeFalse();
    expect(leadingZero.error?.code).toBe("invalid_input");
  });

  test("errors when value-required epic options are missing values", async (): Promise<void> => {
    const cwd = createWorkspace();
    const createdEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", "Roadmap", "--description", "Top-level work"],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const missingStatus = await runEpic({ cwd, mode: "human", args: ["list", "--status"] });
    expect(missingStatus.ok).toBeFalse();
    expect(missingStatus.error?.code).toBe("invalid_input");
    expect((missingStatus.data as { option: string }).option).toBe("status");

    const missingView = await runEpic({ cwd, mode: "human", args: ["show", epicId, "--view"] });
    expect(missingView.ok).toBeFalse();
    expect(missingView.error?.code).toBe("invalid_input");
    expect((missingView.data as { option: string }).option).toBe("view");

    const missingAppend = await runEpic({ cwd, mode: "human", args: ["update", epicId, "--append"] });
    expect(missingAppend.ok).toBeFalse();
    expect(missingAppend.error?.code).toBe("invalid_input");
    expect((missingAppend.data as { option: string }).option).toBe("append");
  });

  test("search and replace keep literal scope boundaries stable", async (): Promise<void> => {
    const cwd = createWorkspace();
    const literalSearch = "[alpha].*";
    const createdEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", `Roadmap ${literalSearch}`, "--description", `Epic ${literalSearch} desc`],
    });
    const epicId = (createdEpic.data as { epic: { id: string } }).epic.id;

    const createdTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", epicId, "--title", `Task ${literalSearch}`, "--description", `Task ${literalSearch} desc`],
    });
    const taskId = (createdTask.data as { task: { id: string } }).task.id;

    const createdSubtask = await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", taskId, "--title", `Subtask ${literalSearch}`, "--description", `Subtask ${literalSearch} desc`],
    });
    const subtaskId = (createdSubtask.data as { subtask: { id: string } }).subtask.id;

    const outsideEpic = await runEpic({
      cwd,
      mode: "human",
      args: ["create", "--title", `Outside ${literalSearch}`, "--description", `Outside ${literalSearch} desc`],
    });
    const outsideEpicId = (outsideEpic.data as { epic: { id: string } }).epic.id;

    const outsideTask = await runTask({
      cwd,
      mode: "human",
      args: ["create", "--epic", outsideEpicId, "--title", `Sibling ${literalSearch}`, "--description", `Sibling ${literalSearch} desc`],
    });
    const outsideTaskId = (outsideTask.data as { task: { id: string } }).task.id;

    await runSubtask({
      cwd,
      mode: "human",
      args: ["create", "--task", outsideTaskId, "--title", `Outside subtask ${literalSearch}`, "--description", `Outside subtask ${literalSearch} desc`],
    });

    const search = await runEpic({ cwd, mode: "toon", args: ["search", epicId, literalSearch] });
    expect(search.ok).toBeTrue();
    expect((search.data as { scope: { kind: string; id: string } }).scope).toEqual({ kind: "epic", id: epicId });
    expect((search.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number } }).summary).toEqual({
      matchedEntities: 3,
      matchedFields: 6,
      totalMatches: 6,
    });
    expect(search.human).toContain(`title(1) "Roadmap ${literalSearch}"`);
    expect(search.human).toContain(`description(1) "Epic ${literalSearch} desc"`);
    expect((search.data as { matches: Array<{ kind: string; id: string }> }).matches.map((match) => match.id)).toEqual([
      epicId,
      taskId,
      subtaskId,
    ]);

    const preview = await runEpic({
      cwd,
      mode: "toon",
      args: ["replace", epicId, "--search", literalSearch, "--replace", "beta"],
    });
    expect(preview.ok).toBeTrue();
    expect((preview.data as { query: { search: string; replace: string; fields: string[]; mode: string } }).query).toEqual({
      search: literalSearch,
      replace: "beta",
      fields: ["title", "description"],
      mode: "preview",
    });
    expect((preview.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number; mode: string } }).summary).toEqual({
      matchedEntities: 3,
      matchedFields: 6,
      totalMatches: 6,
      mode: "preview",
    });

    const unchanged = await runEpic({ cwd, mode: "toon", args: ["show", epicId, "--all"] });
    expect((unchanged.data as { tree: { title: string } }).tree.title).toBe(`Roadmap ${literalSearch}`);

    const noMatch = await runEpic({
      cwd,
      mode: "toon",
      args: ["replace", epicId, "--search", "missing literal", "--replace", "beta", "--preview"],
    });
    expect(noMatch.ok).toBeTrue();
    expect((noMatch.data as { query: { mode: string } }).query.mode).toBe("preview");
    expect((noMatch.data as { summary: { matchedEntities: number; matchedFields: number; totalMatches: number; mode: string } }).summary).toEqual({
      matchedEntities: 0,
      matchedFields: 0,
      totalMatches: 0,
      mode: "preview",
    });
    expect((noMatch.data as { matches: unknown[] }).matches).toEqual([]);

    const applied = await runEpic({
      cwd,
      mode: "toon",
      args: ["replace", epicId, "--search", literalSearch, "--replace", "beta", "--apply"],
    });
    expect(applied.ok).toBeTrue();
    expect((applied.data as { query: { mode: string } }).query.mode).toBe("apply");
    expect((applied.data as { summary: { mode: string; matchedEntities: number } }).summary).toMatchObject({ mode: "apply", matchedEntities: 3 });
    expect(applied.human).toContain('title(1) "Roadmap beta"');
    expect(applied.human).toContain('description(1) "Epic beta desc"');
    expect((applied.data as { matches: Array<{ fields: Array<{ field: string; count: number; snippet: string }> }> }).matches[0]?.fields).toEqual([
      { field: "title", count: 1, snippet: "Roadmap beta" },
      { field: "description", count: 1, snippet: "Epic beta desc" },
    ]);

    const updated = await runEpic({ cwd, mode: "toon", args: ["show", epicId, "--all"] });
    const outsideUnchanged = await runEpic({ cwd, mode: "toon", args: ["show", outsideEpicId, "--all"] });
    const tree = (updated.data as {
      tree: { title: string; description: string; tasks: Array<{ title: string; description: string; subtasks: Array<{ title: string; description: string }> }> };
    }).tree;
    const outsideTree = (outsideUnchanged.data as {
      tree: { title: string; description: string; tasks: Array<{ title: string; description: string; subtasks: Array<{ title: string; description: string }> }> };
    }).tree;
    expect(tree.title).toBe("Roadmap beta");
    expect(tree.description).toBe("Epic beta desc");
    expect(tree.tasks[0]?.title).toBe("Task beta");
    expect(tree.tasks[0]?.description).toBe("Task beta desc");
    expect(tree.tasks[0]?.subtasks[0]?.title).toBe("Subtask beta");
    expect(tree.tasks[0]?.subtasks[0]?.description).toBe("Subtask beta desc");
    expect(outsideTree.title).toBe(`Outside ${literalSearch}`);
    expect(outsideTree.description).toBe(`Outside ${literalSearch} desc`);
    expect(outsideTree.tasks[0]?.title).toBe(`Sibling ${literalSearch}`);
    expect(outsideTree.tasks[0]?.description).toBe(`Sibling ${literalSearch} desc`);
    expect(outsideTree.tasks[0]?.subtasks[0]?.title).toBe(`Outside subtask ${literalSearch}`);
    expect(outsideTree.tasks[0]?.subtasks[0]?.description).toBe(`Outside subtask ${literalSearch} desc`);
  });
});

describe("pilot plan file import", () => {
  const fixture = join(import.meta.dir, "../fixtures/pilot/session-renewal.json");

  test("persists the plan with real task IDs and preserves the legacy graph", async () => {
    const cwd = createWorkspace();
    const result = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", fixture] });
    expect(result.ok).toBe(true);
    const { epic, pilot, tasks, dependencies } = result.data as {
      epic: { id: string }; pilot: import("../../src/planning/pilot-plan").PilotPlan;
      tasks: {id: string; title: string}[]; dependencies: {sourceId: string; dependsOnId: string}[];
    };
    expect(pilot.tasks.api?.id).toBe(tasks.find(task => task.title === "Publish the renewal contract")?.id);
    expect(pilot.tasks.ui?.revision).toBe(1);
    expect(pilot.tasks.ui?.criteria.map(c => c.id)).toEqual(["resume", "denial"]);
    expect(dependencies[0]).toMatchObject({sourceId: pilot.tasks.ui!.id, dependsOnId: pilot.tasks.api!.id});
    const read = await runEpic({ cwd, mode: "toon", args: ["show", epic.id] });
    expect(read.data).toMatchObject({pilot});
  });

  test("dry-run and an enrollment failure leave no graph or events", async () => {
    const cwd = createWorkspace();
    const dry = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", fixture, "--dry-run"] });
    expect(dry.ok).toBe(true);
    const store = openTrekoonDatabase(cwd);
    try {
      expect(store.db.query("SELECT * FROM pilot_epics").all()).toHaveLength(0);
      store.db.exec("CREATE TRIGGER fail_pilot BEFORE INSERT ON pilot_epics BEGIN SELECT RAISE(ABORT,'injected enrollment failure'); END;");
      const failed = await runEpic({ cwd, mode: "toon", args: ["create", "--from-file", fixture] });
      expect(failed.ok).toBe(false);
      for (const table of ["epics", "tasks", "dependencies", "events", "pilot_epics"]) {
        expect(store.db.query("SELECT * FROM " + table).all()).toHaveLength(0);
      }
    } finally {
      store.close();
    }
  });
});

test("disabling enrollment keeps existing pilots readable and ordinary imports available", async () => {
  const cwd = createWorkspace();
  const fixture = join(import.meta.dir, "../fixtures/pilot/session-renewal.json");
  const first = await runEpic({ cwd, mode:"json", args:["create", "--from-file", fixture] });
  expect(first.ok).toBe(true);
  const epicId = (first.data as {epic:{id:string}}).epic.id;
  const env = { ...process.env, TREKOON_PILOT_ENROLL:"off" };
  const cli = (args: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, "../../src/index.ts"), "--json", ...args],
    { cwd, env, stdout:"pipe", stderr:"pipe" });
  const denied = cli(["epic","create","--from-file",fixture]);
  expect(denied.exitCode).toBe(1);
  expect(JSON.parse(denied.stderr.toString()).error.code).toBe("permission_denied");
  expect(cli(["epic","show",epicId]).exitCode).toBe(0);
  expect(cli(["epic","create","--title","Ordinary","--description","Legacy plan"]).exitCode).toBe(0);
});
