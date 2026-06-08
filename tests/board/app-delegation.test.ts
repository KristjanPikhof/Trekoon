import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

describe("board app delegated action wiring", () => {
  test("forwards recently-done load-more actions to delegation", () => {
    const appSource = readFileSync(join(process.cwd(), "src/board/assets/app.js"), "utf8");

    expect(appSource).toContain("loadMoreDoneEpics: () => actions.loadMoreDoneEpics()");
    expect(appSource).toContain("loadMoreDoneTasks: () => actions.loadMoreDoneTasks()");
  });
});
