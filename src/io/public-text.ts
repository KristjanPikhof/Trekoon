// Historical evidence can predate validation of artifact URLs.
export function publicText(text: string): string {
  return text.replace(/https?:\/\/[^\s<>"']+/gi, ref => {
    const url = URL.canParse(ref) ? new URL(ref) : null;
    return url && !url.username && !url.password && !url.search && !url.hash ? ref : "[private URL]";
  });
}

/** Sanitize JSON views without changing the saved evidence or the data used to check it. */
export function publicPilotData<T>(data: T): T {
  return JSON.parse(JSON.stringify(data, (_key, value: unknown) =>
    typeof value === "string" ? publicText(value) : value));
}
