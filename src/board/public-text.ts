import { redactSensitive } from "../commands/error-utils";
import { publicText } from "../io/public-text";

// Quoted paths can contain spaces. Keep whole URLs, even when their routes start with /home/.
const LOCAL_FILE = /(?<![\w./-])(["']?)(?:file:\/\/)?\/(?:Users|home|private|tmp|var\/folders)\/[^\r\n]*?\1(?=$|[\s<>"',;)])/giu;

export function publicBoardText(text: string): string {
  return redactSensitive(publicText(text), "prose").replace(LOCAL_FILE, "$1[local file]$1");
}
