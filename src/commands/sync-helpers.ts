import type { Database } from "bun:sqlite";

import { countBranchEventsSince } from "../sync/branch-db";
import { persistGitContext, resolveGitContext } from "../sync/git-context";
import { countAhead, loadCursor } from "../sync/service";
import type { GitContextSnapshot, SyncStatusSummary } from "../sync/types";
import type { TrekoonDatabase } from "../storage/database";

export const DEFAULT_SOURCE_BRANCH = "main";

function countPendingConflictsLocal(db: Database): number {
  const row = db
    .query("SELECT COUNT(*) AS count FROM sync_conflicts WHERE resolution = 'pending';")
    .get() as { count: number } | null;

  return row?.count ?? 0;
}

export function resolveSyncStatus(
  database: TrekoonDatabase,
  cwd: string,
  sourceBranch: string,
): SyncStatusSummary {
  const git: GitContextSnapshot = resolveGitContext(cwd);
  persistGitContext(database.db, git);

  const cursor = loadCursor(database.db, git.worktreePath, sourceBranch);
  const cursorToken: string = cursor?.cursor_token ?? "0:";
  const onSourceBranch: boolean = git.branchName !== null && git.branchName === sourceBranch;

  return {
    sourceBranch,
    ahead: countAhead(database.db, git.branchName, sourceBranch),
    behind: onSourceBranch ? 0 : countBranchEventsSince(database.db, sourceBranch, cursorToken),
    pendingConflicts: countPendingConflictsLocal(database.db),
    sameBranch: onSourceBranch,
    git,
  };
}
