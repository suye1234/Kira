import { PassThrough } from "node:stream";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSnapshot } from "../src/git/workspace-inspector.js";
import type { RuntimeResponse } from "../src/runtime.js";
import {
  KiraRepl,
  type ReplDependencies,
} from "../src/repl.js";
import { SessionStore } from "../src/session-store.js";

const openRepls: KiraRepl[] = [];
const temporaryRoots: string[] = [];

function makeDependencies(overrides: Partial<ReplDependencies> = {}): ReplDependencies & {
  handleUserMessage: ReturnType<typeof vi.fn>;
  loadCurrent: ReturnType<typeof vi.fn>;
  captureBaseline: ReturnType<typeof vi.fn>;
} {
  const handleUserMessage = vi.fn<(message: string) => Promise<RuntimeResponse>>();
  const loadCurrent = vi.fn();
  const captureBaseline = vi.fn<() => Promise<WorkspaceSnapshot>>();
  handleUserMessage.mockResolvedValue({ sessionId: "session-1", response: "I agree." });
  loadCurrent.mockResolvedValue({ id: "session-1", status: "idle" });
  captureBaseline.mockResolvedValue({ clean: true, changedPaths: [], files: [] });
  return {
    projectPath: "/project/kira",
    runtime: { handleUserMessage },
    sessionStore: { loadCurrent },
    workspaceInspector: { captureBaseline },
    reasoner: { name: "Codex", available: true },
    worker: { name: "Codex", available: true },
    handleUserMessage,
    loadCurrent,
    captureBaseline,
    ...overrides,
  } as ReplDependencies & {
    handleUserMessage: ReturnType<typeof vi.fn>;
    loadCurrent: ReturnType<typeof vi.fn>;
    captureBaseline: ReturnType<typeof vi.fn>;
  };
}

function startRepl(dependencies: ReplDependencies) {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  const repl = new KiraRepl({ ...dependencies, input, output });
  openRepls.push(repl);
  const finished = repl.start();
  return { input, output, get text() { return text; }, repl, finished };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function waitForOutput(
  repl: { readonly text: string },
  expected: string,
): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!repl.text.includes(expected)) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for REPL output: ${expected}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(async () => {
  for (const repl of openRepls.splice(0)) repl.close();
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("KiraRepl", () => {
  it("renders a startup banner and establishes the Kira input prompt", async () => {
    const repl = startRepl(makeDependencies());
    await flush();

    expect(repl.text).toContain("Kira");
    expect(repl.text).toContain("/help");
    expect(repl.text).toContain("/status");
    expect(repl.text).toContain("/exit");
    expect(repl.text).toContain("Kira > ");
  });

  it("shows thinking before a normal Runtime response and restores the prompt", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("Help me add status.\n");
    await flush();

    expect(dependencies.handleUserMessage).toHaveBeenCalledWith("Help me add status.");
    expect(repl.text).toContain("Kira · thinking…\nKira: I agree.\nKira > ");
  });

  it.each([
    [
      "needs_input" as const,
      { sessionId: "session-1", response: "Which package manager?", outcome: "needs_input" as const },
      "Kira · input needed: Which package manager?",
    ],
    [
      "failed" as const,
      { sessionId: "session-1", response: "The worker timed out.", outcome: "failed" as const },
      "Kira · unable to continue: The worker timed out. Use /status to inspect local state, then try again.",
    ],
  ])("renders a distinct %s Runtime outcome and restores the prompt", async (_outcome, result, expected) => {
    const dependencies = makeDependencies();
    dependencies.handleUserMessage.mockResolvedValue(result);
    const repl = startRepl(dependencies);

    repl.input.write("Do the task.\n");
    await flush();

    expect(repl.text).toContain(`Kira · thinking…\n${expected}\nKira > `);
  });

  it("preserves normal conversation text when dispatching to Runtime", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("  Keep My Exact CASE.  \n");
    await flush();

    expect(dependencies.handleUserMessage).toHaveBeenCalledWith("  Keep My Exact CASE.  ");
  });

  it("renders deterministic status without calling either role", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("/status\n");
    await flush();

    expect(repl.text).toContain("Project: /project/kira");
    expect(repl.text).toContain("Git: clean");
    expect(repl.text).toContain("Reasoner: Codex (available)");
    expect(repl.text).toContain("Worker: Codex (available)");
    expect(repl.text).toContain("Session: session-1");
    expect(repl.text).toContain("Task: idle");
    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
  });

  it("matches /STATUS case-insensitively and renders status without Runtime", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("/STATUS\n");
    await flush();

    expect(repl.text).toContain("Project: /project/kira");
    expect(repl.text).toContain("Task: idle");
    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
  });

  it("renders local command help without calling Runtime", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("/help\n");
    await flush();

    expect(repl.text).toContain("Commands:");
    expect(repl.text).toContain("/help");
    expect(repl.text).toContain("/status");
    expect(repl.text).toContain("/exit");
    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["/status", "Task: idle"],
    ["/help", "Commands:"],
    ["/unknown", "Unknown command: /unknown"],
  ])("restores the prompt after the local %s command", async (command, expected) => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write(`${command}\n`);
    await flush();

    expect(repl.text).toContain(expected);
    expect(repl.text.endsWith("Kira > ")).toBe(true);
    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
  });

  it("renders local guidance for unknown slash commands without calling Runtime", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("/unknown\n");
    await flush();

    expect(repl.text).toContain("Unknown command: /unknown");
    expect(repl.text).toContain("Type /help for commands.");
    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
  });

  it("closes its streams when given /exit", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("/exit\n");
    await repl.finished;

    expect(repl.text).toContain("Goodbye.");
    expect(repl.output.writableEnded).toBe(false);
  });

  it("ignores blank input without creating a session or calling roles", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("   \n");
    await flush();

    expect(dependencies.handleUserMessage).not.toHaveBeenCalled();
    expect(dependencies.loadCurrent).not.toHaveBeenCalled();
    expect(dependencies.captureBaseline).not.toHaveBeenCalled();
  });

  it("reports an input stream error without an uncaught stream exception", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.destroy(new Error("broken input"));

    await expect(repl.finished).rejects.toThrow("Kira REPL input stream failed");
  });

  it("reports an output stream error without an unhandled EPIPE", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);
    const outputError = once(repl.output, "error");

    repl.output.destroy(Object.assign(new Error("broken pipe"), { code: "EPIPE" }));
    await outputError;

    await expect(repl.finished).rejects.toThrow("Kira REPL output stream failed");
  });

  it("shows no session only when the current-session pointer is absent", async () => {
    const dependencies = makeDependencies();
    const missing = Object.assign(new Error("not found"), { code: "ENOENT" });
    dependencies.loadCurrent.mockRejectedValue(missing);
    const repl = startRepl(dependencies);

    repl.input.write("/status\n");
    await flush();

    expect(repl.text).toContain("Session: none");
    expect(repl.text).toContain("Task: idle");
  });

  it("shows no session for a fresh real SessionStore project", async () => {
    const projectPath = await mkdtemp(join(tmpdir(), "kira-repl-session-"));
    temporaryRoots.push(projectPath);
    const dependencies = makeDependencies({
      projectPath,
      sessionStore: new SessionStore(projectPath),
    });
    const repl = startRepl(dependencies);

    repl.input.write("/status\n");
    await waitForOutput(repl, "Session: none");

    expect(repl.text).toContain("Session: none");
    expect(repl.text).toContain("Task: idle");
  });

  it("shows session unavailable when the current session is corrupt or inaccessible", async () => {
    const dependencies = makeDependencies();
    dependencies.loadCurrent.mockRejectedValue(Object.assign(new Error("permission denied"), { code: "EACCES" }));
    const repl = startRepl(dependencies);

    repl.input.write("/status\n");
    await flush();

    expect(repl.text).toContain("Session: unavailable");
    expect(repl.text).toContain("Task: unavailable");
  });

  it("waits for a queued line to finish before resolving after input EOF", async () => {
    const dependencies = makeDependencies();
    let resolveMessage: ((value: RuntimeResponse) => void) | undefined;
    dependencies.handleUserMessage.mockImplementation(
      () => new Promise<RuntimeResponse>((resolve) => { resolveMessage = resolve; }),
    );
    const repl = startRepl(dependencies);

    repl.input.end("Please wait.\n");
    await flush();
    let settled = false;
    void repl.finished.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);

    resolveMessage?.({ sessionId: "session-1", response: "Finished." });
    await repl.finished;
    expect(repl.text).toContain("Kira: Finished.");
  });

  it("cancels an active task on the first interrupt and exits on the second", async () => {
    const cancelActiveTask = vi.fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    const dependencies = makeDependencies({
      runtime: {
        handleUserMessage: vi.fn().mockResolvedValue({ sessionId: "session-1", response: "unused" }),
        cancelActiveTask,
      },
    });
    const repl = startRepl(dependencies);

    await repl.repl.interrupt();
    expect(cancelActiveTask).toHaveBeenCalledTimes(1);
    expect(repl.text).toContain("Cancelling active task...");

    await repl.repl.interrupt();
    await repl.finished;
    expect(repl.text).toContain("Goodbye.");
  });

  it("exits on a second interrupt even while the first cancellation is pending", async () => {
    let resolveCancellation: ((value: boolean) => void) | undefined;
    const cancelActiveTask = vi.fn(
      () => new Promise<boolean>((resolve) => { resolveCancellation = resolve; }),
    );
    const dependencies = makeDependencies({
      runtime: {
        handleUserMessage: vi.fn().mockResolvedValue({ sessionId: "session-1", response: "unused" }),
        cancelActiveTask,
      },
    });
    const repl = startRepl(dependencies);

    const first = repl.repl.interrupt();
    await flush();
    await repl.repl.interrupt();
    await repl.finished;
    resolveCancellation?.(true);
    await first;

    expect(cancelActiveTask).toHaveBeenCalledTimes(1);
    expect(repl.text).toContain("Goodbye.");
  });
});
