import { STATUS_ORDER } from "./utils.js";

export const STATUS = {
  todo: "To do", ready: "Ready", assigned: "Assigned", in_progress: "In progress",
  waiting: "Waiting", blocked: "Blocked", needs: "Needs attention", reopened: "Reopened",
  paused: "Paused", returned: "Returned", review: "In review", accepted: "Accepted", done: "Done",
};
export const ORDINARY = ["todo", "in_progress", "blocked", "waiting", "done"];
const REVIEWED = ["todo", "in_progress", "review", "needs", "waiting", "accepted"];
const MEMBERS = { todo: ["ready", "assigned"], needs: ["reopened", "returned", "paused"] };
const DETAILED = REVIEWED.flatMap(key => MEMBERS[key] ?? key);
export const REVIEWED_FILTERS = REVIEWED.flatMap(key => [key, ...(MEMBERS[key] ?? [])]);

export function boardOptions(raw) {
  return {
    group: ["detailed", "assignee"].includes(raw?.group) ? raw.group : "status",
    sort: ["title", "plan"].includes(raw?.sort) ? raw.sort : "updated",
    filter: raw?.filter === "changed" || Object.hasOwn(STATUS, raw?.filter) ? raw.filter : "all",
    hideAccepted: raw?.hideAccepted === true,
    descriptions: raw?.descriptions === true,
    collapsed: Array.isArray(raw?.collapsed) ? raw.collapsed.filter(key => typeof key === "string") : [],
  };
}

function reviewNext(review) {
  if (review?.decision === "approve") return "Reviewer approved · Lead decides";
  if (review?.decision === "request-changes") return "Changes requested · Lead decides";
  if (review?.reviewer) return "Reviewer · " + review.reviewer;
  return review?.required ? "Lead assigns reviewer" : "Lead review";
}

export function taskPosition(epic, task, work = epic.pilot?.tasks.find(item => item.id === task.id)) {
  const { pilot } = epic;
  const progress = epic.progress?.tasks?.[task.id];
  let status = progress?.state ?? work?.state ?? task.status;
  if (status === "active") status = "in_progress";
  if (status === "blocked" && (pilot || progress?.unfinishedPrerequisiteIds?.length)) status = "waiting";
  if (!pilot && status === "ready") status = "todo";
  return { status, owner: progress ? progress.owner : pilot ? work?.worker : task.owner };
}

export function reopenedPrerequisite(title) {
  return `“${title}” was reopened.`;
}

export function dependencyCauses(progress, label) {
  const rechecks = new Set(progress?.recheckIds);
  return {
    rechecks: [...rechecks].map(id => reopenedPrerequisite(label(id))),
    prerequisites: (progress?.unfinishedPrerequisiteIds ?? []).filter(id => !rechecks.has(id)).map(label),
  };
}

function taskPresentation(store, epic, task, work, titles) {
  const { group, filter } = store.boardOptions;
  const query = store.searchQuery;
  const progress = epic.progress?.tasks?.[task.id];
  const { prerequisites, rechecks } = dependencyCauses(progress, id => titles.get(id) ?? "Unavailable prerequisite");
  const { status, owner } = taskPosition(epic, task, work);
  const category = MEMBERS.todo.includes(status) ? "todo" : MEMBERS.needs.includes(status) ? "needs" : status;
  const changed = store.changedTaskIds.has(task.id);
  const complete = status === "accepted" || status === "done";
  const matches = filter === "all" || (filter === "changed" ? changed : filter === category || filter === status);
  const reason = status === "review" && !work?.manualStatus ? reviewNext(work?.review)
    : status === "waiting" && prerequisites.length ? null : progress?.reason;
  const found = !query || [task.searchText, owner || "Unassigned", STATUS[status], STATUS[category], reason,
    ...prerequisites, ...rechecks, ...(work?.blockers ?? []), ...(work?.criteria?.map(item => item.outcome) ?? [])]
    .some(value => value?.toLowerCase().includes(query));

  const key = group === "assignee" ? owner || "" : group === "detailed" ? status : category;
  return {
    key, matches, found, complete,
    item: { task, status, owner, reason, prerequisites, rechecks, changed, needsAttention: category === "needs",
      updatedAt: progress?.updatedAt ?? task.updatedAt },
  };
}

function taskTitles({ tasks, subtasks }) {
  return new Map([...tasks, ...subtasks].map(task => [task.id, task.title]));
}

// A move can put a task behind several controls. Preserve every setting that still includes it.
export function revealTaskPatch(store, epic, task) {
  const work = epic.pilot?.tasks.find(item => item.id === task.id);
  const { key, matches, found, complete } = taskPresentation(store, epic, task, work, taskTitles(store.snapshot));
  const options = store.boardOptions;
  return {
    pane: "tools",
    search: found ? store.search : "",
    boardOptions: {
      ...options,
      filter: matches ? options.filter : "all",
      hideAccepted: !complete && options.hideAccepted,
      collapsed: options.collapsed.filter(item => item !== options.group + ":" + key),
    },
  };
}

// Filtering, grouping and keyboard order use the same snapshot, including live workflow updates.
export function groupTasks(store, epic) {
  let hiddenFinished = 0;
  if (!epic) return { taskGroups: [], hiddenFinished };
  const { group, sort, filter, hideAccepted, collapsed } = store.boardOptions;
  const { tasks } = store.snapshot;
  const pilot = epic.pilot;
  const plan = new Map(pilot?.tasks?.map((task, index) => [task.id, { task, index }]));
  const titles = taskTitles(store.snapshot);
  const groups = new Map();
  const query = store.searchQuery;
  if (group !== "assignee") {
    const statuses = !pilot ? ORDINARY : group === "detailed" ? DETAILED : REVIEWED;
    for (const status of statuses) groups.set(status, []);
  }

  for (const task of tasks) {
    if (task.epicId !== epic.id) continue;
    const work = plan.get(task.id)?.task;
    const { key, matches, found, complete, item } = taskPresentation(store, epic, task, work, titles);
    if (!matches || !found) continue;
    if (hideAccepted && complete) {
      hiddenFinished++;
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const result = [];
  for (const [name, items] of groups) {
    // Keep ordinary drop destinations reachable even when the column is empty.
    const dropStatus = !pilot && group !== "assignee" && STATUS_ORDER.includes(name) ? name : null;
    if (!items.length && (!dropStatus || query || filter !== "all" || (hideAccepted && name === "done"))) continue;
    if (sort === "updated") items.sort((a, b) => b.updatedAt - a.updatedAt);
    if (sort === "title") items.sort((a, b) => a.task.title.localeCompare(b.task.title));
    if (sort === "plan" && pilot) items.sort((a, b) => plan.get(a.task.id)?.index - plan.get(b.task.id)?.index);
    const key = group + ":" + name;
    result.push({
      key, items, dropStatus, collapsed: collapsed.includes(key),
      status: group === "assignee" ? null : name,
      label: group === "assignee" ? name || "Unassigned" : STATUS[name] ?? name,
    });
  }
  if (group === "assignee") result.sort((a, b) => a.label.localeCompare(b.label));
  return { taskGroups: result, hiddenFinished };
}
