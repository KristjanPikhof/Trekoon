import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { failResult, okResult } from "../io/output";
import type { CliContext, CliResult } from "../runtime/command-types";
import { resolveStoragePaths } from "../storage/path";
import { findUnknownOption, parseArgs, readMissingOptionValue, type ParsedArgs } from "./arg-parser";
import { applyPlan, planScope, SkillError, type InstallOptions, type SkillEntry } from "./skill-install";
import { detectAgents, EDITOR_NAMES, resolveBundledSkillDirPath, skillDigest, usingProjectCli, type EditorName } from "./skill-inventory";
import { runSkillsStatus } from "./skill-status";

export const SKILLS_USAGE = [
  "Usage:",
  "  trekoon skills status",
  "  trekoon skills install [--link --editor <agent> ... [--to <path>] [--allow-outside-repo]]",
  "  trekoon skills install -g|--global [--editor <agent> ... | --all]",
  "  trekoon skills update [--local]",
  "  trekoon update [--local]",
  `Agents: ${EDITOR_NAMES.join(", ")}`,
].join("\n");
const OPTIONS = {
  status: [],
  install: ["global", "editor", "all", "link", "to", "allow-outside-repo"],
  update: ["local"],
} as const;

function invalidArgs(message: string): CliResult {
  return failResult({
    command: "skills", human: `${message}\n${SKILLS_USAGE}`,
    data: { message }, error: { code: "invalid_args", message },
  });
}

function invalidInput(message: string, data: Record<string, unknown> = {}): CliResult {
  return failResult({
    command: "skills.install", human: `${message}\n${SKILLS_USAGE}`,
    data: { code: "invalid_input", ...data }, error: { code: "invalid_input", message },
  });
}

function installOptions(parsed: ParsedArgs): InstallOptions | CliResult {
  const { flags, options, optionValues } = parsed;
  const missing = readMissingOptionValue(parsed.missingOptionValues, "editor", "to");
  if (missing) return invalidInput(`Option --${missing} requires a value.`, { option: missing });

  const editors: EditorName[] = [];
  for (const value of optionValues.get("editor") ?? []) {
    const editor = EDITOR_NAMES.find(name => name === value);
    if (!editor) return invalidInput(`Invalid --editor value. Use: ${EDITOR_NAMES.join(", ")}`, {
      editor: value, allowedEditors: EDITOR_NAMES,
    });
    if (!editors.includes(editor)) editors.push(editor);
  }
  const global = flags.has("global");
  const link = flags.has("link");
  const all = flags.has("all");
  const to = options.get("to");
  const allowOutside = flags.has("allow-outside-repo");

  if (global) {
    if (to !== undefined) return invalidInput("--to is not supported with --global.", { to });
    if (link || allowOutside) return invalidInput("--link and --allow-outside-repo are local options.");
    if (all && editors.length) return invalidInput("Choose either --all or --editor.");
    return { global, editors: all ? EDITOR_NAMES : editors.length ? editors : detectAgents(), to, allowOutside };
  }

  if (all) return invalidInput("--all requires --global.");
  if (!link && (editors.length || to !== undefined || allowOutside)) {
    return invalidInput("--editor, --to and --allow-outside-repo require --link for local installs.");
  }
  if (link && !editors.length) return invalidArgs("skills install --link requires --editor <agent>.");
  if (to !== undefined && (!to.trim() || to.startsWith("-") || editors.length !== 1)) {
    return invalidInput("--to requires one path and a single editor.", { to });
  }
  return { global, editors, to, allowOutside };
}

function installAction(entry: SkillEntry): string {
  return entry.action === "ok" ? "already_ok" : entry.action === "created" ? "created" : "refreshed";
}

function runChanges(cwd: string, install: InstallOptions | null, localOnly: boolean): CliResult {
  const command = install ? "skills.install" : "skills.update";
  const sourceDir = resolveBundledSkillDirPath();
  const sourcePath = join(sourceDir, "SKILL.md");
  if (!lstatSync(sourcePath, { throwIfNoEntry: false })?.isFile()) {
    throw new SkillError("missing_asset", `Bundled skill asset not found at ${sourcePath}`, { sourcePath });
  }
  const digest = skillDigest(sourceDir);
  const plans = [];
  const root = resolveStoragePaths(cwd).worktreeRoot;
  // A project dependency can disappear with node_modules. Never redirect a global link to it on update.
  const updateGlobal = !install && !localOnly && !usingProjectCli(root);
  if (install?.global || updateGlobal) {
    plans.push(planScope(homedir(), "global", digest, install, cwd));
  }
  if (!install?.global) {
    const sameHome = resolve(root) === resolve(homedir())
      || (lstatSync(homedir(), { throwIfNoEntry: false }) && realpathSync(root) === realpathSync(homedir()));
    if (!sameHome) plans.push(planScope(root, "local", digest, install, cwd));
    else if (install || localOnly) return invalidArgs("The project root is HOME. Run repository-only setup in a separate project.");
  }

  // Inspect every requested scope and destination before changing any of them.
  for (const plan of plans) applyPlan(plan, digest);
  if (!install) {
    const entries = plans.flatMap(plan => [plan.anchor, ...plan.links]);
    return okResult({
      command, data: { sourceDir, entries },
      human: ["Trekoon skill update:", ...entries.map(entry =>
        `  ${entry.scope} ${entry.label}: ${entry.action}${entry.action === "skipped" && entry.manager ? ` (${entry.manager})` : ""}`)].join("\n"),
    });
  }

  const { anchor, links, outsideRepoLink } = plans[0]!;
  const editorLinks = links.map(entry => ({
    editor: entry.label, linkPath: entry.path, linkTarget: anchor.path, action: installAction(entry),
  }));
  const common = { sourcePath, selectedAgents: install.editors, editorLinks };
  const editorSummary = editorLinks.map(link => `- ${link.editor}: ${link.action} (${link.linkPath})`);
  if (install.global) {
    const globalAnchorAction = installAction(anchor);
    return okResult({
      command,
      human: ["Installed Trekoon skill globally.", `Global anchor: ${anchor.path} (${globalAnchorAction})`, ...editorSummary].join("\n"),
      data: { ...common, global: true, sourceDir, globalAnchorPath: anchor.path, globalAnchorAction },
    });
  }

  const installedPath = join(anchor.path, "SKILL.md");
  return okResult({
    command,
    human: [
      ...(outsideRepoLink ? ["WARNING: Linking outside repository root because --allow-outside-repo was provided."] : []),
      "Installed Trekoon skill.", `Source: ${sourcePath}`, `Installed file: ${installedPath}`, ...editorSummary,
    ].join("\n"),
    data: {
      ...common, installedPath, installedDir: anchor.path, linked: links.length > 0,
      linkPath: links[0]?.path ?? null, linkTarget: links.length ? anchor.path : null,
      outsideRepoLink, outsideRepoOverrideUsed: outsideRepoLink,
      outsideRepoOverrideFlag: outsideRepoLink ? "--allow-outside-repo" : null,
    },
  });
}

export async function runSkills(context: CliContext): Promise<CliResult> {
  // Keep -g from being consumed as a value, including in "install --all -g".
  const parsed = parseArgs(context.args.map(arg => arg === "-g" ? "--global" : arg));
  const subcommand = parsed.positional[0];
  if (!subcommand) return invalidArgs("Missing skills subcommand.");
  if (subcommand !== "install" && subcommand !== "update" && subcommand !== "status") {
    return invalidArgs(`Unknown skills subcommand '${subcommand}'.`);
  }
  const unknown = findUnknownOption(parsed, OPTIONS[subcommand]);
  if (unknown !== undefined) return invalidArgs(`Unknown option for skills ${subcommand}: --${unknown}`);
  if (parsed.positional.length > 1) return invalidArgs(`Unexpected positional arguments for skills ${subcommand}.`);
  const single = parsed.providedOptions.filter(key => key !== "editor");
  if (new Set(single).size !== single.length) return invalidArgs("Only --editor can be repeated.");
  for (const key of parsed.options.keys()) {
    if (key !== "editor" && key !== "to") return invalidArgs(`Flag --${key} takes no value.`);
  }
  if (subcommand === "status") return runSkillsStatus(context.cwd);
  try {
    const install = subcommand === "install" ? installOptions(parsed) : null;
    if (install && "ok" in install) return install;
    return runChanges(context.cwd, install, parsed.flags.has("local"));
  } catch (error) {
    const code = error instanceof SkillError ? error.code : `${subcommand}_failed`;
    const details = error instanceof SkillError ? error.details : {};
    const message = `Failed to ${subcommand} Trekoon skill: ${error instanceof Error ? error.message : "unknown error"}`;
    return failResult({
      command: `skills.${subcommand}`, human: message,
      data: { code, message, ...details }, error: { code, message },
    });
  }
}
