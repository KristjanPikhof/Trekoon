import { okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";

const BOOTSTRAP = ["trekoon --toon skills install -g", "trekoon --toon init", "trekoon --toon skills status"];
const SKILL_EXAMPLES = [
  "trekoon --toon skills install -g --editor claude --editor antigravity",
  "trekoon --toon skills install -g --all",
  "trekoon --toon skills install",
  "trekoon --toon skills install --link --editor claude",
  "trekoon --toon skills update",
  "trekoon --toon skills update --local",
];
const IDEAS = [
  'trekoon --toon idea create "Remember board filters"',
  "trekoon --toon idea list",
  'trekoon --toon idea comment <idea-id> --text "Save filters per repository."',
  "trekoon --toon idea show <idea-id>",
];
const PLAN = [
  "trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --dry-run",
  "trekoon --toon epic create --from-file .trekoon/plans/plan.json --quality strict --summary",
];
const IDEA_PLAN = PLAN.map(command => command + " --expect-ideas <id,id>");
const AMEND = 'trekoon --toon pilot amend <epic-id> --file revised.json --ref <epic-version> --text "User requested CSV export for later" --preserve-tasks --expect-ideas <idea-id>';
const EXECUTION = [
  'trekoon --toon pilot lead <epic-id> --name lead --role-out "$roles/lead"',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot resume <epic-id> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot assign <epic-id> --task <task> --name <worker> --role-out "$roles/worker"',
  'TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot claim <epic-id> --task <task> --summary',
  'TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot submit <epic-id> --task <task> --file submission.json',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot brief <epic-id> --task <task> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot resume <epic-id> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot close <epic-id> --file proof.json',
];
const ROLE_SETUP = "Set roles to a private directory outside Git (roles=$(mktemp -d)). Issue each role once and keep its file for later check-ins.";
const QUICKSTART_TEXT = [
  "Trekoon quickstart",
  "",
  "Install once for detected agents",
  "trekoon skills install -g",
  "",
  "In each Git repository",
  "trekoon init",
  "trekoon skills status",
  "",
  "In agent chat",
  "/trekoon create idea <title>              Save an idea for later (no epic created).",
  "/trekoon brainstorm idea <id>             Discuss an idea before saving changes.",
  "/trekoon plan idea <id>                   Plan the selected idea and stop at the epic ID.",
  "/trekoon plan <goal>                      Plan a new epic and stop at its ID (ask for a preview to skip saving).",
  "/trekoon add idea <id> to epic <epic-id>  Extend an existing epic without assigning work.",
  "/trekoon <epic-id>                        Check progress and holds.",
  "/trekoon <epic-id> execute                Start or resume execution with the lead.",
  "",
  "Save and discuss an idea from the CLI (use data.idea.id from create)",
  ...IDEAS,
  "On the board, open Ideas, select one or more rows, and click Copy epic prompt to paste into chat.",
  "Saving a plan marks selected ideas Planned and links them to tasks; planned and archived ideas are read-only.",
  "",
  "Plan from the CLI",
  "Copy the JSON example from ~/.agents/skills/trekoon/reference/planning.md into .trekoon/plans/plan.json.",
  "Keep the top-level pilot object. For selected ideas, add --expect-ideas <id,id> to both commands",
  "(see ~/.agents/skills/trekoon/reference/plan-ideas.md). Check criteria and holds before importing.",
  ...PLAN,
  "Compare data.fingerprint between preview and import; if they differ, inspect with trekoon --toon epic show <epic-id>.",
  "To extend a reviewed epic later, use pilot amend (trekoon pilot --help). For older non-pilot epics, use epic show or epic export.",
  "",
  ROLE_SETUP,
  "Run these steps for a new epic. When resuming, reuse the saved role and skip grants already issued.",
  ...EXECUTION,
  "",
  "Execution tips",
  "- Follow data.guidance and fill data.template from claim (submission.json) and final resume (proof.json).",
  '- Fill the brief template (checks.json) with {"pass":"..."} or {"fix":"..."} for each criterion; any fix returns the task.',
  "- Use pilot subtask to verify planned subtasks, pilot deliver (or --target) to pass accepted output downstream,",
  "  and --decision approve|request-changes for independent reviews.",
  '- On the board (trekoon board open), search Activity for "reopened" to trace pauses, type /status in a task',
  "  comment box for manual status changes, and use Archive in All epics to set work aside.",
  "- Linked worktrees share the gitignored .trekoon/trekoon.db. See trekoon idea --help, pilot --help,",
  "  sync --help, and docs/commands.md for retries, amendments, lost replies, and conflict resolution.",
].join("\n");

export async function runQuickstart(_: CliContext): Promise<CliResult> {
  return okResult({
    command: "quickstart",
    human: QUICKSTART_TEXT,
    data: {
      localModel: {
        storageDir: ".trekoon",
        databaseFile: ".trekoon/trekoon.db",
        storageScope: "repo-shared-across-worktrees",
        gitPolicy: "gitignored-operational-state",
        mergeBehavior: "manual-sync",
      },
      alignedSkill: ".agents/skills/trekoon/SKILL.md",
      requiresToonForAgents: true,
      bootstrapChecklist: BOOTSTRAP,
      bootstrapLegacy: [], // Retain the response field for existing clients.
      planningFlow: PLAN,
      roleSetup: ROLE_SETUP,
      preMergeFlow: [
        "trekoon --toon sync status",
        "trekoon --toon sync pull --from main",
        "trekoon --toon sync conflicts list",
        "trekoon --toon sync conflicts show <id>",
        "trekoon --toon sync resolve <id> --use <side> --dry-run",
        "trekoon --toon sync resolve <id> --use <side>",
        "trekoon --toon sync status",
      ],
      executionLoop: EXECUTION,
      diagnostics: [
        "storageMode",
        "repoCommonDir",
        "worktreeRoot",
        "sharedStorageRoot",
        "databaseFile",
        "recoveryRequired",
      ],
      recoveryGuidance: [
        "Run trekoon --toon init to bootstrap or re-bootstrap shared storage",
        "Stop when diagnostics report tracked/ignored mismatch or ambiguous recovery",
        "Follow operatorAction. Preserve the local database and keep .trekoon ignored.",
      ],
      powerUserCommands: [
        ...BOOTSTRAP,
        ...SKILL_EXAMPLES,
        ...IDEAS,
        ...IDEA_PLAN,
        AMEND,
        'trekoon --toon idea edit <idea-id> --title "Restore board filters" --revision <n>',
        "trekoon --toon idea edit <idea-id> --clear-description --revision <n>",
        "trekoon --toon idea archive <idea-id> --revision <n>",
        "trekoon --toon pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json",
        "trekoon --toon pilot brief <epic-id> --task <task> --view guided",
        "trekoon --toon epic show <epic-id>",
        "trekoon --toon pilot history <epic-id> --task <task>",
        "trekoon --toon pilot return <epic-id> --task <task> --ref <submission-id> --criterion <criterion-id> --text <correction>",
        "trekoon --toon pilot deliver <epic-id> --task <task> --ref <submission-id> --target <submitted-artifact>",
        "trekoon --toon epic waves <epic-id> --summary",
        "trekoon --toon epic export <epic-id>",
        "trekoon --toon migrate backup",
      ],
      machineExamples: [...BOOTSTRAP, ...SKILL_EXAMPLES, ...IDEAS, ...PLAN, ...EXECUTION, ...IDEA_PLAN, AMEND],
      acceptedAliases: [],
      wipeWarning: {
        command: "trekoon wipe --yes",
        scope: "repo-wide shared storage",
        destructive: true,
      },
    },
  });
}
