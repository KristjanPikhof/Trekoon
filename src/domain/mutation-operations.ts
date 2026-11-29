export const ENTITY_OPERATIONS = {
  epic: {
    created: "epic.created",
    updated: "epic.updated",
    deleted: "epic.deleted",
  },
  task: {
    created: "task.created",
    updated: "task.updated",
    deleted: "task.deleted",
  },
  subtask: {
    created: "subtask.created",
    updated: "subtask.updated",
    deleted: "subtask.deleted",
  },
  dependency: {
    added: "dependency.added",
    removed: "dependency.removed",
  },
} as const;
