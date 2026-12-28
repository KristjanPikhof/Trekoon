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
const ASSIGN = [
  'trekoon --toon pilot lead <epic-id> --name lead --role-out "$roles/lead"',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot resume <epic-id> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot assign <epic-id> --task <task> --name <worker> --role-out "$roles/worker"',
];
const WORK = [
  'TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot claim <epic-id> --task <task> --summary',
  'TREKOON_ROLE_FILE="$roles/worker" trekoon --toon pilot submit <epic-id> --task <task> --file submission.json',
];
const REVIEW = [
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot brief <epic-id> --task <task> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot verify <epic-id> --task <task> --ref <submission-id> --file checks.json',
];
const CLOSE = [
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot resume <epic-id> --summary',
  'TREKOON_ROLE_FILE="$roles/lead" trekoon --toon pilot close <epic-id> --file proof.json',
];
const EXECUTION = [...ASSIGN, ...WORK, ...REVIEW, ...CLOSE];
const ROLE_SETUP = "Keep role files private and outside Git. Set roles=$(mktemp -d) for a new epic.";
const QUICKSTART_TEXT = [
  "Trekoon quickstart",
  "",
  "Replace <placeholders> with your values. If your skill already works,",
  "skip installation. Use trekoon skills status to check.",
  "",
  "Install once for detected agents",
  "  Global        trekoon skills install -g",
  "  Project only  ./node_modules/.bin/trekoon skills install",
  "For a project install, run ./node_modules/.bin/trekoon from the project",
  "root in place of trekoon below. See trekoon skills --help for agent links.",
  "",
  "In each Git repository",
  "trekoon init",
  "trekoon skills status",
  "",
  "In agent chat",
  "/trekoon create idea <title>              Save an idea for later.",
  "/trekoon brainstorm idea <id>             Discuss it before editing.",
  "/trekoon plan idea <id>                   Plan a saved idea.",
  "/trekoon plan <goal>                      Save a plan and get its epic ID.",
  "/trekoon add idea <id> to epic <epic-id>  Extend an existing plan.",
  "/trekoon <epic-id>                        Check progress and holds.",
  "/trekoon <epic-id> execute                Start or resume work.",
  "/trekoon code-review: <scope>             Review code and report findings.",
  "Ask for a preview to see a plan without saving it.",
  "",
  "Save and discuss an idea in the terminal (use data.idea.id from create)",
  ...IDEAS,
  "Or select ideas on the board and use Copy epic prompt in your agent chat.",
  "",
  "Preview a plan",
  "mkdir -p .trekoon/plans",
  "Copy the JSON example into .trekoon/plans/plan.json. Keep the pilot object.",
  "  Global guide   ~/.agents/skills/trekoon/reference/planning.md",
  "  Project guide  .agents/skills/trekoon/reference/planning.md",
  "For selected ideas, follow plan-ideas.md beside that guide and add",
  "--expect-ideas <id,id> to both commands.",
  PLAN[0],
  "",
  "Check the criteria and holds. To save, import the unchanged file.",
  PLAN[1],
  "Compare data.fingerprint. If it changed, run trekoon epic show <epic-id>.",
  "",
  "Assign a ready task",
  ROLE_SETUP,
  "On resume, reuse existing role files and skip grants already issued.",
  ...ASSIGN,
  "",
  "Claim the task and submit evidence as the worker",
  "Fill the claim's data.template in submission.json before submitting.",
  ...WORK,
  "",
  "Verify the submitted revision as the lead",
  'Fill checks.json from the brief. Use {"pass":"..."} or {"fix":"..."} for',
  "each criterion. A fix returns the task for another submission.",
  ...REVIEW,
  "",
  "Close after every task passes",
  "Test the complete feature and fill proof.json from the final resume template.",
  ...CLOSE,
  "",
  "Next steps",
  "  trekoon board open     Follow progress, decisions and open questions.",
  "  trekoon pilot --help   Amend a plan, deliver work or request a review.",
  "  trekoon sync --help    Inspect tracker events and preview resolutions.",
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
      requiresToonForAgents: false,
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
        "If recoveryRequired is true, stop writes and follow operatorAction.",
        "Preserve the shared database and keep .trekoon ignored.",
        "Use trekoon --toon init to initialize a repository when requested.",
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
      acceptedAliases: ["update"],
      wipeWarning: {
        command: "trekoon wipe --yes",
        scope: "repo-wide shared storage",
        destructive: true,
      },
    },
  });
}
