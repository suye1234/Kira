import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceSnapshot } from "../src/git/workspace-inspector.js";
import type { Reasoner, Worker } from "../src/roles.js";
import { KiraRuntime } from "../src/runtime.js";
import { SessionStore } from "../src/session-store.js";

const temporaryRoots: string[] = [];

const workspace: WorkspaceSnapshot = {
  clean: true,
  changedPaths: [],
  files: [],
};

async function makeProjectRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kira-runtime-"));
  temporaryRoots.push(root);
  return root;
}

function createWorker(): Worker & { executeCalls: number } {
  let executeCalls = 0;
  return {
    get executeCalls() {
      return executeCalls;
    },
    async execute() {
      executeCalls += 1;
      return {
        status: "completed",
        summary: "unused",
        changedFiles: [],
        verification: [],
        risks: [],
      };
    },
  };
}

function createRuntime(
  projectRoot: string,
  reasoner: Reasoner,
  worker = createWorker(),
) {
  let captureCalls = 0;
  const runtime = new KiraRuntime({
    projectPath: projectRoot,
    sessionStore: new SessionStore(projectRoot),
    createWorkspaceInspector: () => ({
      async captureBaseline() {
        captureCalls += 1;
        return workspace;
      },
    }),
    reasoner,
    worker,
  });

  return { runtime, worker, captureCalls: () => captureCalls };
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

describe("KiraRuntime", () => {
  it("persists a user turn and Kira response before returning to idle", async () => {
    const projectRoot = await makeProjectRoot();
    let receivedSessionId = "";
    const reasoner: Reasoner = {
      async decide(context) {
        receivedSessionId = context.sessionId;
        expect(context.userMessage).toBe("What can you do?");
        expect(context.recentTurns).toHaveLength(1);
        expect(context.permissions).toEqual({ workspaceWrite: false });
        return { action: "respond", response: "I can help plan and delegate." };
      },
      async summarize() {
        return "unused";
      },
    };
    const { runtime, worker, captureCalls } = createRuntime(projectRoot, reasoner);

    const result = await runtime.handleUserMessage("What can you do?");
    const saved = await new SessionStore(projectRoot).load(result.sessionId);

    expect(result).toEqual({
      sessionId: receivedSessionId,
      response: "I can help plan and delegate.",
    });
    expect(saved.status).toBe("idle");
    expect(saved.turns.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "user", text: "What can you do?" },
      { role: "kira", text: "I can help plan and delegate." },
    ]);
    expect(captureCalls()).toBe(1);
    expect(worker.executeCalls).toBe(0);
  });

  it("loads the current session and persists an ask_user question without calling the worker", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const current = await store.create(projectRoot);
    await store.save({
      ...current,
      turns: [
        {
          role: "user",
          text: "Add a command.",
          createdAt: "2026-07-27T10:00:00.000Z",
        },
      ],
    });
    const reasoner: Reasoner = {
      async decide() {
        return {
          action: "ask_user",
          question: "Which command name should I use?",
          reason: "The command name is not specified.",
        };
      },
      async summarize() {
        return "unused";
      },
    };
    const { runtime, worker } = createRuntime(projectRoot, reasoner);

    const result = await runtime.handleUserMessage("Please implement it.");
    const saved = await store.load(current.id);

    expect(result).toEqual({
      sessionId: current.id,
      response: "Which command name should I use?",
    });
    expect(saved.status).toBe("idle");
    expect(saved.turns.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "user", text: "Add a command." },
      { role: "user", text: "Please implement it." },
      { role: "kira", text: "Which command name should I use?" },
    ]);
    expect(worker.executeCalls).toBe(0);
  });

  it("does not let a reasoner mutate persisted conversation history", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const current = await store.create(projectRoot);
    await store.save({
      ...current,
      turns: [
        {
          role: "kira",
          text: "What would you like to build?",
          createdAt: "2026-07-27T10:00:00.000Z",
        },
      ],
    });
    const reasoner: Reasoner = {
      async decide(context) {
        context.recentTurns[0]!.text = "tampered prior turn";
        context.recentTurns[1]!.text = "tampered user turn";
        return { action: "respond", response: "I will help." };
      },
      async summarize() {
        return "unused";
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner);

    await runtime.handleUserMessage("Build /status.");
    const saved = await store.load(current.id);

    expect(saved.turns.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "kira", text: "What would you like to build?" },
      { role: "user", text: "Build /status." },
      { role: "kira", text: "I will help." },
    ]);
  });

  it("persists a failed state and returns a safe response when the reasoner throws", async () => {
    const projectRoot = await makeProjectRoot();
    const reasoner: Reasoner = {
      async decide() {
        throw new Error("provider token: secret-value");
      },
      async summarize() {
        return "unused";
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner);

    const result = await runtime.handleUserMessage("Help me.");
    const saved = await new SessionStore(projectRoot).load(result.sessionId);

    expect(result.response).toBe("I couldn't complete that step. Please try again.");
    expect(result.response).not.toContain("secret-value");
    expect(saved.status).toBe("failed");
    expect(saved.turns.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "user", text: "Help me." },
      { role: "kira", text: "I couldn't complete that step. Please try again." },
    ]);
  });
});
