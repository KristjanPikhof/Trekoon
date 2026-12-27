import type { NodeKind } from "../domain/types";
import { failResult } from "../io/output";
import type { CliResult } from "../runtime/command-types";
import {
  findUnknownOption, hasFlag, parseCsvOption, parseStrictNonNegativeInt, parseStrictPositiveInt,
  readMissingOptionValue, readOption, readUnexpectedPositionals, type ParsedArgs,
} from "./arg-parser";
import { failMissingOptionValue, failUnexpectedPositionals, unknownOption } from "./error-utils";
import { DEFAULT_OPEN_TASK_STATUSES, statusPriority } from "./task-readiness";

const DEFAULT_LIMIT = 10;

interface ListOptions {
  readonly includeAll: boolean;
  readonly statuses: readonly string[] | undefined;
  readonly limit: number | undefined;
  readonly cursor: number | undefined;
  readonly view: string | undefined;
}

const VIEW_MODES = ["table", "compact"];
const FILTER_OPTIONS = ["status", "s", "limit", "l", "cursor"];
const PARENT_OPTIONS = { epic: [], task: ["epic", "e"], subtask: ["task", "t"] };

export function parseListOptions(kind: NodeKind, parsed: ParsedArgs): ListOptions | CliResult {
  const command = kind + ".list";
  const parent = PARENT_OPTIONS[kind];
  const allowed = [...parent, ...FILTER_OPTIONS, "all", "view"];
  const unknown = findUnknownOption(parsed, allowed);
  if (unknown !== undefined) return unknownOption(command, unknown, allowed);
  const extra = readUnexpectedPositionals(parsed, kind === "subtask" ? 2 : 1);
  if (extra.length) return failUnexpectedPositionals(command, extra);

  // Preserve the first reported error when several options are invalid.
  const requiredValues = kind === "epic" ? [...FILTER_OPTIONS, "view"] : ["view", ...FILTER_OPTIONS, ...parent];
  const missing = readMissingOptionValue(parsed.missingOptionValues, ...requiredValues);
  if (missing !== undefined) return failMissingOptionValue(command, missing);

  function invalid(human: string, message: string, data: Record<string, unknown>) {
    return failResult({ command, human, data, error: { code: "invalid_input", message } });
  }
  function conflict(flag: string) {
    return invalid(`Use either --all or --${flag}, not both.`, `--all and --${flag} are mutually exclusive`,
      { code: "invalid_input", flags: ["all", flag] });
  }

  const view = readOption(parsed.options, "view");
  if (view !== undefined && !VIEW_MODES.includes(view)) {
    const showOnly = kind !== "subtask" && (view === "detail" || view === "tree");
    const message = showOnly ? `Invalid --view for ${kind} list` : "Invalid --view value";
    return invalid(message + ". Use: table, compact", message, { view, allowedViews: VIEW_MODES });
  }

  const includeAll = hasFlag(parsed.flags, "all");
  const rawStatuses = readOption(parsed.options, "status", "s");
  const rawLimit = readOption(parsed.options, "limit", "l");
  const rawCursor = readOption(parsed.options, "cursor");
  if (includeAll && rawStatuses !== undefined) return conflict("status");
  if (includeAll && rawLimit !== undefined) return conflict("limit");
  if (includeAll && rawCursor !== undefined && kind !== "epic") return conflict("cursor");

  const statuses = parseCsvOption(rawStatuses);
  if (statuses?.length === 0) {
    const human = kind === "epic" ? "Invalid --status value. Provide at least one status." : "Provide at least one status with --status.";
    return invalid(human, "Invalid --status value", { code: "invalid_input", status: rawStatuses });
  }
  const limit = parseStrictPositiveInt(rawLimit);
  if (Number.isNaN(limit)) {
    return invalid("Invalid --limit value. Use an integer >= 1.", "Invalid --limit value", { code: "invalid_input", limit: rawLimit });
  }
  const cursor = parseStrictNonNegativeInt(rawCursor);
  if (Number.isNaN(cursor)) {
    return invalid("Invalid --cursor value. Use an integer >= 0.", "Invalid --cursor value", { code: "invalid_input", cursor: rawCursor });
  }
  if (includeAll && rawCursor !== undefined) return conflict("cursor");
  return { includeAll, statuses, limit, cursor, view };
}

/** All three list commands use the same ordering, page boundaries and machine metadata. */
export function listPage<T extends { id: string; createdAt: number; status: string }>(
  records: readonly T[],
  { includeAll, statuses, limit, cursor, view }: ListOptions,
  parent: { epicId?: string | null; taskId?: string | null } = {},
): { items: T[]; meta: Record<string, unknown> } {
  const selected = includeAll ? null : statuses ?? [...DEFAULT_OPEN_TASK_STATUSES];
  const allowed = selected && new Set<string>(selected);
  const sorted = allowed ? records.filter(item => allowed.has(item.status)) : [...records];
  sorted.sort((a, b) => statusPriority(a.status) - statusPriority(b.status)
    || a.createdAt - b.createdAt || a.id.localeCompare(b.id));

  const start = cursor ?? 0;
  const size = limit ?? DEFAULT_LIMIT;
  const items = includeAll ? sorted : sorted.slice(start, start + size);
  const next = start + items.length;
  const hasMore = next < sorted.length;
  return {
    items,
    meta: {
      pagination: { hasMore, nextCursor: hasMore ? String(next) : null },
      defaults: {
        statuses: !includeAll && statuses === undefined ? [...DEFAULT_OPEN_TASK_STATUSES] : null,
        limit: !includeAll && limit === undefined ? DEFAULT_LIMIT : null,
        cursor: cursor === undefined ? 0 : null,
        view: view === undefined ? "table" : null,
      },
      filters: { ...parent, statuses: selected, includeAll },
      truncation: { applied: hasMore, returned: items.length, limit: includeAll ? null : size },
    },
  };
}
