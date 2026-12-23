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
