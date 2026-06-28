import { createServer, type Server as NetServer } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";

import { MutationService } from "../../src/domain/mutation-service";
import { startBoardServer } from "../../src/board/server";
import { BoardAssetError } from "../../src/board/types";
import { openTrekoonDatabase } from "../../src/storage/database";
import { resolveStoragePaths } from "../../src/storage/path";

const BOARD_SERVER_STATE_FILENAME = "board-server.json";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace: string = mkdtempSync(join(tmpdir(), "trekoon-board-server-"));
  tempDirs.push(workspace);
  return workspace;
}

function createAssetRoot(): string {
  const assetRoot: string = mkdtempSync(join(tmpdir(), "trekoon-board-assets-"));
  tempDirs.push(assetRoot);
  writeFileSync(join(assetRoot, "index.html"), "<html><body>board</body></html>\n", "utf8");
  return assetRoot;
}

function prepareBoardAssets(workspace: string): { stateFile: string; assetRoot: string } {
  const paths = resolveStoragePaths(workspace);
  return {
    stateFile: join(paths.storageDir, BOARD_SERVER_STATE_FILENAME),
    assetRoot: createAssetRoot(),
  };
}

async function occupyPort(): Promise<{ blocker: NetServer; port: number }> {
  const blocker: NetServer = createServer();

  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(0, "127.0.0.1", () => {
      blocker.off("error", reject);
      resolve();
    });
  });

  const address = blocker.address();
  if (address === null || typeof address === "string") {
    blocker.close();
    throw new Error("Expected blocker server to expose a numeric port");
  }

  return {
    blocker,
    port: address.port,
  };
}

// Token-revoke-on-rotation: when the first GET carries `?token=` the server
// responds 302 with Set-Cookie, then the cookie carries auth on the
// redirect. Bun's fetch follows redirects but does NOT carry cookies across
// them, so tests have to do the cookie hop manually.
async function fetchFollowingTokenRedirect(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<Response> {
  const initial = await fetch(url, { ...init, redirect: "manual" });
  if (initial.status !== 302) {
    return initial;
  }
  const location = initial.headers.get("location") ?? "/";
  const targetUrl = location.startsWith("http")
    ? location
    : `${new URL(url).origin}${location}`;
  return fetch(targetUrl, {
    ...init,
    headers: {
      ...(init?.headers as Record<string, string> | undefined),
      cookie: `trekoon_board_session=${encodeURIComponent(token)}`,
    },
  });
}

async function closeBlocker(blocker: NetServer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    blocker.close((error?: Error | null) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

afterEach(async (): Promise<void> => {
  while (tempDirs.length > 0) {
    const next: string | undefined = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("board server", (): void => {
  test("reuses the last successful repo-local port across runs", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { stateFile, assetRoot } = prepareBoardAssets(workspace);

    const firstServer = startBoardServer({ cwd: workspace, token: "first-token", assetRootOverride: assetRoot });
    const firstResponse = await fetchFollowingTokenRedirect(firstServer.url, "first-token");
    const firstBody = await firstResponse.text();

    expect(firstResponse.status).toBe(200);
    expect(firstBody).toContain("board");
    expect(JSON.parse(readFileSync(stateFile, "utf8"))).toEqual({
      preferredPort: firstServer.port,
    });

    firstServer.stop();

    const secondServer = startBoardServer({ cwd: workspace, token: "second-token", assetRootOverride: assetRoot });
    const secondResponse = await fetchFollowingTokenRedirect(secondServer.url, "second-token");

    expect(secondServer.port).toBe(firstServer.port);
    expect(secondResponse.status).toBe(200);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))).toEqual({
      preferredPort: secondServer.port,
    });

    secondServer.stop();
  });

  test("falls back to a random port when the preferred port is unavailable", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { stateFile, assetRoot } = prepareBoardAssets(workspace);
    const { blocker, port: occupiedPort } = await occupyPort();

    try {
      mkdirSync(dirname(stateFile), { recursive: true });
      writeFileSync(stateFile, `${JSON.stringify({ preferredPort: occupiedPort }, null, 2)}\n`, "utf8");

      const boardServer = startBoardServer({ cwd: workspace, token: "fallback-token", assetRootOverride: assetRoot });
      const response = await fetchFollowingTokenRedirect(boardServer.url, "fallback-token");

      expect(response.status).toBe(200);
      expect(boardServer.port).not.toBe(occupiedPort);
      expect(boardServer.origin).toBe(`http://127.0.0.1:${boardServer.port}`);
      expect(JSON.parse(readFileSync(stateFile, "utf8"))).toEqual({
        preferredPort: boardServer.port,
      });

      boardServer.stop();
    } finally {
      await closeBlocker(blocker);
    }
  });

  test("serves index fallback with no-store headers for deep board routes", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "overlay token", assetRootOverride: assetRoot });

    try {
      const response = await fetchFollowingTokenRedirect(
        `${boardServer.origin}/epics/mobile/detail?token=${encodeURIComponent("overlay token")}`,
        "overlay token",
      );
      const body = await response.text();

      expect(boardServer.url).toBe(`${boardServer.origin}/?token=overlay%20token`);
      expect(boardServer.fallbackUrl).toBe(boardServer.origin);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(body).toContain("board");
      expect(body).toContain("trekoon-board-bootstrap");
      expect(body).toContain('"token":"overlay token"');
    } finally {
      boardServer.stop();
    }
  });

  test("deep-links startup URLs to the latest edited epic activity", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);
    const storage = openTrekoonDatabase(workspace);
    let latestEpicId = "";

    try {
      const mutations = new MutationService(storage.db, workspace);
      const olderEpic = mutations.createEpic({ title: "Older epic", description: "Contains latest activity" });
      const newerEpic = mutations.createEpic({ title: "Newer epic", description: "Newer row, older activity" });
      const activeTask = mutations.createTask({ epicId: olderEpic.id, title: "Active task", description: "Has latest subtask edit" });
      const staleTask = mutations.createTask({ epicId: newerEpic.id, title: "Stale task", description: "Not latest anymore" });
      const activeSubtask = mutations.createSubtask({ taskId: activeTask.id, title: "Recent subtask edit" });

      storage.db.query("UPDATE epics SET updated_at = ? WHERE id = ?;").run(100, olderEpic.id);
      storage.db.query("UPDATE epics SET updated_at = ? WHERE id = ?;").run(500, newerEpic.id);
      storage.db.query("UPDATE tasks SET updated_at = ? WHERE id = ?;").run(200, activeTask.id);
      storage.db.query("UPDATE tasks SET updated_at = ? WHERE id = ?;").run(600, staleTask.id);
      storage.db.query("UPDATE subtasks SET updated_at = ? WHERE id = ?;").run(900, activeSubtask.id);

      latestEpicId = olderEpic.id;
    } finally {
      storage.close();
    }

    const boardServer = startBoardServer({ cwd: workspace, token: "latest-token", assetRootOverride: assetRoot });

    try {
      expect(boardServer.initialEpicId).toBe(latestEpicId);
      expect(boardServer.url).toBe(`${boardServer.origin}/?token=latest-token#epic=${latestEpicId}`);
      expect(boardServer.fallbackUrl).toBe(`${boardServer.origin}/#epic=${latestEpicId}`);

      const response = await fetch(boardServer.url, { redirect: "manual" });

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`/#epic=${latestEpicId}`);
    } finally {
      boardServer.stop();
    }
  });

  test("embeds bootstrap auth token but never inlines snapshot data in index.html", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "manual-open-token", assetRootOverride: assetRoot });

    try {
      const response = await fetchFollowingTokenRedirect(boardServer.url, "manual-open-token");
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).toContain("trekoon-board-bootstrap");
      expect(body).toContain('"token":"manual-open-token"');
      // Snapshot must never be inlined in index.html anymore.
      expect(body).not.toContain('"snapshot":');
      expect(body).not.toContain('"epics":');
      expect(body).not.toContain('"tasks":');
    } finally {
      boardServer.stop();
    }
  });

  test("snapshot is fetched via API rather than inlined in HTML for deep routes", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "deep-route-snapshot", assetRootOverride: assetRoot });

    try {
      const response = await fetchFollowingTokenRedirect(
        `${boardServer.origin}/epics/m?token=${encodeURIComponent("deep-route-snapshot")}`,
        "deep-route-snapshot",
      );
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(body).not.toContain('"snapshot":');
    } finally {
      boardServer.stop();
    }
  });

  test("serves static assets with cache-busting headers", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);
    mkdirSync(join(assetRoot, "static"), { recursive: true });
    writeFileSync(join(assetRoot, "static", "app.js"), "console.log('board runtime');\n", "utf8");

    const boardServer = startBoardServer({ cwd: workspace, token: "asset-token", assetRootOverride: assetRoot });

    try {
      const response = await fetch(`${boardServer.origin}/static/app.js`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toContain("text/javascript");
      expect(body).toContain("board runtime");
    } finally {
      boardServer.stop();
    }
  });

  test("rejects path traversal attempts and falls back to index.html for unknown paths", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "traversal-token", assetRootOverride: assetRoot });

    try {
      const response = await fetchFollowingTokenRedirect(
        `${boardServer.origin}/../../etc/passwd?token=traversal-token`,
        "traversal-token",
      );

      // Path traversal must not escape the asset root: the server falls back
      // to authenticated index.html instead of leaking outside files.
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      const body = await response.text();
      expect(body).toContain("board");
    } finally {
      boardServer.stop();
    }
  });

  test("missing installed assets surface a deterministic BoardAssetError without leaking the token", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const missingAssetRoot: string = join(workspace, "does-not-exist");

    let captured: unknown = null;
    try {
      startBoardServer({
        cwd: workspace,
        token: "must-not-leak-token",
        assetRootOverride: missingAssetRoot,
      });
    } catch (error) {
      captured = error;
    }

    expect(captured).toBeInstanceOf(BoardAssetError);
    const assetError = captured as BoardAssetError;
    expect(assetError.code).toBe("missing_asset");
    expect(assetError.message).not.toContain("must-not-leak-token");
    expect(JSON.stringify(assetError.details)).not.toContain("must-not-leak-token");
    // Path/source metadata is permitted in the error payload.
    expect(assetError.details.assetRoot).toBe(missingAssetRoot);
    expect(assetError.details.source).toBe("override");
  });

  test("cleans board resources when preferred port persistence fails", (): void => {
    const workspace: string = createWorkspace();
    const { stateFile, assetRoot } = prepareBoardAssets(workspace);
    mkdirSync(stateFile, { recursive: true });

    expect(() => {
      startBoardServer({ cwd: workspace, token: "persist-failure-token", assetRootOverride: assetRoot });
    }).toThrow("Board server could not persist preferred port");
  });
});
