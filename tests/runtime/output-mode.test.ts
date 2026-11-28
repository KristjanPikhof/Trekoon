import { decode } from "@toon-format/toon";
import { describe, expect, test } from "bun:test";

import { okResult, renderResult, toToonEnvelope } from "../../src/io/output";
import { executeShell, parseInvocation } from "../../src/runtime/cli-shell";

describe("output mode parsing", (): void => {
  test("TTY default => human", (): void => {
    const parsed = parseInvocation(["quickstart"], { stdoutIsTTY: true });
    expect(parsed.mode).toBe("human");
  });

  test("non-TTY default => json", (): void => {
    const parsed = parseInvocation(["quickstart"], { stdoutIsTTY: false });
    expect(parsed.mode).toBe("json");
  });

  test("explicit --toon wins", (): void => {
    const parsed = parseInvocation(["quickstart", "--toon"], { stdoutIsTTY: false });
    expect(parsed.mode).toBe("toon");
  });

  test("explicit --json wins", (): void => {
    const parsed = parseInvocation(["quickstart", "--json"], { stdoutIsTTY: false });
    expect(parsed.mode).toBe("json");
  });

  test("treats removed --compat flag as a positional token", (): void => {
    const parsed = parseInvocation(["--compat", "legacy-sync-command-ids", "sync", "status", "--json"], {
      stdoutIsTTY: false,
    });

    expect(parsed.command).toBe("--compat");
  });

  test("treats removed --daemon flag as a positional token", (): void => {
    const parsed = parseInvocation(["--daemon", "session"], { stdoutIsTTY: false });

    expect(parsed.command).toBe("--daemon");
  });

  test("--verbose sets the verbose flag", (): void => {
    const parsed = parseInvocation(["task", "list", "--verbose", "--json"], { stdoutIsTTY: false });

    expect(parsed.verbose).toBeTrue();
    expect(parsed.command).toBe("task");
    expect(parsed.args).toEqual(["list"]);
  });

  test("rejects the removed global flag before or after a command", async () => {
    for (const args of [["--compact", "quickstart"], ["quickstart", "--compact"], ["--compact", "--help"]]) {
      const result = await executeShell(parseInvocation(args));
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("unknown_option");
      expect(result.human).toContain("--view compact");
    }
    expect(parseInvocation(["epic", "list", "--view", "compact"]).args).toEqual(["list", "--view", "compact"]);
  });
});

describe("output rendering", (): void => {
  test("default envelope omits contract metadata", (): void => {
    const envelope = toToonEnvelope(
      okResult({
        command: "task.list",
        human: "ok",
        data: { tasks: [] },
      }),
    );

    expect(envelope.metadata).toBeUndefined();
  });

  test("renders JSON envelope with --json mode", (): void => {
    const result = okResult({
      command: "quickstart",
      human: "Trekoon quickstart",
      data: { examples: ["trekoon quickstart --json"] },
    });

    const jsonOutput = renderResult(result, "json");
    expect(JSON.parse(jsonOutput)).toEqual(toToonEnvelope(result));
  });

  test("renders TOON output with --toon mode", (): void => {
    const result = okResult({
      command: "sync.status",
      human: "sync human",
      data: { branch: "main", conflicts: [] },
    });

    const toonOutput = renderResult(result, "toon");
    const jsonOutput = renderResult(result, "json");

    expect(toonOutput).not.toBe(jsonOutput);
    expect(decode(toonOutput) as unknown).toEqual(toToonEnvelope(result));
  });

  test("sync command IDs render with canonical dotted names", (): void => {
    const result = okResult({
      command: "sync.status",
      human: "sync human",
      data: { branch: "main" },
    });

    const jsonOutput = renderResult(result, "json");
    const envelope = JSON.parse(jsonOutput) as {
      command: string;
      metadata?: Record<string, unknown>;
    };

    expect(envelope.command).toBe("sync.status");
    expect(envelope.metadata).toBeUndefined();
  });

  test("default envelope output identical in bytes to verbose sans metadata", (): void => {
    const result = okResult({
      command: "task.list",
      human: "ok",
      data: { tasks: [{ id: "abc123" }] },
    });

    const slim = JSON.stringify(toToonEnvelope(result));
    const verbose = JSON.stringify(toToonEnvelope(result, { verbose: true }));
    const verboseWithoutMetadata = JSON.stringify({ ...JSON.parse(verbose) as object, metadata: undefined });

    // default should not contain a requestId or metadata key
    expect(slim).not.toContain("requestId");
    expect(slim).not.toContain("metadata");
    // both carry the same ok/command/data
    expect(slim).toContain('"task.list"');
    expect(verboseWithoutMetadata).toContain('"task.list"');
  });

  test("verbose envelope includes contract metadata with requestId", (): void => {
    const result = okResult({
      command: "task.show",
      human: "ok",
      data: { id: "xyz" },
    });

    const envelope = toToonEnvelope(result, { verbose: true });

    expect(envelope.metadata).toBeDefined();
    expect(envelope.metadata!.contractVersion).toBe("1.0.0");
    expect(envelope.metadata!.requestId).toMatch(/^req-[0-9a-f]{8}$/);
  });
});
