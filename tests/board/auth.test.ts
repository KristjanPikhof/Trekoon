import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, spyOn, test } from "bun:test";

import { startBoardServer } from "../../src/board/server";

const tempDirs: string[] = [];

function createWorkspace(): string {
  const workspace: string = mkdtempSync(join(tmpdir(), "trekoon-board-auth-"));
  tempDirs.push(workspace);
  return workspace;
}

function prepareBoardAssets(_workspace: string): { assetRoot: string } {
  const assetRoot: string = mkdtempSync(join(tmpdir(), "trekoon-board-auth-assets-"));
  tempDirs.push(assetRoot);
  writeFileSync(
    join(assetRoot, "index.html"),
    "<html><head><title>Trekoon Board</title></head><body><div id=\"app\">board</div></body></html>\n",
    "utf8",
  );
  return { assetRoot };
}

afterEach((): void => {
  while (tempDirs.length > 0) {
    const next: string | undefined = tempDirs.pop();
    if (next) {
      rmSync(next, { recursive: true, force: true });
    }
  }
});

describe("board server auth", (): void => {
  test("keeps both boards authenticated when two repositories share a browser", async () => {
    const first = startBoardServer({ cwd: createWorkspace(), token: "first" });
    const second = startBoardServer({ cwd: createWorkspace(), token: "second" });
    try {
      const boards = [first, second];
      const cookies = await Promise.all(boards.map(async board => {
        const response = await fetch(board.url, { redirect: "manual" });
        return response.headers.get("set-cookie")!.split(";")[0];
      }));
      const headers = { cookie: ["trekoon_board_session=old", ...cookies].join("; ") };
      for (const board of boards) {
        expect((await fetch(board.origin, { headers })).status).toBe(200);
        expect((await fetch(board.origin + "/api/snapshot", { headers })).status).toBe(200);
      }
    } finally {
      first.stop();
      second.stop();
    }
  });

  test("returns 401 with no snapshot or token when no credentials are provided", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "secret-token-value", assetRootOverride: assetRoot });

    try {
      const response = await fetch(boardServer.fallbackUrl);
      const body = await response.text();

      expect(response.status).toBe(401);
      expect(body).not.toContain("secret-token-value");
      expect(body).not.toContain("trekoon-board-bootstrap");
      expect(body).toContain("trekoon board open");
      expect(body).not.toContain('"snapshot":');
      expect(body).not.toContain('"token":');
    } finally {
      boardServer.stop();
    }
  });

  test("returns 401 with no snapshot or token for deep routes without credentials", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "deep-route-token", assetRootOverride: assetRoot });

    try {
      const response = await fetch(`${boardServer.origin}/epics/some-epic`);
      const body = await response.text();

      expect(response.status).toBe(401);
      expect(body).not.toContain("deep-route-token");
      expect(body).not.toContain("trekoon-board-bootstrap");
      expect(body).toContain("trekoon board open");
      expect(body).not.toContain('"snapshot":');
    } finally {
      boardServer.stop();
    }
  });

  test("returns 401 when an invalid query token is supplied", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "valid-token", assetRootOverride: assetRoot });

    try {
      const response = await fetch(`${boardServer.origin}/?token=wrong-token`);
      const body = await response.text();

      expect(response.status).toBe(401);
      expect(body).not.toContain("valid-token");
      expect(body).not.toContain("wrong-token");
      expect(body).not.toContain("trekoon-board-bootstrap");
      expect(body).toContain("trekoon board open");
    } finally {
      boardServer.stop();
    }
  });

  test("redirects with HttpOnly cookie and strips token from URL when valid query token is provided", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "session-token", assetRootOverride: assetRoot });

    try {
      // Token-revoke-on-rotation: the first GET with `?token=` must respond
      // with a 302 that installs the cookie and removes the token from the
      // URL bar, then redirect to the same path without the token query
      // parameter (P1 finding 8).
      const redirect = await fetch(boardServer.url, { redirect: "manual" });

      expect(redirect.status).toBe(302);

      const setCookie = redirect.headers.get("set-cookie");
      expect(setCookie).not.toBeNull();
      expect(setCookie ?? "").toContain(`trekoon_board_session_${boardServer.port}=session-token`);
      expect(setCookie ?? "").toContain("HttpOnly");
      expect(setCookie ?? "").toContain("Max-Age=86400");
      expect(setCookie ?? "").toContain("SameSite=Strict");
      expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");

      const location = redirect.headers.get("location");
      expect(location).not.toBeNull();
      expect(location ?? "").not.toContain("token=");
      expect(location ?? "").not.toContain("session-token");
      // Path-relative location to / preserves the loopback hostname the
      // browser dialed in with.
      expect(location ?? "").toBe("/");

      // Following the redirect with the just-installed cookie should yield
      // the bootstrap HTML.
      const followed = await fetch(`${boardServer.origin}${location ?? "/"}`, {
        headers: {
          cookie: setCookie!.split(";")[0]!,
        },
      });
      const body = await followed.text();
      expect(followed.status).toBe(200);
      expect(body).toContain("trekoon-board-bootstrap");
      expect(body).toContain('"token":"session-token"');
    } finally {
      boardServer.stop();
    }
  });

  test("accepts session cookie as valid credentials without query token", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "cookie-only-token", assetRootOverride: assetRoot });

    try {
      const response = await fetch(boardServer.fallbackUrl, {
        headers: {
          cookie: `trekoon_board_session=${encodeURIComponent("cookie-only-token")}`,
        },
      });
      const body = await response.text();

      expect(response.status).toBe(200);
      expect(body).toContain("trekoon-board-bootstrap");
    } finally {
      boardServer.stop();
    }
  });

  test("token redirect normalizes double-slash paths to a single-slash Location", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "normalize-token", assetRootOverride: assetRoot });

    try {
      const redirect = await fetch(`${boardServer.origin}//nested/path?token=normalize-token`, {
        redirect: "manual",
      });

      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("location")).toBe("/nested/path");
      expect((redirect.headers.get("location") ?? "").startsWith("//")).toBe(false);
      expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
    } finally {
      boardServer.stop();
    }
  });

  test("rejects invalid cookie credentials", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "real-token", assetRootOverride: assetRoot });
    const logs = [spyOn(console, "log"), spyOn(console, "warn"), spyOn(console, "error")];

    try {
      const response = await fetch(boardServer.fallbackUrl, {
        headers: {
          cookie: "trekoon_board_session=fake-cookie",
        },
      });
      const body = await response.text();

      expect(response.status).toBe(401);
      expect(body).not.toContain("real-token");
      const api = await fetch(`${boardServer.origin}/api/snapshot`, {
        headers: { cookie: "trekoon_board_session=fake-cookie" },
      });
      expect(api.status).toBe(401);
      const error = await api.text();
      expect(JSON.parse(error)).toMatchObject({ ok: false, error: { code: "unauthorized" } });
      expect(error).not.toMatch(/real-token|fake-cookie|snapshot|trekoon-board-bootstrap/);
      expect(body).not.toContain("trekoon-board-bootstrap");
      expect(body).toContain("trekoon board open");
      for (const log of logs) expect(Bun.inspect(log.mock.calls)).not.toMatch(/real-token|fake-cookie/);
    } finally {
      for (const log of logs) log.mockRestore();
      boardServer.stop();
    }
  });

  test("rejects token query parameters on API routes", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "api-query-token", assetRootOverride: assetRoot });

    try {
      const response = await fetch(`${boardServer.origin}/api/snapshot?token=api-query-token`);
      const body = await response.json() as { ok: boolean; error: { code: string } };

      expect(response.status).toBe(401);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("unauthorized");
    } finally {
      boardServer.stop();
    }
  });

  test("snapshot stream authenticates with cookie but rejects query tokens", async (): Promise<void> => {
    const workspace: string = createWorkspace();
    const { assetRoot } = prepareBoardAssets(workspace);

    const boardServer = startBoardServer({ cwd: workspace, token: "sse-cookie-token", assetRootOverride: assetRoot });

    try {
      const queryResponse = await fetch(`${boardServer.origin}/api/snapshot/stream?token=sse-cookie-token`, {
        headers: { accept: "text/event-stream" },
      });
      expect(queryResponse.status).toBe(401);

      const cookieResponse = await fetch(`${boardServer.origin}/api/snapshot/stream`, {
        headers: {
          accept: "text/event-stream",
          cookie: `trekoon_board_session=${encodeURIComponent("sse-cookie-token")}`,
        },
      });
      expect(cookieResponse.status).toBe(200);
      expect(cookieResponse.headers.get("content-type")).toContain("text/event-stream");
      await cookieResponse.body?.cancel().catch(() => {});
    } finally {
      boardServer.stop();
    }
  });
});
