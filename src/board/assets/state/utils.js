/** @type {readonly string[]} */
export const STATUS_ORDER = ["todo", "blocked", "in_progress", "done"];

/** @type {readonly string[]} */
export const VIEW_MODES = ["kanban", "list"];

export const IDEA_STATUSES = { open: "Open", planned: "Planned", archived: "Archived" };

export function textareaValue(text) {
  return text.replace(/\r\n?/g, "\n");
}

export function ideaChanges(original, changes) {
  const updates = {};
  for (const field of ["title", "description"]) {
    const value = changes[field];
    if (value === undefined || original.maskedFields?.includes(field)) continue;
    if (value !== textareaValue(original[field])) updates[field] = value;
  }
  return updates;
}

const VALID_STATUSES = new Set(STATUS_ORDER);

/**
 * Normalize a raw status string into one of the canonical status values.
 * @param {string} rawStatus
 * @returns {"todo"|"blocked"|"in_progress"|"done"}
 */
export function normalizeStatus(rawStatus) {
  if (rawStatus === "in-progress") return "in_progress";
  if (VALID_STATUSES.has(rawStatus)) return rawStatus;
  return "todo";
}

/**
 * @param {unknown} value
 * @returns {any[]}
 */
function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * @param {{ id?: string }} record
 * @returns {string|null}
 */
function getId(record) {
  return typeof record?.id === "string" && record.id.length > 0 ? record.id : null;
}

function normalizeTimestamp(value, fallback) {
  const normalized = Number(value);
  return Number.isFinite(normalized) && normalized > 0 ? normalized : fallback;
}

function normalizeText(value, fallback = "") {
  return String(value ?? fallback).replace(/\\n/g, "\n");
}

function normalizeOwner(value) {
  return typeof value === "string" ? value : null;
}

export function searchContext(state) {
  if (state.screen === "ideas") return { scope: "ideas", activity: false, value: state.search };
  const tasks = state.screen === "tasks";
  const activity = tasks && state.pane === "conversation";
  const scope = activity ? "activity:" + state.selectedEpicId : tasks ? state.selectedEpicId : state.pane;
  return { scope, activity, value: activity ? state.activitySearch : state.search };
}

function normalizeSearchText(parts) {
  return parts.filter((part) => typeof part === "string" && part.length > 0).join(" ").toLowerCase();
}

/**
 * Normalize a server-provided version into a non-negative integer, or null if
 * the value is missing/invalid. The board uses this to populate If-Match
 * headers; non-integers and negative numbers are silently dropped here so the
 * mutation queue treats the entity as version-less (back-compat path).
 * @param {unknown} value
 * @returns {number|null}
 */
function normalizeVersion(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

// Only keep list fields, including when a thread read is ahead of the stream.
function normalizeIdeas(ideas) {
  return normalizeArray(ideas).filter(idea => getId(idea) && Number.isSafeInteger(idea.revision) && idea.revision > 0)
    .map(({ id, title, status, createdAt, updatedAt, revision, commentCount, epicId, taskIds, descriptionPreview }) => ({
      id, title, status, createdAt, updatedAt, revision, commentCount, epicId, taskIds: normalizeArray(taskIds),
      ...(typeof descriptionPreview === "string" && descriptionPreview.trim()
        ? { descriptionPreview: descriptionPreview.trim().match(/^.{0,160}/u)[0] } : {}),
    }))
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

/**
 * @param {any[]} tasks
 * @returns {Record<string, number>}
 */
function deriveCounts(tasks) {
  return STATUS_ORDER.reduce((counts, status) => {
    counts[status] = tasks.filter((task) => task.status === status).length;
    return counts;
  }, {});
}

/**
 * Normalize a raw board snapshot into the canonical shape with search text,
 * dependency cross-references, and epic counts.
 * @param {object} rawSnapshot
 * @param {object} [previous] Last normalized snapshot when merging a delta.
 * @returns {object}
 */
export function normalizeSnapshot(rawSnapshot, previous) {
  // An idea-only delta leaves the normalized work graph intact.
  if (previous && ["epics", "tasks", "subtasks", "dependencies"].every(key => rawSnapshot[key] === previous[key])) {
    return { ...previous, generatedAt: rawSnapshot.generatedAt, ideas: normalizeIdeas(rawSnapshot.ideas) };
  }
  const rawEpics = normalizeArray(rawSnapshot?.epics);
  const rawTasks = normalizeArray(rawSnapshot?.tasks);
  const rawSubtasks = normalizeArray(rawSnapshot?.subtasks);
  const rawDependencies = normalizeArray(rawSnapshot?.dependencies);

  const taskIndex = new Map();
  const subtaskIndex = new Map();

  const tasks = rawTasks.flatMap((task) => {
    const taskId = getId(task);
    if (!taskId) {
      return [];
    }

    const createdAt = normalizeTimestamp(task.createdAt, Date.now());
    const normalizedTask = {
      id: taskId,
      kind: "task",
      epicId: task.epicId ?? task.epic?.id ?? null,
      title: normalizeText(task.title, "Untitled task"),
      description: normalizeText(task.description),
      status: normalizeStatus(task.status),
      owner: normalizeOwner(task.owner),
      createdAt,
      updatedAt: normalizeTimestamp(task.updatedAt, createdAt),
      version: normalizeVersion(task.version),
      blockedBy: [],
      blocks: [],
      subtasks: [],
      searchText: "",
    };

    taskIndex.set(normalizedTask.id, normalizedTask);
    return [normalizedTask];
  });

  const subtasks = rawSubtasks.flatMap((subtask) => {
    const subtaskId = getId(subtask);
    if (!subtaskId) {
      return [];
    }

    const createdAt = normalizeTimestamp(subtask.createdAt, Date.now());
    const normalizedSubtask = {
      id: subtaskId,
      kind: "subtask",
      taskId: subtask.taskId ?? subtask.task?.id ?? null,
      title: normalizeText(subtask.title, "Untitled subtask"),
      description: normalizeText(subtask.description),
      status: normalizeStatus(subtask.status),
      owner: normalizeOwner(subtask.owner),
      createdAt,
      updatedAt: normalizeTimestamp(subtask.updatedAt, createdAt),
      version: normalizeVersion(subtask.version),
      blockedBy: [],
      blocks: [],
      searchText: "",
    };

    subtaskIndex.set(normalizedSubtask.id, normalizedSubtask);
    return [normalizedSubtask];
  });

  for (const subtask of subtasks) {
    const parentTask = taskIndex.get(subtask.taskId);
    if (parentTask) {
      parentTask.subtasks.push(subtask);
    }
  }

  const dependencies = rawDependencies.flatMap((dependency) => {
    const dependencyId = getId(dependency);
    const sourceId = typeof dependency?.sourceId === "string" && dependency.sourceId.length > 0 ? dependency.sourceId : null;
    const dependsOnId = typeof dependency?.dependsOnId === "string" && dependency.dependsOnId.length > 0 ? dependency.dependsOnId : null;
    if (!dependencyId || !sourceId || !dependsOnId) {
      return [];
    }

    return [{
      id: dependencyId,
      sourceId,
      sourceKind: dependency.sourceKind === "subtask" ? "subtask" : "task",
      dependsOnId,
      dependsOnKind: dependency.dependsOnKind === "subtask" ? "subtask" : "task",
    }];
  });

  const lookupNode = (kind, id) => {
    if (kind === "subtask") {
      return subtaskIndex.get(id) ?? null;
    }
    return taskIndex.get(id) ?? null;
  };

  for (const dependency of dependencies) {
    const source = lookupNode(dependency.sourceKind, dependency.sourceId);
    const target = lookupNode(dependency.dependsOnKind, dependency.dependsOnId);
    if (source) {
      source.blockedBy.push(dependency.dependsOnId);
    }
    if (target) {
      target.blocks.push(dependency.sourceId);
    }
  }

  const epics = rawEpics.flatMap((epic) => {
    const epicId = getId(epic);
    if (!epicId) {
      return [];
    }

    const epicTasks = tasks.filter((task) => task.epicId === epicId);
    const createdAt = normalizeTimestamp(epic.createdAt, Date.now());
    const normalizedEpic = {
      ...(epic.pilot ? { pilot: epic.pilot } : {}),
      conversationVersion: epic.conversationVersion ?? 0,
      conversationUpdatedAt: epic.conversationUpdatedAt ?? 0,
      ...(epic.progress ? { progress: epic.progress } : {}),
      id: epicId,
      title: String(epic.title ?? "Untitled epic"),
      description: normalizeText(epic.description),
      status: normalizeStatus(String(epic.status ?? "todo")),
      createdAt,
      updatedAt: normalizeTimestamp(epic.updatedAt, createdAt),
      version: normalizeVersion(epic.version),
      taskIds: epicTasks.map((task) => task.id),
      counts: deriveCounts(epicTasks),
      searchText: "",
    };

    return [normalizedEpic];
  });

  const getDependencySearchText = (node) => [
    ...node.blockedBy,
    ...node.blockedBy.map((id) => {
      const dependencyNode = taskIndex.get(id) ?? subtaskIndex.get(id);
      return dependencyNode
        ? normalizeSearchText([dependencyNode.id, dependencyNode.title, dependencyNode.description, dependencyNode.status])
        : "";
    }),
  ];

  for (const subtask of subtasks) {
    subtask.searchText = normalizeSearchText([
      subtask.id,
      subtask.title,
      subtask.description,
      subtask.status,
      ...getDependencySearchText(subtask),
    ]);
  }

  for (const task of tasks) {
    task.searchText = normalizeSearchText([
      task.id,
      task.title,
      task.description,
      task.status,
      ...getDependencySearchText(task),
      ...task.subtasks.map((subtask) => `${subtask.title} ${subtask.description} ${subtask.status}`),
      ...task.subtasks.map((subtask) => subtask.searchText),
    ]);
  }

  const taskSearchTextByEpicId = new Map();
  for (const task of tasks) {
    if (!task.epicId) {
      continue;
    }

    const entries = taskSearchTextByEpicId.get(task.epicId) ?? [];
    entries.push(task.searchText);
    taskSearchTextByEpicId.set(task.epicId, entries);
  }

  return {
    repositoryId: rawSnapshot?.repositoryId ?? null,
    generatedAt: rawSnapshot?.generatedAt ?? null,
    ideas: normalizeIdeas(rawSnapshot?.ideas),
    epics: epics.map((epic) => ({
      ...epic,
      searchText: normalizeSearchText([
        epic.id,
        epic.title,
        epic.description,
        ...(taskSearchTextByEpicId.get(epic.id) ?? []),
      ]),
    })),
    tasks,
    subtasks,
    dependencies,
  };
}

// A queued response may arrive after a newer stream event. Task activity can
// advance an epic's progress without changing the epic row itself.
function isOlderRecord(current, incoming) {
  if (current.revision != null && (!Number.isSafeInteger(incoming.revision) || current.revision > incoming.revision)) return true;
  if (current.version > incoming.version || current.pilot?.version > incoming.pilot?.version ||
      current.conversationVersion > incoming.conversationVersion) return true;
  const tasks = current.progress?.tasks;
  if (!tasks || !incoming.progress?.tasks) return false;
  return Object.entries(incoming.progress.tasks).some(([id, next]) => tasks[id]?.activityVersion > next.activityVersion);
}

function mergeRecordsById(existingRecords, incomingRecords, deletedIds = []) {
  if (!incomingRecords.length && !deletedIds.length) return existingRecords;
  const deletedIdSet = new Set(deletedIds);
  const nextRecords = existingRecords.filter((record) => !deletedIdSet.has(record.id));
  const indexById = new Map(nextRecords.map((record, index) => [record.id, index]));

  for (const record of incomingRecords) {
    if (typeof record?.id !== "string" || record.id.length === 0) {
      continue;
    }

    const existingIndex = indexById.get(record.id);
    if (existingIndex === undefined) {
      indexById.set(record.id, nextRecords.length);
      nextRecords.push(record);
      continue;
    }

    if (isOlderRecord(nextRecords[existingIndex], record)) continue;
    nextRecords[existingIndex] = record;
  }

  return nextRecords;
}

// A reconnect can deliver a snapshot captured before a mutation reply. Keep
// newer rows individually so unrelated changes in that frame still land.
export function replaceIdeas(snapshot, incoming, latestFrame) {
  if (!Array.isArray(incoming.ideas)) return snapshot.ideas;
  const ids = new Set(incoming.ideas.map(getId));
  const olderOrTied = incoming.generatedAt != null && incoming.generatedAt <= latestFrame;
  const previous = olderOrTied ? snapshot.ideas : snapshot.ideas.filter(idea => ids.has(idea.id));
  return mergeRecordsById(previous, incoming.ideas);
}

export function applySnapshotDelta(snapshot, delta) {
  const baseSnapshot = snapshot && typeof snapshot === "object"
    ? snapshot
    : { generatedAt: null, epics: [], tasks: [], subtasks: [], dependencies: [] };

  if (!delta || typeof delta !== "object") {
    return baseSnapshot;
  }

  return {
    repositoryId: baseSnapshot.repositoryId,
    generatedAt: delta.generatedAt ?? baseSnapshot.generatedAt ?? null,
    ideas: mergeRecordsById(baseSnapshot.ideas ?? [], normalizeArray(delta.ideas), normalizeArray(delta.deletedIdeaIds)),
    epics: mergeRecordsById(baseSnapshot.epics ?? [], normalizeArray(delta.epics), normalizeArray(delta.deletedEpicIds)),
    tasks: mergeRecordsById(baseSnapshot.tasks ?? [], normalizeArray(delta.tasks), normalizeArray(delta.deletedTaskIds)),
    subtasks: mergeRecordsById(baseSnapshot.subtasks ?? [], normalizeArray(delta.subtasks), normalizeArray(delta.deletedSubtaskIds)),
    dependencies: mergeRecordsById(
      baseSnapshot.dependencies ?? [],
      normalizeArray(delta.dependencies),
      normalizeArray(delta.deletedDependencyIds),
    ),
  };
}

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Format a timestamp into a human-readable date string.
 * Uses a cached Intl.DateTimeFormat instance for performance.
 * @param {number|null|undefined} timestamp
 * @returns {string}
 */
export function formatDate(timestamp) {
  const normalized = Number(timestamp);
  if (!Number.isFinite(normalized) || normalized <= 0) return "Unknown";

  try {
    return dateFormatter.format(normalized);
  } catch {
    return "Unknown";
  }
}

/**
 * Escape HTML special characters to prevent XSS.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Valid status transitions mirroring the backend state machine (src/domain/types.ts).
 * @type {Map<string, Set<string>>}
 */
export const VALID_TRANSITIONS = new Map([
  ["todo", new Set(["in_progress", "blocked"])],
  ["in_progress", new Set(["done", "blocked"])],
  ["blocked", new Set(["in_progress", "todo"])],
  ["done", new Set(["in_progress"])],
]);

/**
 * Get the list of statuses a node can transition to from its current status.
 * @param {string} currentStatus
 * @returns {string[]}
 */
export function getValidTargets(currentStatus) {
  const targets = VALID_TRANSITIONS.get(currentStatus);
  return targets ? Array.from(targets) : [];
}

/**
 * Check whether transitioning from one status to another is valid.
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
export function isValidTransition(from, to) {
  const targets = VALID_TRANSITIONS.get(from);
  return targets ? targets.has(to) : false;
}

/**
 * Return the current status plus all valid targets, useful for populating
 * status select dropdowns.
 * @param {string} currentStatus
 * @returns {string[]}
 */
export function getSelectableStatuses(currentStatus) {
  return [currentStatus, ...getValidTargets(currentStatus)];
}
