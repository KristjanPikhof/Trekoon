import { okResult } from "../io/output";
import { type CliContext, type CliResult } from "../runtime/command-types";

const BOOTSTRAP = ["trekoon --toon init", "trekoon --toon skills install"];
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
  "In your project directory",
  ...BOOTSTRAP,
  "",
  "In agent chat",
  "/trekoon create idea <title>    Save a note for later. No epic is created.",
  "/trekoon brainstorm idea <id>   Discuss a change and decide whether to save it.",
  "/trekoon plan idea <id>         Plan the selected idea and stop at the epic ID.",
  "/trekoon plan <goal>            Save the agreed outcome and acceptance criteria.",
  "/trekoon <epic-id>              Inspect progress and holds.",
  "/trekoon <epic-id> execute      Start or resume with the lead.",
  "",
  "Save and discuss an idea from the CLI (use data.idea.id from create)",
  ...IDEAS,
  "In Ideas on the board, select one or more open ideas and paste the planning prompt into agent chat.",
  "Only a saved plan links the discussions to tasks. Planned and archived ideas are read-only.",
  "",
  "Plan from the CLI",
  "Copy the JSON example from .agents/skills/trekoon/reference/planning.md into .trekoon/plans/plan.json.",
  "Keep the top-level pilot object. For selected ideas, see .agents/skills/trekoon/reference/ideas.md.",
  "Check the criteria and holds before importing the same file. Idea sources require current revisions and a ready plan.",
  ...PLAN,
  "Compare data.fingerprint. On mismatch, inspect the saved epic with trekoon --toon epic show <epic-id>.",
  "For an older epic, use epic show or epic export. To continue its work, plan a new reviewed epic.",
  "",
  ROLE_SETUP,
  "The commands below take a new epic through review. When resuming, use the saved role and skip grants already issued.",
  ...EXECUTION,
  "",
  "Follow data.guidance. Fill data.template from claim for submission.json and from the final resume for proof.json.",
  "Submit evidence for each task criterion. Use pilot subtask to verify any planned subtasks before acceptance.",
  'Inspect the submitted work. In the brief template for checks.json, fill each criterion with {"pass":"what you saw"}',
  'or {"fix":"what failed and how to fix it"}. Any fix returns the task. Wake the worker and recheck each new submission.',
  "For independent review use --decision approve or --decision request-changes with --criterion. Deliver the accepted revision",
  "with --target or pilot deliver when another task needs it. Close with proof for every feature criterion.",
  "",
  "Run trekoon board open and search Activity for “reopened” to see why work paused.",
  "Reply to board questions with the role from check-in.",
  "Linked worktrees share the gitignored .trekoon/trekoon.db. Use trekoon --toon sync status for diagnostics.",
  "For role commands and file formats, see trekoon pilot --help and docs/commands.md.",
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
        "trekoon --toon sync resolve <id> --use theirs --dry-run",
        "trekoon --toon sync resolve <id> --use ours|theirs",
        "trekoon --toon sync resolve --all --use ours",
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
        "Do not commit .trekoon/trekoon.db; remove the tracked DB and keep .trekoon ignored",
      ],
      powerUserCommands: [
        ...IDEAS,
        'trekoon --toon idea edit <idea-id> --title "Restore board filters" --revision <n>',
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
      machineExamples: [...BOOTSTRAP, ...IDEAS, ...PLAN, ...EXECUTION],
      acceptedAliases: [],
      wipeWarning: {
        command: "trekoon wipe --yes",
        scope: "repo-wide shared storage",
        destructive: true,
      },
    },
  });
}
