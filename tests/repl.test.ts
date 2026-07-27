import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceSnapshot } from "../src/git/workspace-inspector.js";
import type { RuntimeResponse } from "../src/runtime.js";
import {
  KiraRepl,
  type ReplDependencies,
} from "../src/repl.js";

const openRepls: KiraRepl[] = [];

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

afterEach(async () => {
  for (const repl of openRepls.splice(0)) repl.close();
});

describe("KiraRepl", () => {
  it("sends a normal line to the runtime and renders Kira's response", async () => {
    const dependencies = makeDependencies();
    const repl = startRepl(dependencies);

    repl.input.write("Help me add status.\n");
    await flush();

    expect(dependencies.handleUserMessage).toHaveBeenCalledWith("Help me add status.");
    expect(repl.text).toContain("Kira: I agree.");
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
});
