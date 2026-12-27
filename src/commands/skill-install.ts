import {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import {
  EDITOR_NAMES, editorSkillPath, inspectScope, inspectSkill, needsLink, resolveBundledSkillDirPath, skillDigest,
  type EditorName, type Scope, type SkillInspection, type SkillReceipt, type SkillScope,
} from "./skill-inventory";

const LEGACY_PI = ".pi/skills/trekoon";

export interface InstallOptions {
  global: boolean;
  editors: readonly EditorName[];
  to: string | undefined;
  allowOutside: boolean;
}

export class SkillError extends Error {
  constructor(readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}

export interface SkillEntry {
  scope: Scope;
  label: "anchor" | EditorName;
  path: string;
  expectedTarget: string;
  currentTarget: string | null;
  manager: SkillInspection["manager"];
  status: SkillInspection["status"] | "not_installed" | "legacy";
  action: "ok" | "created" | "repointed" | "migrated" | "skipped";
}

interface ScopePlan {
  info: SkillScope;
  anchor: SkillEntry;
  links: SkillEntry[];
  outsideRepoLink: boolean;
}

function inside(path: string, root: string): boolean {
  const part = relative(root, path);
  return part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

// Resolve existing parents only. The final component may itself be a broken link.
function destination(info: SkillScope, path: string, allowOutside = false) {
  const linkRoot = dirname(path);
  const repoRoot = realpathSync(info.root);
  let ancestor = linkRoot;
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) ancestor = dirname(ancestor);
  if (!statSync(ancestor).isDirectory()) throw new Error(`Expected a directory at ${ancestor}`);
  const effectiveTargetRoot = realpathSync(ancestor);
  const actual = join(effectiveTargetRoot, relative(ancestor, path));
  const outside = !inside(actual, repoRoot);
  if (outside && !allowOutside) {
    const overrideFlag = info.scope === "local" && path !== info.anchor ? "--allow-outside-repo" : null;
    throw new SkillError(info.scope === "local" ? "outside_repo_target" : "outside_home_target",
      `Refusing to write ${path} outside ${repoRoot}.${overrideFlag ? " If intentional, use --allow-outside-repo." : ""}`,
      { linkRoot, effectiveTargetRoot, repoRoot, overrideFlag });
  }
  return { actual, outside };
}

function conflict(path: string, state: SkillInspection): never {
  const { kind, manager, modified } = state;
  const owner = manager === "skills.sh" ? "skills.sh-managed" : modified ? "Trekoon-managed with local edits" : "user-managed";
  const reason = manager === "skills.sh" ? "Use skills.sh to update it." : "Review the existing files or link before retrying.";
  throw new SkillError("skill_conflict", `${path} is ${owner} (${kind}). ${reason}`, {
    path, kind, manager, modified, currentTarget: state.currentTarget,
  });
}

function planEntry(
  info: SkillScope, label: SkillEntry["label"], path: string, digest: string, install: boolean,
): SkillEntry {
  const anchor = label === "anchor";
  const expectedTarget = anchor ? resolveBundledSkillDirPath() : info.anchor;
  const state = inspectSkill(info, path, digest);
  const { currentTarget, kind, manager, modified } = state;
  const entry: SkillEntry = {
    scope: info.scope, label, path, expectedTarget, currentTarget, manager,
    status: state.status === "missing" ? "not_installed" : state.status, action: "ok",
  };
  if (anchor && path === expectedTarget && !info.locked) return entry;
  const recorded = info.receipt?.links[relative(info.root, path)];
  // Never enlist a new editor during update. A recorded path that changed hands is a conflict.
  if (!install && !recorded && (anchor ? manager === null : manager !== "trekoon")) {
    return { ...entry, action: "skipped" };
  }
  if (info.locked || modified || (kind !== "missing" && manager !== "trekoon")) conflict(path, state);
  if (kind === "missing") return { ...entry, action: "created" };
  if (anchor && info.scope === "local" && kind === "link") return { ...entry, status: "legacy", action: "migrated" };
  if (state.status !== "ok") entry.action = "repointed";
  return entry;
}

export function planScope(
  root: string, scope: Scope, digest: string, install: InstallOptions | null, cwd: string,
): ScopePlan {
  const info = inspectScope(root, scope);
  const anchor = planEntry(info, "anchor", info.anchor, digest, !!install);
  const plan: ScopePlan = { info, anchor, links: [], outsideRepoLink: false };
  if (anchor.action === "skipped") return plan;

  const anchorPath = destination(info, info.anchor).actual;
  const paths = new Set([anchorPath]);
  // Derive update candidates from our registry, never from untrusted receipt keys.
  // Custom --to destinations require an explicit install to change them again.
  const editors = install ? install.editors.filter(editor => scope === "local" || needsLink(scope, editor)) : EDITOR_NAMES;
  for (const editor of editors) {
    const path = install?.to ? resolve(cwd, install.to, "trekoon") : editorSkillPath(root, scope, editor);
    plan.links.push(planEntry(info, editor, path, digest, !!install));
  }
  if (!install && scope === "global") {
    const oldPi = planEntry(info, "pi", join(root, LEGACY_PI), digest, false);
    if (oldPi.action !== "skipped") plan.links.push(oldPi);
  }
  for (const entry of plan.links) {
    const { path } = entry;
    if (entry.action === "skipped") continue;
    const { actual, outside } = destination(info, path, install?.allowOutside);
    if (paths.has(actual) || inside(actual, anchorPath) || inside(actual, anchor.expectedTarget)
      || inside(actual, join(dirname(anchorPath), ".trekoon.json"))) {
      throw new SkillError("skill_conflict", `Editor link at ${path} overlaps the skill or another destination.`, { path });
    }
    paths.add(actual);
    plan.outsideRepoLink ||= outside;
  }
  return plan;
}

function matchesOriginal(entry: SkillEntry, previous: string, info: SkillScope): boolean {
  const stat = lstatSync(previous);
  if (entry.currentTarget === null) {
    return stat.isDirectory() && !!info.receipt?.baseline && skillDigest(previous) === info.receipt.baseline;
  }
  if (!stat.isSymbolicLink()) return false;
  const raw = readlinkSync(previous);
  const recorded = info.receipt?.links[relative(info.root, entry.path)];
  return (!recorded || recorded === raw) && resolve(realpathSync(dirname(entry.path)), raw) === entry.currentTarget;
}

function writeEntry(entry: SkillEntry, digest: string, info: SkillScope, outside: boolean): void {
  if (entry.action === "ok" || entry.action === "skipped") return;
  const { path, expectedTarget } = entry;
  const parent = dirname(path);
  destination(info, path, outside);
  mkdirSync(parent, { recursive: true });
  destination(info, path, outside);
  const stage = mkdtempSync(join(parent, ".trekoon-"));
  const previous = join(stage, "previous");
  const copy = join(stage, "copy");
  const localCopy = entry.label === "anchor" && entry.scope === "local";
  const replacing = entry.action !== "created";
  try {
    if (localCopy) {
      cpSync(expectedTarget, copy, { recursive: true, verbatimSymlinks: true });
      if (skillDigest(copy) !== digest) throw new Error(`Skill copy verification failed at ${copy}`);
    } else if (!statSync(join(expectedTarget, "SKILL.md")).isFile()) {
      throw new Error(`Missing skill at ${expectedTarget}`);
    }
    // Recheck the original after staging. A local edit may have arrived during the copy.
    if (replacing) renameSync(path, previous);
    try {
      if ((replacing && !matchesOriginal(entry, previous, info)) || lstatSync(path, { throwIfNoEntry: false })) {
        throw new SkillError("skill_conflict", `${path} changed during setup. Review it before retrying.`, { path });
      }
      if (localCopy) renameSync(copy, path);
      else {
        const target = join(realpathSync(dirname(expectedTarget)), basename(expectedTarget));
        symlinkSync(relative(realpathSync(parent), target), path, "dir");
      }
    } catch (error) {
      if (replacing && !lstatSync(path, { throwIfNoEntry: false })) renameSync(previous, path);
      throw error;
    }
    if (replacing) rmSync(previous, { recursive: true });
  } finally {
    // Preserve the original if restoring it also failed.
    if (!lstatSync(previous, { throwIfNoEntry: false })) rmSync(stage, { recursive: true });
  }
}

export function applyPlan(plan: ScopePlan, digest: string): void {
  const { info, anchor, links, outsideRepoLink } = plan;
  if (anchor.action === "skipped") return;
  const current = inspectScope(info.root, info.scope);
  if (current.locked || JSON.stringify(current.receipt) !== JSON.stringify(info.receipt)) {
    throw new SkillError("skill_conflict", `Skill ownership changed in ${info.root}. Review it before retrying.`);
  }
  const receipt: SkillReceipt = { version: 1, baseline: null, links: { ...info.receipt?.links } };
  // The first receipt replaces legacy detection, even for editors omitted from this install.
  if (!info.receipt && anchor.manager === "trekoon") {
    const paths = EDITOR_NAMES.map(editor => editorSkillPath(info.root, info.scope, editor));
    if (info.scope === "global") paths.push(join(info.root, LEGACY_PI));
    for (const path of paths) {
      if (links.some(link => link.path === path) || !lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
      if (!destination(info, path, true).outside && inspectSkill(info, path, digest).manager === "trekoon") {
        receipt.links[relative(info.root, path)] = readlinkSync(path);
      }
    }
  }
  for (const entry of [anchor, ...links]) {
    if (entry.action === "skipped" || entry.path === entry.expectedTarget) continue;
    writeEntry(entry, digest, info, entry.label !== "anchor" && outsideRepoLink);
    const key = relative(info.root, entry.path);
    if (entry.scope === "local" && entry.label === "anchor") {
      receipt.baseline = digest;
      delete receipt.links[key];
    } else {
      receipt.links[key] = readlinkSync(entry.path);
    }
  }
  if (JSON.stringify(receipt) === JSON.stringify(info.receipt) || (!receipt.baseline && !Object.keys(receipt.links).length)) return;
  const stage = mkdtempSync(join(dirname(info.receiptPath), ".trekoon-"));
  try {
    const next = join(stage, "receipt");
    writeFileSync(next, `${JSON.stringify(receipt, null, 2)}\n`);
    renameSync(next, info.receiptPath);
  } finally {
    rmSync(stage, { recursive: true });
  }
}
