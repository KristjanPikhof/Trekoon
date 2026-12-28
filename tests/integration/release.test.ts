import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "bun:test";

// Each side has to start before the other can finish.
const npm = `#!/bin/sh
set -eu
wait_for() {
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if test -f "$1"; then return; fi
    sleep 0.1
  done
  exit 2
}
echo "$*" >> calls
case "$1" in
  login)
    read -r answer
    test "$answer" = yes
    other=run ;;
  run)
    echo "test output" >&2
    other=login ;;
  publish)
    test -f login.done
    test -f run.done
    exit "$PUBLISH_STATUS" ;;
  *) exit 2 ;;
esac
touch "$1.started"
wait_for "$other.started"
if test "$FIRST" != "$1"; then wait_for "$other.done"; fi
if test "$FAIL" = "$1"; then exit 1; fi
touch "$1.done"
`;

function release(first: string, fail = "") {
  const cwd = mkdtempSync(join(tmpdir(), "trekoon-release-"));
  try {
    writeFileSync(join(cwd, "npm"), npm, { mode: 0o755 });
    const script = join(import.meta.dir, "../../scripts/release.ts");
    const result = Bun.spawnSync([process.execPath, script, "--dry-run", "--tag", "next"], {
      cwd, stdin: Buffer.from("yes\n"),
      env: { PATH: `${cwd}:/usr/bin:/bin`, FIRST: first, FAIL: fail, PUBLISH_STATUS: fail === "publish" ? "7" : "0" },
    });
    const calls = readFileSync(join(cwd, "calls"), "utf8").trim().split("\n");
    return { code: result.exitCode, stderr: result.stderr.toString(), calls };
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

for (const first of ["login", "run"]) {
  test(`release waits for both steps when npm ${first} finishes first`, () => {
    const { code, calls, stderr } = release(first);
    expect(code).toBe(0);
    expect(calls.slice(0, 2).sort()).toEqual(["login --auth-type=web", "run prepublishOnly"]);
    expect(calls.slice(2)).toEqual(["publish --ignore-scripts --dry-run --tag next"]);
    expect(stderr).not.toContain("test output");
  });

  test(`a failed npm ${first} stops the release before publication`, () => {
    const { code, calls, stderr } = release(first, first);
    expect(code).not.toBe(0);
    expect(calls).toHaveLength(2);
    if (first === "run") expect(stderr).toContain("test output");
  });
}

test("release returns the npm publish exit status", () => {
  expect(release("login", "publish").code).toBe(7);
});
