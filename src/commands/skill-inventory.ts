import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type Scope = "local" | "global";
export const EDITOR_NAMES = ["opencode", "claude", "codex", "pi", "antigravity", "cursor"] as const;
export type EditorName = typeof EDITOR_NAMES[number];

const SHARED = ".agents/skills/trekoon";
const AGENTS = {
  opencode: { commands: ["opencode"], configs: [".config/opencode"], local: ".opencode" },
  claude: { commands: ["claude"], configs: [".claude"], local: ".claude" },
  codex: { commands: ["codex"], configs: [".codex"], local: ".codex" },
  pi: { commands: ["pi"], configs: [".pi/agent", ".pi"], local: ".pi" },
  antigravity: {
    commands: ["agy", "antigravity"],
    configs: [".gemini/config", ".gemini/antigravity", ".gemini/antigravity-cli", ".gemini/antigravity-ide"],
    local: ".agent",
  },
  cursor: { commands: ["cursor", "cursor-agent"], configs: [".cursor"], local: ".cursor" },
} as const;

export function detectAgents(): EditorName[] {
  return EDITOR_NAMES.filter(editor => {
    const { commands, configs } = AGENTS[editor];
    return commands.some(command => Bun.which(command) !== null)
      || configs.some(dir => dir === ".gemini/config"
        ? ["config.json", "skills"].some(name => existsSync(join(homedir(), dir, name)))
        : existsSync(join(homedir(), dir)));
  });
}

export function editorSkillPath(root: string, scope: Scope, editor: EditorName): string {
  const agent = AGENTS[editor];
  return join(root, scope === "global" ? agent.configs[0] : agent.local, "skills/trekoon");
}

export function needsLink(scope: Scope, editor: EditorName): boolean {
  return editor === "claude" || (editor === "antigravity" && scope === "global");
}

export function resolveBundledSkillDirPath(): string {
  // The source is in src/commands; bun build places the entry point in dist.
  return resolve(import.meta.dir, basename(import.meta.dir) === "dist" ? ".." : "../..", SHARED);
}

export function isHomeDirectory(root: string): boolean {
  const home = homedir();
  return root === home || (existsSync(home) && realpathSync(root) === realpathSync(home));
}

export function projectCliRoot(root: string): string | null {
  const bundle = resolveBundledSkillDirPath();
  const dependency = join("node_modules/trekoon", SHARED);
  if (resolveLink(join(root, dependency)) === bundle) return root;
  // A workspace can install Trekoon below the Git root. HOME may itself be a checkout.
  const suffix = sep + dependency;
  if (!bundle.endsWith(suffix) || isHomeDirectory(root) || !bundle.startsWith(realpathSync(root) + sep)) return null;
  return bundle.slice(0, -suffix.length);
}

/** Include names, types and empty directories. Never descend into links or read devices. */
export function skillDigest(dir: string): string {
  if (!lstatSync(dir).isDirectory()) throw new Error(`Expected a skill directory at ${dir}`);
  const hash = createHash("sha256");
  function visit(parent: string): void {
    for (const name of readdirSync(parent).sort()) {
      const path = join(parent, name);
      const stat = lstatSync(path);
      if (stat.isFile() && (name === ".DS_Store" || name === "Thumbs.db")) continue;
      const key = relative(dir, path);
      if (stat.isDirectory()) {
        hash.update(JSON.stringify([key, "directory"]));
        visit(path);
      } else if (stat.isFile()) {
        hash.update(JSON.stringify([key, "file", stat.size]));
        hash.update(readFileSync(path));
      } else if (stat.isSymbolicLink()) {
        hash.update(JSON.stringify([key, "link", readlinkSync(path)]));
      } else {
        hash.update(JSON.stringify([key, "special", stat.mode]));
      }
    }
  }
  visit(dir);
  return hash.digest("hex");
}

export interface SkillReceipt {
  version: 1;
  baseline: string | null;
  /** Scope-relative link path to the exact target written by Trekoon. */
  links: Record<string, string>;
}

export interface SkillScope {
  scope: Scope;
  root: string;
  anchor: string;
  locked: boolean;
  receiptPath: string;
  receipt: SkillReceipt | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readRecord(path: string): Record<string, unknown> | null {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new Error(`Expected a regular file at ${path}`);
  const text = readFileSync(path, "utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // JSON parser diagnostics can contain private lockfile contents.
    throw new Error(`Invalid JSON at ${path}`);
  }
  if (!isRecord(value)) throw new Error(`Expected an object at ${path}`);
  return value;
}

function readReceipt(path: string, scope: Scope): SkillReceipt | null {
  const value = readRecord(path);
  if (!value) return null;
  const { baseline, links } = value;
  if (value.version !== 1 || Object.keys(value).length !== 3
    || !(baseline === null || (scope === "local" && typeof baseline === "string" && /^[a-f0-9]{64}$/.test(baseline)))
    || !isRecord(links) || (baseline && Object.hasOwn(links, SHARED))
    || Object.entries(links).some(([key, target]) => isAbsolute(key) || key.includes("\0") || basename(key) !== "trekoon"
      || typeof target !== "string" || !target || target.includes("\0"))) {
    throw new Error(`Invalid Trekoon skill receipt at ${path}`);
  }
  return { version: 1, baseline, links: links as Record<string, string> };
}

export function inspectScope(root: string, scope: Scope): SkillScope {
  const state = process.env.XDG_STATE_HOME;
  const lockPath = scope === "local" ? join(root, "skills-lock.json")
    : join(state && isAbsolute(state) ? join(state, "skills") : join(root, ".agents"), ".skill-lock.json");
  const lock = readRecord(lockPath);
  if (lock && (!isRecord(lock.skills) || (Object.hasOwn(lock.skills, "trekoon") && !isRecord(lock.skills.trekoon)))) {
    throw new Error(`Invalid skills.sh lock at ${lockPath}`);
  }
  const locked = Boolean(lock && isRecord(lock.skills) && Object.hasOwn(lock.skills, "trekoon"));
  const anchor = join(root, SHARED);
  const receiptPath = join(dirname(anchor), ".trekoon.json");
  return { scope, root, anchor, locked, receiptPath, receipt: locked ? null : readReceipt(receiptPath, scope) };
}

export type Manager = "trekoon" | "skills.sh" | "user" | null;
export interface SkillInspection {
  kind: "missing" | "directory" | "link" | "other";
  manager: Manager;
  currentTarget: string | null;
  status: "missing" | "ok" | "broken" | "stale" | "conflict";
  inSync: boolean | null;
  modified: boolean | null;
  skillFile: string | null;
}

function resolveLink(path: string): string | null {
  try {
    return realpathSync(path);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
}

function legacyBundle(target: string): boolean {
  return target === resolveBundledSkillDirPath() || target.endsWith(`/node_modules/trekoon/${SHARED}`);
}

function legacyAnchor(anchor: string): boolean {
  // The old package can be gone while its anchor and editor links are still intact.
  return !!lstatSync(anchor, { throwIfNoEntry: false })?.isSymbolicLink()
    && legacyBundle(resolve(realpathSync(dirname(anchor)), readlinkSync(anchor)));
}

export function inspectSkill(info: SkillScope, path: string, bundledDigest: string): SkillInspection {
  const { root, anchor, locked, receipt } = info;
  const bundled = resolveBundledSkillDirPath();
  const isAnchor = path === anchor;
  const baseline = isAnchor ? receipt?.baseline : null;
  const recorded = receipt?.links[relative(root, path)];
  const stat = lstatSync(path, { throwIfNoEntry: false });
  const result: SkillInspection = {
    kind: "missing", manager: locked && isAnchor ? "skills.sh" : stat ? "user" : null, status: "missing",
    currentTarget: null, inSync: null, modified: null, skillFile: null,
  };
  if (!stat) {
    if (recorded || baseline) result.manager = "trekoon";
    return result;
  }

  let dir = path;
  if (stat.isSymbolicLink()) {
    result.kind = "link";
    const raw = readlinkSync(path);
    const target = resolve(realpathSync(dirname(path)), raw);
    result.currentTarget = target;
    const expected = isAnchor ? bundled : anchor;
    const direct = target === expected || target === join(resolveLink(dirname(expected)) ?? dirname(expected), basename(expected));
    // A changed target invalidates our receipt, even if it looks like an old package path.
    const legacy = !receipt && (legacyBundle(target) || (!isAnchor && direct && legacyAnchor(anchor)));
    if (locked && direct) result.manager = "skills.sh";
    if (!locked && (receipt ? recorded === raw : legacy)) result.manager = "trekoon";
    const actual = resolveLink(path);
    if (!actual || !lstatSync(actual).isDirectory()) return { ...result, status: "broken" };
    dir = actual;
    if (recorded && recorded !== raw) result.status = "conflict";
    else if (isAnchor && info.scope === "local" && result.manager === "trekoon") result.status = "stale";
    else result.status = direct ? "ok" : result.manager === "trekoon" ? "stale" : "conflict";
  } else if (stat.isDirectory()) {
    result.kind = "directory";
    if (baseline) result.manager = "trekoon";
    result.status = isAnchor && (result.manager !== "user" || path === bundled) ? "ok" : "conflict";
  } else {
    return { ...result, kind: "other", status: "conflict" };
  }

  const file = join(dir, "SKILL.md");
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    return { ...result, status: "broken", modified: baseline && result.kind === "directory" ? true : null };
  }
  result.skillFile = file;
  const digest = dir === bundled ? bundledDigest : skillDigest(dir);
  result.inSync = digest === bundledDigest;
  if (baseline && result.kind === "directory") result.modified = digest !== baseline;
  if (result.modified) result.status = "conflict";
  else if (result.status === "ok" && !result.inSync) result.status = "stale";
  return result;
}
