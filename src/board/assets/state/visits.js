// Only versions, readiness, counts, timestamps and IDs go into local storage. A reload
// continues the visit. Only navigation away advances its starting point.
export function createVisits(saved) {
  const visits = new Map(Object.entries(saved ?? {}));
  let current = null;
  let previousSnapshot;
  let tasks;

  function observe(snapshot, id) {
    const epic = snapshot.epics.find(item => item.id === id);
    if (!epic) return;
    const prior = visits.get(id);
    const versions = prior?.versions ?? {};
    const changed = new Set(Array.isArray(prior?.changed) ? prior.changed : []);
    const generatedAt = snapshot.generatedAt ?? 0;
    let at = Math.max(prior?.at ?? 0, epic.createdAt, epic.conversationUpdatedAt || 0, epic.pilot?.closure?.at || 0);
    for (const taskId of epic.taskIds) {
      const task = tasks.get(taskId);
      const progress = epic.progress?.tasks?.[taskId];
      const version = progress?.activityVersion ?? task.version ?? 0;
      const ready = progress?.isReady === true;
      const previous = versions[taskId];
      // Completing a prerequisite can release a task without editing its own row.
      if (previous && (version < previous.version ||
        (version === previous.version && (previous.ready === ready || generatedAt < prior.generatedAt)))) continue;
      if (prior) changed.add(taskId);
      versions[taskId] = { version, ready };
      at = Math.max(at, progress?.updatedAt || task.updatedAt);
    }
    const boundary = prior?.boundary ?? {
      visitSince: at, firstVisit: true, visitCompleted: epic.progress?.completed, visitTotal: epic.progress?.total,
    };
    visits.set(id, { versions, at, generatedAt: Math.max(prior?.generatedAt ?? 0, generatedAt), changed: [...changed], boundary });
    return { ...boundary, changedTaskIds: changed };
  }

  function update(state, next) {
    if (current === next && previousSnapshot?.tasks === state.snapshot.tasks) return;
    if (current && current !== next) {
      const visit = visits.get(current);
      const progress = previousSnapshot.epics.find(item => item.id === current)?.progress;
      visit.changed = [];
      visit.boundary = {
        visitSince: visit.at, firstVisit: false, visitCompleted: progress?.completed, visitTotal: progress?.total,
      };
    }
    // Keep an observed update even if a delayed response arrives before the reader returns.
    if (previousSnapshot !== state.snapshot) {
      tasks = new Map(state.snapshot.tasks.map(task => [task.id, task]));
      for (const id of visits.keys()) if (id !== next) observe(state.snapshot, id);
    }
    Object.assign(state, next ? observe(state.snapshot, next) : {
      changedTaskIds: new Set(), visitSince: null, firstVisit: false, visitCompleted: null, visitTotal: null,
    });
    current = next;
    previousSnapshot = state.snapshot;
  }

  return { update, serialize: () => Object.fromEntries(visits) };
}
