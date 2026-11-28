import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fingerprint, issueRole, readRole } from "../../src/pilot/role";

describe("local assignment role delivery", () => {
  test("only the private worker file contains the issued credential and failed activation cleans it up", () => {
    const dir = mkdtempSync(join(tmpdir(), "trekoon-roles-"));
    const path = join(dir, "worker");
    const role = { epicId: "e", taskId: "t", kind: "worker" as const, name: "client" };
    try {
      expect(() =>
        issueRole(path, role, () => {
          throw new Error("stale assignment");
        })
      ).toThrow("stale");
      expect(existsSync(path)).toBe(false);
      const hash = issueRole(path, role, (value) => value);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const issued = readRole(path)!;
      expect(fingerprint(issued.secret)).toBe(hash);
      expect(issued.taskId).toBe("t");
      expect(() => issueRole(path, role, (value) => value)).toThrow();
      expect(readRole(path)).toEqual(issued);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
