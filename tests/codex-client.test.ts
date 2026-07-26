import { chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import {
  CodexClient,
  CodexClientError,
  type CodexRunRequest,
} from "../src/codex/client.js";
import {
  CodexJsonlParseError,
  parseCodexJsonl,
} from "../src/codex/jsonl.js";
import {
  NodeCommandRunner,
  type CommandOptions,
  type CommandResult,
  type CommandRunner,
} from "../src/process.js";

const fixturePath = fileURLToPath(
  new URL("./fixtures/fake-codex.mjs", import.meta.url),
);

beforeAll(() => {
  chmodSync(fixturePath, 0o755);
});

describe("parseCodexJsonl", () => {
  it("extracts the thread ID and turn lifecycle data", () => {
    const parsed = parseCodexJsonl(
      [
        '{"type":"thread.started","thread_id":"thread-123"}',
        '{"type":"turn.started"}',
        '{"type":"turn.completed","usage":{"input_tokens":12,"cached_input_tokens":3,"output_tokens":5}}',
      ].join("\n"),
    );

    expect(parsed.threadId).toBe("thread-123");
    expect(parsed.turnStarted).toHaveLength(1);
    expect(parsed.turnCompleted).toEqual([
      {
        type: "turn.completed",
        usage: {
          input_tokens: 12,
          cached_input_tokens: 3,
          output_tokens: 5,
        },
      },
    ]);
  });

  it("records failed turns and top-level errors", () => {
    const parsed = parseCodexJsonl(
      [
        '{"type":"turn.failed","error":{"message":"turn failed"}}',
        '{"type":"error","message":"transport failed"}',
      ].join("\n"),
    );

    expect(parsed.turnFailed[0]?.message).toBe("turn failed");
    expect(parsed.errors[0]?.message).toBe("transport failed");
  });

  it("captures item events, uses the last completed agent message, and preserves unknown events", () => {
    const parsed = parseCodexJsonl(
      [
        '{"type":"item.started","item":{"id":"one","type":"agent_message"}}',
        '{"type":"item.completed","item":{"id":"one","type":"agent_message","text":"first"}}',
        '{"type":"future.event","new_field":{"nested":true}}',
        '{"type":"item.completed","item":{"id":"two","type":"agent_message","text":"last"}}',
      ].join("\n"),
    );

    expect(parsed.items).toHaveLength(3);
    expect(parsed.finalResponse).toBe("last");
    expect(parsed.rawEvents[2]).toEqual({
      type: "future.event",
      new_field: { nested: true },
    });
  });

  it("reports malformed JSON with a one-based line number and bounded safe excerpt", () => {
    const secret = "s".repeat(400);

    expect(() =>
      parseCodexJsonl(
        `{"type":"turn.started"}\n{"type":"bad","value":"${secret}"`,
      ),
    ).toThrowError(
      expect.objectContaining({
        name: "CodexJsonlParseError",
        lineNumber: 2,
      }),
    );

    try {
      parseCodexJsonl(`{"type":"turn.started"}\n${secret}`);
    } catch (error) {
      expect(error).toBeInstanceOf(CodexJsonlParseError);
      expect((error as CodexJsonlParseError).excerpt.length).toBeLessThanOrEqual(
        160,
      );
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it("ignores empty and whitespace-only lines", () => {
    const parsed = parseCodexJsonl(
      '\n {"type":"thread.started","thread_id":"thread-empty"} \n \t\n',
    );

    expect(parsed.threadId).toBe("thread-empty");
    expect(parsed.rawEvents).toHaveLength(1);
  });

  it("rejects relied-on events with invalid fields", () => {
    expect(() =>
      parseCodexJsonl('{"type":"thread.started","thread_id":42}'),
    ).toThrowError(CodexJsonlParseError);
    expect(() =>
      parseCodexJsonl(
        '{"type":"item.completed","item":{"type":"agent_message","text":3}}',
      ),
    ).toThrowError(CodexJsonlParseError);
  });
});

class RecordingRunner implements CommandRunner {
  readonly calls: Array<{
    command: string;
    args: string[];
    options: CommandOptions;
  }> = [];

  constructor(private readonly result: CommandResult) {}

  run(
    command: string,
    args: string[],
    options: CommandOptions,
  ): Promise<CommandResult> {
    this.calls.push({ command, args: [...args], options });
    return Promise.resolve(this.result);
  }
}

const successfulResult = (
  overrides: Partial<CommandResult> = {},
): CommandResult => ({
  command: "codex",
  args: [],
  exitCode: 0,
  signal: null,
  stdout: [
    '{"type":"thread.started","thread_id":"thread-recorded"}',
    '{"type":"item.completed","item":{"id":"response","type":"agent_message","text":"done"}}',
    '{"type":"turn.completed"}',
  ].join("\n"),
  stderr: "",
  stdoutTruncated: false,
  stderrTruncated: false,
  timedOut: false,
  durationMs: 5,
  ...overrides,
});

const request = (
  overrides: Partial<CodexRunRequest> = {},
): CodexRunRequest => ({
  cwd: "/workspace/project",
  prompt: "Implement the bounded task",
  sandbox: "workspace-write",
  outputSchemaPath: "/runtime/worker-schema.json",
  timeoutMs: 30_000,
  ...overrides,
});

describe("CodexClient arguments and process boundary", () => {
  it("starts a new run with exact safe argv and sends the prompt through stdin", async () => {
    const runner = new RecordingRunner(successfulResult());
    const client = new CodexClient({ executable: "codex", runner });

    const result = await client.run(request());

    expect(runner.calls).toEqual([
      {
        command: "codex",
        args: [
          "exec",
          "--json",
          "--sandbox",
          "workspace-write",
          "-C",
          "/workspace/project",
          "--output-schema",
          "/runtime/worker-schema.json",
          "-",
        ],
        options: {
          cwd: "/workspace/project",
          timeoutMs: 30_000,
          stdin: "Implement the bounded task",
        },
      },
    ]);
    expect(runner.calls[0]?.args.join(" ")).not.toMatch(
      /danger|bypass|approval/i,
    );
    expect(result).toMatchObject({
      threadId: "thread-recorded",
      finalResponse: "done",
      stderr: "",
      exitCode: 0,
      timedOut: false,
    });
    expect(result.events.rawEvents).toHaveLength(3);
  });

  it("resumes with exact argv and retains the requested thread when no thread.started is emitted", async () => {
    const runner = new RecordingRunner(
      successfulResult({
        stdout: [
          '{"type":"item.completed","item":{"id":"response","type":"agent_message","text":"continued"}}',
          '{"type":"turn.completed"}',
        ].join("\n"),
      }),
    );
    const client = new CodexClient({ executable: "codex", runner });

    const result = await client.run(
      request({
        sandbox: "read-only",
        resumeThreadId: "thread-existing",
      }),
    );

    expect(runner.calls[0]?.args).toEqual([
      "exec",
      "resume",
      "--json",
      "--output-schema",
      "/runtime/worker-schema.json",
      "thread-existing",
      "-",
    ]);
    expect(runner.calls[0]?.args).not.toContain("-C");
    expect(runner.calls[0]?.args).not.toContain("--sandbox");
    expect(result.threadId).toBe("thread-existing");
  });

  it.each(["read-only", "workspace-write"] as const)(
    "passes the %s sandbox value without adding bypass flags",
    async (sandbox) => {
      const runner = new RecordingRunner(successfulResult());
      const client = new CodexClient({ runner });

      await client.run(request({ sandbox }));

      expect(runner.calls[0]?.args).toContain(sandbox);
      expect(runner.calls[0]?.args.join(" ")).not.toMatch(
        /danger|bypass|approval/i,
      );
    },
  );
});

describe("CodexClient real process integration", () => {
  const runFake = (
    scenario: string,
    overrides: Partial<CodexRunRequest> = {},
    maxOutputBytes = 64 * 1024,
  ) =>
    new CodexClient({
      executable: fixturePath,
      runner: new NodeCommandRunner({ maxOutputBytes, killGraceMs: 10 }),
      env: { FAKE_CODEX_SCENARIO: scenario },
    }).run(request({ cwd: process.cwd(), ...overrides }));

  it("returns events and the fake process final response", async () => {
    const result = await runFake("success");
    const response = JSON.parse(result.finalResponse) as {
      argv: string[];
      stdin: string;
    };

    expect(response.stdin).toBe("Implement the bounded task");
    expect(response.argv).toEqual([
      "exec",
      "--json",
      "--sandbox",
      "workspace-write",
      "-C",
      process.cwd(),
      "--output-schema",
      "/runtime/worker-schema.json",
      "-",
    ]);
    expect(result.threadId).toBe("thread-new");
  });

  it("supports a resume stream without thread.started", async () => {
    const result = await runFake("resume", {
      resumeThreadId: "thread-to-resume",
    });

    expect(result.threadId).toBe("thread-to-resume");
    expect(
      (JSON.parse(result.finalResponse) as { argv: string[] }).argv,
    ).toEqual([
      "exec",
      "resume",
      "--json",
      "--output-schema",
      "/runtime/worker-schema.json",
      "thread-to-resume",
      "-",
    ]);
  });

  it.each([
    ["process-failure", "process_failed"],
    ["timeout", "timeout"],
    ["malformed", "parse_failed"],
    ["failed-turn", "codex_failed"],
    ["error", "codex_failed"],
    ["missing-thread", "missing_thread"],
    ["missing-final", "missing_final_response"],
  ] as const)("turns %s into typed error %s", async (scenario, code) => {
    await expect(
      runFake(
        scenario,
        scenario === "timeout" ? { timeoutMs: 30 } : undefined,
      ),
    ).rejects.toMatchObject({
      name: "CodexClientError",
      code,
    });
  });

  it("preserves bounded stderr for process failures", async () => {
    try {
      await runFake("process-failure");
      throw new Error("expected failure");
    } catch (error) {
      expect(error).toBeInstanceOf(CodexClientError);
      expect((error as CodexClientError).stderr).toContain(
        "bounded process failure",
      );
    }
  });

  it("rejects truncated stdout rather than parsing incomplete evidence", async () => {
    await expect(runFake("large-output", {}, 256)).rejects.toMatchObject({
      code: "output_truncated",
    });
  });
});
