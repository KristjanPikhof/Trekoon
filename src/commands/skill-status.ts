import { existsSync, lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";

import { failResult, okResult } from "../io/output";
import type { CliResult } from "../runtime/command-types";
import { CLI_VERSION } from "../runtime/version";
import { resolveStoragePaths } from "../storage/path";
import {
  detectAgents, EDITOR_NAMES, editorSkillPath, inspectScope, inspectSkill, isHomeDirectory, needsLink, projectCliRoot,
  resolveBundledSkillDirPath, skillDigest, type EditorName, type Scope, type SkillInspection, type SkillScope,
} from "./skill-inventory";

interface Versions {
  version: string | null;
  cliMajor: string | null;
  compatibility: "unknown" | "current" | "compatible" | "incompatible";
  older: "cli" | "skill" | null;
}

function readVersions(file: string | null): Versions {
  const unknown: Versions = { version: null, cliMajor: null, compatibility: "unknown", older: null };
  if (!file) return unknown;
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readFileSync(file, "utf8"))?.[1];
  if (!header) return unknown;
  // Only the two quoted scalar fields in Trekoon's metadata block are part of the contract.
  const metadata = /^metadata:[ \t]*\r?\n((?:[ \t]+[^\r\n]+(?:\r?\n|$))+)/m.exec(header)?.[1];
  if (!metadata) return unknown;
  const version = /^[ \t]+version:[ \t]*(["'])(\d+\.\d+\.\d+)\1[ \t]*$/m.exec(metadata)?.[2] ?? null;
  const cliMajor = /^[ \t]+cli-major:[ \t]*(["'])(0|[1-9]\d*)\1[ \t]*$/m.exec(metadata)?.[2] ?? null;
  if (!version || !cliMajor || version.split(".").some(part => String(Number(part)) !== part)) {
    return { ...unknown, version, cliMajor };
  }
  const order = Bun.semver.order(CLI_VERSION, version);
  return {
    version, cliMajor,
    compatibility: CLI_VERSION.split(".")[0] !== cliMajor ? "incompatible" : order === 0 ? "current" : "compatible",
    older: order > 0 ? "skill" : order < 0 ? "cli" : null,
  };
}

type Entry = Omit<SkillInspection, "skillFile"> & Versions & {
  scope: Scope;
  label: string;
  path: string;
  fixes: string[];
};

const PROJECT_CLI = "./node_modules/.bin/trekoon";

function localCommand(cwd: string, root: string): string {
  const path = join(root, PROJECT_CLI);
  if (!existsSync(path)) return "trekoon";
  const command = relative(cwd, path);
  return Bun.$.escape(command.startsWith("../") ? command : "./" + command);
}

function suggest(cli: string, entry: Entry, anchor: Entry | undefined): string[] {
  const local = entry.scope === "local";
  if (entry.older === "cli") {
    return local ? ["bun add -d trekoon", `${PROJECT_CLI} skills status`] : ["bun add -g trekoon", "trekoon skills status"];
  }
  const recheck = `${cli} skills status`;
  if (entry.modified || anchor?.modified || (entry.status === "ok" && entry.older !== "skill")) return [];
  if (entry.manager === "skills.sh") return [`npx skills update ${local ? "-p" : "-g"} trekoon`, recheck];
  if (entry.manager === "trekoon") {
    return [`${cli} skills update${local ? " --local" : ""}`, recheck];
  }
  return [];
}

function scopeEntries(info: SkillScope, detected: readonly EditorName[], digest: string, cli = "trekoon"): Entry[] {
  const { root, scope } = info;
  const entries: Entry[] = [];
  function add(label: string, path: string, required = false): void {
    const { skillFile, ...inspection } = inspectSkill(info, path, digest);
    if (!required && inspection.kind === "missing" && inspection.manager !== "trekoon") return;
    const entry: Entry = { scope, label, path, ...inspection, ...readVersions(skillFile), fixes: [] };
    entry.fixes = suggest(cli, entry, entries[0]);
    entries.push(entry);
  }
  add("anchor", info.anchor, true);
  for (const editor of EDITOR_NAMES) {
    add(editor, editorSkillPath(root, scope, editor),
      entries[0]?.kind !== "missing" && detected.includes(editor) && needsLink(scope, editor));
  }
  if (scope === "global") {
    add("pi", join(root, ".pi/skills/trekoon"));
    for (const dir of ["antigravity", "antigravity-cli", ""]) {
      add("antigravity", join(root, ".gemini", dir, "skills/trekoon"));
    }
  }
  return entries;
}

function formatEntry(entry: Entry): string {
  const health = [entry.manager, entry.status, entry.version, entry.kind !== "missing" && entry.compatibility,
    entry.older && `older ${entry.older}`, entry.modified && "local edits",
    entry.inSync === false && "differs from bundle"].filter(Boolean);
  const scope = entry.scope === "global" ? "Global" : "Project";
  const name = entry.label === "anchor" ? `\n${scope}\n  shared skill` : `  ${entry.label}`;
  const target = entry.currentTarget ? `\n    -> ${entry.currentTarget}` : "";
  return `${name} (${health.join(", ")})\n    ${entry.path}${target}`;
}

export function runSkillsStatus(cwd: string): CliResult {
  const command = "skills.status";
  const sourceDir = resolveBundledSkillDirPath();
  try {
    const sourcePath = join(sourceDir, "SKILL.md");
    if (!lstatSync(sourcePath, { throwIfNoEntry: false })?.isFile()) {
      const message = `Bundled skill asset not found at ${sourcePath}`;
      return failResult({ command, human: message, data: { sourcePath }, error: { code: "missing_asset", message } });
    }
    const digest = skillDigest(sourceDir);
    const detectedAgents = detectAgents();
    const root = resolveStoragePaths(cwd).worktreeRoot;
    const project = projectCliRoot(root);
    const entries = scopeEntries(inspectScope(homedir(), "global"), detectedAgents, digest);
    // The global package has its own path even when both CLIs ship the same skill.
    const global = entries[0]!;
    if (global.status === "stale" && global.inSync && project) {
      global.status = "ok";
      global.fixes = [];
    }
    if (!isHomeDirectory(root)) {
      const cli = localCommand(cwd, project ?? root);
      entries.push(...scopeEntries(inspectScope(root, "local"), detectedAgents, digest, cli));
    }
    const fixes = new Set(entries.map(entry => entry.fixes.join(" && ")).filter(Boolean));
    return okResult({
      command,
      data: { cliVersion: CLI_VERSION, sourceDir, detectedAgents, entries },
      human: [
        `Trekoon CLI ${CLI_VERSION}`,
        `Detected agents: ${detectedAgents.join(", ") || "none"}`,
        ...entries.map(formatEntry),
        ...(entries.some(entry => entry.modified || entry.manager === "user")
          ? ["", "Review user-managed files and local edits before replacing anything."] : []),
        ...Array.from(fixes, fix => `Suggested: ${fix}`),
      ].join("\n"),
    });
  } catch (error) {
    const message = `Failed to inspect Trekoon skills: ${error instanceof Error ? error.message : "unknown error"}`;
    return failResult({ command, human: message, data: {}, error: { code: "inspection_failed", message } });
  }
}
