import { redactSensitive } from "../commands/error-utils";
import { publicText } from "../io/public-text";

const FILE_ROOT = /(?:file:\/\/)?\/(?:Users|home|private|tmp|var\/folders)\//u.source;
// A closing quote ends the path even when followed by punctuation.
const QUOTED_FILE = new RegExp(/(["'`])/u.source + FILE_ROOT + String.raw`[^\r\n]*?\1`, "giu");
// Keep web routes such as example.org/home/student. Allow escaped spaces and
// directory names such as Paper Studio/ in pasted paths.
const LOCAL_FILE = new RegExp(/(?<![\w./-])/u.source + FILE_ROOT +
  /(?:\\[ \t]|[ \t](?=[\w.-]+\/)|[^\s<>"'`,;)])*/u.source, "giu");

export function publicBoardText(text: string): string {
  return redactSensitive(publicText(text), "prose")
    .replace(QUOTED_FILE, "$1[local file]$1")
    .replace(LOCAL_FILE, "[local file]");
}

/** Redact a JSON view before formatting it for human or machine output. */
export function publicBoardData<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, function (key, value: unknown) {
    // Readiness maps use caller-supplied task keys. Omit private names to avoid collisions.
    if (publicBoardText(key) !== key) return undefined;
    return publicBoardField.call(this, key, value);
  }));
}

// The replacer visits each criterion again by ID, which can itself be "checks", "evidence" or "proof".
const criterionMaps = new WeakSet<object>();

// Probe the key alone. Slicing a redacted "id: text" can lose the prefix or expose part of the text.
function sensitiveCriterion(id: string): boolean {
  const sample = id + ": value";
  return redactSensitive(sample, "prose") !== sample;
}

function redactFinding(text: string, reference: boolean): string {
  if (text === "[local file]") return text;
  if (reference && (/^(?:git:)?(?:[a-f\d]{40}|[a-f\d]{64})$/iu.test(text) ||
    (/^https?:\/\/[^\s<>"']+$/iu.test(text) && publicBoardText(text) === text))) return text;
  return text.startsWith("note:") ? "note: REDACTED" : "REDACTED";
}

interface CheckContext {
  checks?: Readonly<Record<string, unknown>>;
  decision?: string;
  criterion?: string | null;
}

export function publicCheckReason(reason: string, context: CheckContext | void): string {
  // Acceptances repeat all findings as free text. Returns repeat only the fixes.
  if (context?.checks) {
    for (const [id, check] of Object.entries(context.checks)) {
      if (context.decision === "return" && check && typeof check === "object" && "pass" in check && !("fix" in check)) continue;
      if (sensitiveCriterion(id)) return "REDACTED";
    }
  }
  if (typeof context?.criterion === "string" && sensitiveCriterion(context.criterion)) return redactFinding(reason, false);
  return publicBoardText(reason);
}

// JSON replacers see values, but never rewrite property names. Omit private IDs
// instead of merging unrelated criteria under the same redacted key.
export function publicBoardField(this: CheckContext | void, key: string, value: unknown): unknown {
  if (typeof value === "string") {
    return key === "reason" ? publicCheckReason(value, this) : publicBoardText(value);
  }
  if (!value || typeof value !== "object" || Array.isArray(value) || !["checks", "evidence", "proof"].includes(key)) return value;
  if (this && criterionMaps.has(this)) return value;
  const visible: Record<string, unknown> = Object.create(null);
  criterionMaps.add(visible);
  for (const [id, item] of Object.entries(value as Record<string, unknown>)) {
    if (publicBoardText(id) !== id) continue;
    if (!sensitiveCriterion(id)) visible[id] = item;
    else if (typeof item === "string") visible[id] = redactFinding(item, key !== "checks");
    else if (item && typeof item === "object" && !Array.isArray(item)) {
      const record = item as Record<string, unknown>;
      const field = "pass" in record ? "pass" : "fix" in record ? "fix" : "label";
      const text = record[field];
      const label = key !== "checks" && field === "label";
      visible[id] = typeof text !== "string" || (label && record.status === "available")
        ? record : { ...record, [field]: redactFinding(text, label && record.status === "reference") };
    } else visible[id] = item;
  }
  return key === "checks" && !Object.keys(visible).length ? undefined : visible;
}
