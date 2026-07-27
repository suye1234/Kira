import { describe, expect, it } from "vitest";
import "../src/roles.js";
import type { TaskBrief, WorkerResult } from "../src/protocol.js";
import type { KiraSessionTurn } from "../src/session-store.js";
import type { WorkspaceSnapshot } from "../src/git/workspace-inspector.js";
import type {
  Reasoner,
  RuntimeContext,
  Worker,
  WorkerTask,
} from "../src/roles.js";

const sessionId = "7a42ee49-71c2-4890-96a5-92a706e93758";
const projectPath = "/projects/kira";

const recentTurns: KiraSessionTurn[] = [
  {
    role: "user",
    text: "Add a status command.",
    createdAt: "2026-07-27T10:00:00.000Z",
  },
];

const workspace: WorkspaceSnapshot = {
  clean: false,
  changedPaths: ["src/runtime.ts"],
  files: [
    {
      path: "src/runtime.ts",
      indexStatus: " ",
      worktreeStatus: "M",
      kind: "modified",
    },
  ],
};

const taskBrief: TaskBrief = {
  title: "Add status command",
  goal: "Show Kira runtime status.",
  context: ["Kira is a terminal agent."],
  constraints: ["Do not modify the REPL."],
  acceptanceCriteria: ["A status command is available."],
  verificationCommands: ["npm test"],
  riskLevel: "low",
};

const workerResult: WorkerResult = {
  status: "completed",
  summary: "Implemented the status command.",
  changedFiles: ["src/status.ts"],
  verification: [],
  risks: [],
};

describe("Kira runtime roles", () => {
  it("passes the reasoner a read-only runtime context", async () => {
    let received: RuntimeContext | undefined;
    const reasoner: Reasoner = {
      async decide(context) {
        received = context;
        return { action: "respond", response: "I will inspect the task." };
      },
      async summarize() {
        return "Summary";
      },
    };

    await reasoner.decide({
      sessionId,
      projectPath,
      userMessage: "Please add /status.",
      recentTurns,
      workspace,
      permissions: { workspaceWrite: false },
    });

    expect(received).toMatchObject({
      sessionId,
      projectPath,
      userMessage: "Please add /status.",
      recentTurns,
      workspace,
      permissions: { workspaceWrite: false },
    });
  });

  it("passes the worker an approved brief and workspace-write task context", async () => {
    let received: WorkerTask | undefined;
    const worker: Worker = {
      async execute(task) {
        received = task;
        return workerResult;
      },
    };

    await worker.execute({
      taskBrief,
      context: {
        taskId: "task-42",
        sessionId,
        projectPath,
        workspaceWrite: true,
      },
    });

    expect(received).toMatchObject({
      taskBrief,
      context: {
        taskId: "task-42",
        sessionId,
        projectPath,
        workspaceWrite: true,
      },
    });
  });
});
