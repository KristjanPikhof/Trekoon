// Only versions, counts, timestamps and IDs go into local storage. A reload
// continues the visit. Only navigation away advances its starting point.
export function createVisits(saved) {
  const visits = new Map(Object.entries(saved ?? {}));
  let current = null;
  let previousSnapshot;

  function observe(snapshot, id) {
    const epic = snapshot.epics.find(item => item.id === id);
    if (!epic) return;
    const prior = visits.get(id);
    const versions = prior?.versions ?? {};
    const changed = new Set(Array.isArray(prior?.changed) ? prior.changed : []);
    let at = Math.max(prior?.at ?? 0, epic.createdAt, epic.conversationUpdatedAt, epic.pilot?.closure?.at ?? 0);
    for (const task of snapshot.tasks) {
      if (task.epicId !== id) continue;
      const progress = epic.progress?.tasks?.[task.id];
      const version = progress?.activityVersion ?? task.version ?? 0;
      const previous = versions[task.id] ?? -1;
      if (version <= previous) continue;
      if (prior) changed.add(task.id);
      versions[task.id] = version;
      at = Math.max(at, progress?.updatedAt ?? task.updatedAt);
    }
    const boundary = prior?.boundary ?? {
      visitSince: at, firstVisit: true, visitCompleted: epic.progress?.completed, visitTotal: epic.progress?.total,
    };
    visits.set(id, { versions, at, changed: [...changed], boundary });
    return { ...boundary, changedTaskIds: changed };
  }

  function update(state, next) {
    if (current === next && previousSnapshot === state.snapshot) return;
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
