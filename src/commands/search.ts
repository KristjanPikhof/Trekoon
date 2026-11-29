import type { TrackerDomain } from "../domain/tracker-domain";
import type { NodeKind, SearchEntityMatch } from "../domain/types";
import { failResult, okResult } from "../io/output";
import type { CliResult } from "../runtime/command-types";
import {
  SEARCH_FIELDS,
  findUnknownOption,
  parseCsvEnumOption,
  readMissingOptionValue,
  readOption,
  type ParsedArgs,
} from "./arg-parser";
import { failMissingOptionValue, unknownOption } from "./error-utils";

const SEARCH_OPTIONS = ["fields", "preview"] as const;

function invalidSearchInput(command: string, human: string, message: string, data: Record<string, unknown>): CliResult {
  return failResult({
    command,
    human,
    data,
    error: {
      code: "invalid_input",
      message,
    },
  });
}

function formatSearchHuman(matches: readonly SearchEntityMatch[]): string {
  if (matches.length === 0) {
    return "No matches found.";
  }

  return matches
    .map(
      (match) =>
        `${match.kind} ${match.id}: ${match.fields
          .map((field) => `${field.field}(${field.count}) "${field.snippet}"`)
          .join(", ")}`,
    )
    .join("\n");
}

export function searchScope(
  kind: NodeKind,
  parsed: ParsedArgs,
  search: TrackerDomain["searchTaskScope"],
): CliResult {
  const command = `${kind}.search`;
  const unknown = findUnknownOption(parsed, SEARCH_OPTIONS);
  if (unknown !== undefined) return unknownOption(command, unknown, SEARCH_OPTIONS);

  const missing = readMissingOptionValue(parsed.missingOptionValues, "fields");
  if (missing !== undefined) return failMissingOptionValue(command, missing);

  const id = parsed.positional[1] ?? "";
  const searchText = parsed.positional[2] ?? "";
  if (id.length === 0 || searchText.trim().length === 0) {
    return invalidSearchInput(
      command,
      `Usage: trekoon ${kind} search <${kind}-id> "search text" [--fields <csv>] [--preview]`,
      "Missing search target",
      { [`${kind}Id`]: id },
    );
  }

  const fields = readOption(parsed.options, "fields");
  const parsedFields = parseCsvEnumOption(fields, SEARCH_FIELDS);
  if (parsedFields.empty || parsedFields.invalidValues.length > 0) {
    return invalidSearchInput(command, "Invalid --fields value. Use title, description, or title,description.", "Invalid --fields value", {
      fields,
      invalidFields: parsedFields.invalidValues,
      allowedFields: [...SEARCH_FIELDS],
    });
  }

  const { matches, summary } = search(id, searchText, parsedFields.values);
  return okResult({
    command,
    human: formatSearchHuman(matches),
    data: {
      scope: { kind, id },
      query: { search: searchText, fields: parsedFields.values, mode: "preview" },
      summary,
      matches,
    },
  });
}
