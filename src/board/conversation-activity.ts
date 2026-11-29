import type { Database } from "bun:sqlite";

import { loadPilot } from "../pilot/workflow";

export interface BoardStatusChange {
  readonly id: string;
  readonly taskId: string | null;
  readonly status: string;
  readonly createdAt: number;
  readonly actor?: string;
}

/** Only report a transition when the retained event history contains both states. */
export function readConversationActivity(db: Database, epicId: string): BoardStatusChange[] {
  const changes = db.query<BoardStatusChange, [string, string]>(`
    WITH scoped AS (
      SELECT id, entity_id, entity_kind, created_at, json_extract(payload, '$.fields.status') AS status
      FROM events
      WHERE ((entity_kind = 'epic' AND entity_id = ?)
          OR (entity_kind = 'task' AND entity_id IN (SELECT id FROM tasks WHERE epic_id = ?)))
        AND operation IN ('epic.created', 'epic.updated', 'task.created', 'task.updated')
        AND json_valid(payload)
    ), history AS (
      SELECT *, lag(status) OVER (PARTITION BY entity_id ORDER BY created_at, id) AS previous
      FROM scoped WHERE typeof(status) = 'text'
    )
    SELECT id, CASE WHEN entity_kind = 'task' THEN entity_id END AS taskId,
           status, created_at AS createdAt
    FROM history WHERE previous IS NOT NULL AND previous != status
    ORDER BY created_at, id
  `).all(epicId, epicId);
  const pilot = loadPilot(db, epicId);
  if (!pilot) return changes;

  // The task's done flag alone carries no information about who reviewed it.
  // Only project the recorded public review actions, without their private payloads.
  for (const [index, event] of pilot.state.history.entries()) {
    if (!event.task || !["submit", "return", "accept"].includes(event.action)) continue;
    changes.push({
      id: `review/${epicId}/${index}`,
      taskId: event.task,
      status: event.action,
      actor: event.actor,
      createdAt: event.at,
    });
  }
  return changes.sort((a, b) => a.createdAt - b.createdAt);
}
