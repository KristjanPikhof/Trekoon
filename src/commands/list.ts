import { DEFAULT_OPEN_TASK_STATUSES, statusPriority } from "./task-readiness";

const DEFAULT_LIMIT = 10;

interface ListOptions {
  readonly includeAll: boolean;
  readonly statuses: readonly string[] | undefined;
  readonly limit: number | undefined;
  readonly cursor: number | undefined;
  readonly view: string | undefined;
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
