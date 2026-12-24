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

// JSON replacers see values, but never rewrite property names. Omit private IDs
// instead of merging unrelated criteria under the same redacted key.
export function publicBoardField(key: string, value: unknown): unknown {
  if (typeof value === "string") return publicBoardText(value);
  if (!value || typeof value !== "object" || !["checks", "evidence", "proof"].includes(key)) return value;
  const visible: Record<string, unknown> = Object.create(null);
  for (const [id, item] of Object.entries(value as Record<string, unknown>)) {
    if (publicBoardText(id) !== id) continue;
    // Keep the same key context as the recorded "id: finding" in Activity.
    const clean = (text: string) => publicBoardText(id + ": " + text).slice(id.length + 2);
    if (typeof item === "string") visible[id] = clean(item);
    else if (item && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const field = "pass" in record ? "pass" : "fix" in record ? "fix" : "label";
      const text = record[field];
      visible[id] = typeof text === "string" ? { ...record, [field]: clean(text) } : record;
    } else visible[id] = item;
  }
  return visible;
}
