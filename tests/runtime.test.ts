import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DiffCheckResult,
  WorkspaceComparison,
  WorkspaceSnapshot,
} from "../src/git/workspace-inspector.js";
import type { Reasoner, Worker } from "../src/roles.js";
import type { CommandResult, CommandRunner } from "../src/process.js";
import { KiraRuntime } from "../src/runtime.js";
import { SessionStore } from "../src/session-store.js";

const temporaryRoots: string[] = [];

const workspace: WorkspaceSnapshot = {
  clean: true,
  changedPaths: [],
  files: [],
};

const changedWorkspace: WorkspaceSnapshot = {
  clean: false,
  changedPaths: ["src/status.ts"],
  files: [],
};

const cleanDiff: DiffCheckResult = {
  passed: true,
  exitCode: 0,
  output: "",
  stdoutTruncated: false,
  stderrTruncated: false,
};

function comparisonWith(
  newlyChangedPaths: string[],
): WorkspaceComparison {
  return {
    baseline: workspace,
    current: {
      ...changedWorkspace,
      changedPaths: [...newlyChangedPaths],
    },
    preExistingPaths: [],
    newlyChangedPaths,
  };
}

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
  worker: Worker & { executeCalls?: number } = createWorker(),
  inspector?: {
    captureBaseline(): Promise<WorkspaceSnapshot>;
    compare(baseline: WorkspaceSnapshot): Promise<WorkspaceComparison>;
    diffCheck(): Promise<DiffCheckResult>;
  },
  verificationRunner?: CommandRunner,
) {
  let captureCalls = 0;
  const sessionStore = new SessionStore(projectRoot);
  const runtime = new KiraRuntime({
    projectPath: projectRoot,
    sessionStore,
    createWorkspaceInspector: () =>
      inspector ?? {
        async captureBaseline() {
          captureCalls += 1;
          return workspace;
        },
        async compare() {
          return comparisonWith([]);
        },
        async diffCheck() {
          return cleanDiff;
        },
      },
    reasoner,
    worker,
    ...(verificationRunner === undefined ? {} : { verificationRunner }),
  });

  return { runtime, worker, sessionStore, captureCalls: () => captureCalls };
}

function commandResult(
  command: string,
  args: string[],
  overrides: Partial<CommandResult> = {},
): CommandResult {
  return {
    command,
    args,
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    durationMs: 1,
    ...overrides,
  };
}

async function recordedTask(projectRoot: string, sessionId: string): Promise<Record<string, unknown>> {
  const tasksRoot = join(projectRoot, ".kira", "sessions", sessionId, "tasks");
  const [name] = await readdir(tasksRoot);
  return JSON.parse(await readFile(join(tasksRoot, name ?? ""), "utf8")) as Record<string, unknown>;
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
      async decide(context) {
        const active = await store.load(context.sessionId);
        expect(active.status).toBe("reasoning");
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

  it("restores the persisted reasoner thread before deciding after a process restart", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const current = await store.create(projectRoot);
    await store.save({ ...current, reasonerThreadId: "reasoner-thread-from-prior-process" });
    const restoredThreadIds: string[] = [];
    const reasoner: Reasoner & { restoreThreadId(threadId: string): void } = {
      restoreThreadId(threadId) {
        restoredThreadIds.push(threadId);
      },
      async decide() {
        return { action: "respond", response: "Continuing the same conversation." };
      },
      async summarize() {
        return "unused";
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner);

    await expect(runtime.handleUserMessage("Continue.")).resolves.toMatchObject({
      sessionId: current.id,
      response: "Continuing the same conversation.",
    });

    expect(restoredThreadIds).toEqual(["reasoner-thread-from-prior-process"]);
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

  it("delegates once with Git evidence and returns actual changed paths", async () => {
    const projectRoot = await makeProjectRoot();
    const events: string[] = [];
    const store = new SessionStore(projectRoot);
    const reasoner: Reasoner = {
      async decide(context) {
        const active = await store.load(context.sessionId);
        expect(active.status).toBe("reasoning");
        return {
          action: "delegate",
          response: "I will add the status command.",
          taskBrief: {
            title: "Add status command",
            goal: "Add /status.",
            context: [],
            constraints: [],
            acceptanceCriteria: ["The command reports status."],
            verificationCommands: ["npm test"],
            riskLevel: "low",
          },
        };
      },
      async summarize() {
        return "The status command is ready.";
      },
    };
    let taskId = "";
    const worker: Worker = {
      async execute(task) {
        events.push("worker");
        taskId = task.context.taskId;
        const active = await store.load(task.context.sessionId);
        expect(active.status).toBe("working");
        expect(active.currentTaskId).toBe(task.context.taskId);
        return {
          status: "completed",
          summary: "implemented",
          changedFiles: ["reported-by-worker.ts"],
          verification: [],
          risks: [],
        };
      },
    };
    const inspector = {
      async captureBaseline() {
        events.push("baseline");
        return workspace;
      },
      async compare(baseline: WorkspaceSnapshot) {
        events.push("compare");
        expect(baseline).toBe(workspace);
        const active = await store.loadCurrent();
        expect(active.status).toBe("verifying");
        expect(active.currentTaskId).toBe(taskId);
        return comparisonWith(["src/status.ts"]);
      },
      async diffCheck() {
        events.push("diff-check");
        return cleanDiff;
      },
    };
    const verificationRunner: CommandRunner = {
      async run(command, args) {
        return commandResult(command, args);
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker, inspector, verificationRunner);

    const result = await runtime.handleUserMessage("Add /status.");
    const saved = await store.load(result.sessionId);

    expect(events).toEqual([
      "baseline",
      "baseline",
      "worker",
      "compare",
      "diff-check",
    ]);
    expect(taskId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(result).toMatchObject({
      response: "The status command is ready.",
      changedPaths: ["src/status.ts"],
    });
    expect(saved.status).toBe("idle");
    expect(saved.currentTaskId).toBeUndefined();
  });

  it("independently runs each safe verification command and records its result", async () => {
    const projectRoot = await makeProjectRoot();
    const calls: Array<{ command: string; args: string[]; cwd: string }> = [];
    const runner: CommandRunner = {
      async run(command, args, options) {
        calls.push({ command, args, cwd: options.cwd });
        return commandResult(command, args, { stdout: "all tests passed" });
      },
    };
    const reasoner: Reasoner = {
      async decide() {
        return {
          ...delegateDecision(),
          taskBrief: { ...delegateDecision().taskBrief, verificationCommands: ["npm test", "git diff --check"] },
        };
      },
      async summarize() { return "Verified."; },
    };
    const inspector = { async captureBaseline() { return workspace; }, async compare() { return comparisonWith(["src/task.ts"]); }, async diffCheck() { return cleanDiff; } };
    const { runtime } = createRuntime(projectRoot, reasoner, createWorker(), inspector, runner);

    const result = await runtime.handleUserMessage("Implement it.");
    const task = await recordedTask(projectRoot, result.sessionId);

    expect(result.outcome).toBe("completed");
    expect(calls).toEqual([
      { command: "npm", args: ["test"], cwd: projectRoot },
      { command: "git", args: ["diff", "--check"], cwd: projectRoot },
    ]);
    expect(task).toMatchObject({ evidence: { verification: [
      { command: "npm test", passed: true, output: "all tests passed" },
      { command: "git diff --check", passed: true, output: "all tests passed" },
    ] } });
  });

  it("fails a delegated task when independently-run verification fails", async () => {
    const projectRoot = await makeProjectRoot();
    const runner: CommandRunner = {
      async run(command, args) {
        return commandResult(command, args, { exitCode: 1, stderr: "one test failed" });
      },
    };
    const reasoner: Reasoner = {
      async decide() { return { ...delegateDecision(), taskBrief: { ...delegateDecision().taskBrief, verificationCommands: ["npm test"] } }; },
      async summarize() { return "must not summarize"; },
    };
    const inspector = { async captureBaseline() { return workspace; }, async compare() { return comparisonWith(["src/task.ts"]); }, async diffCheck() { return cleanDiff; } };
    const { runtime } = createRuntime(projectRoot, reasoner, createWorker(), inspector, runner);

    const result = await runtime.handleUserMessage("Implement it.");
    const task = await recordedTask(projectRoot, result.sessionId);

    expect(result.outcome).toBe("failed");
    expect(task).toMatchObject({ status: "failed", evidence: { verification: [
      { command: "npm test", passed: false, output: "one test failed" },
    ] } });
  });

  it.each([
    ["high risk", { ...delegateDecision().taskBrief, riskLevel: "high" as const }],
    ["commit", { ...delegateDecision().taskBrief, verificationCommands: ["git commit -m nope"] }],
    ["shell syntax", { ...delegateDecision().taskBrief, verificationCommands: ["npm test && git push"] }],
    ["credential", { ...delegateDecision().taskBrief, goal: "Use the API_TOKEN to publish." }],
    ["outside workspace write", { ...delegateDecision().taskBrief, goal: "Write the report to /tmp/kira-report.txt." }],
    ["commit intent", { ...delegateDecision().taskBrief, goal: "Commit all implementation changes to Git." }],
    ["broad deletion intent", { ...delegateDecision().taskBrief, goal: "Delete all project files before rebuilding it." }],
    ["project deletion intent", { ...delegateDecision().taskBrief, goal: "Delete the project directory." }],
  ])("asks the user rather than delegating an unsafe task brief: %s", async (_label, taskBrief) => {
    const projectRoot = await makeProjectRoot();
    const reasoner: Reasoner = {
      async decide() { return { action: "delegate", response: "unsafe", taskBrief }; },
      async summarize() { return "unused"; },
    };
    const { runtime, worker } = createRuntime(projectRoot, reasoner);

    const result = await runtime.handleUserMessage("Do it.");

    expect(result.outcome).toBe("needs_input");
    expect(result.response).toContain("approval");
    expect(worker.executeCalls).toBe(0);
  });

  it("captures a fresh baseline immediately before work so intervening changes are not attributed to the worker", async () => {
    const projectRoot = await makeProjectRoot();
    const events: string[] = [];
    const beforeReasoning: WorkspaceSnapshot = {
      clean: true,
      changedPaths: [],
      files: [],
    };
    const beforeWork: WorkspaceSnapshot = {
      clean: false,
      changedPaths: ["src/intervening.ts"],
      files: [],
    };
    const reasoner: Reasoner = {
      async decide() {
        events.push("reasoner");
        return delegateDecision();
      },
      async summarize() {
        return "The worker change is ready.";
      },
    };
    const worker: Worker = {
      async execute() {
        events.push("worker");
        return completedWorkerResult();
      },
    };
    let captureCount = 0;
    const inspector = {
      async captureBaseline() {
        captureCount += 1;
        events.push(`baseline-${captureCount}`);
        return captureCount === 1 ? beforeReasoning : beforeWork;
      },
      async compare(baseline: WorkspaceSnapshot) {
        events.push("compare");
        expect(baseline).toBe(beforeWork);
        return {
          baseline,
          current: {
            clean: false,
            changedPaths: ["src/intervening.ts", "src/worker.ts"],
            files: [],
          },
          preExistingPaths: ["src/intervening.ts"],
          newlyChangedPaths: ["src/worker.ts"],
        };
      },
      async diffCheck() {
        return cleanDiff;
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker, inspector);

    const result = await runtime.handleUserMessage("Implement it.");

    expect(events).toEqual([
      "baseline-1",
      "reasoner",
      "baseline-2",
      "worker",
      "compare",
    ]);
    expect(result.changedPaths).toEqual(["src/worker.ts"]);
  });

  it("does not allow a reasoner to mutate the workspace snapshot used as evidence", async () => {
    const projectRoot = await makeProjectRoot();
    const sharedSnapshot: WorkspaceSnapshot = {
      clean: false,
      changedPaths: ["src/existing.ts"],
      files: [
        {
          path: "src/existing.ts",
          originalPath: "src/old.ts",
          indexStatus: "M",
          worktreeStatus: " ",
          kind: "modified",
        },
      ],
    };
    const reasoner: Reasoner = {
      async decide(context) {
        context.workspace.changedPaths[0] = "tampered.ts";
        context.workspace.files[0]!.path = "tampered.ts";
        context.workspace.files[0]!.originalPath = "tampered-old.ts";
        return delegateDecision();
      },
      async summarize() {
        return "The worker change is ready.";
      },
    };
    const worker: Worker = {
      async execute() {
        return completedWorkerResult();
      },
    };
    const inspector = {
      async captureBaseline() {
        return sharedSnapshot;
      },
      async compare(baseline: WorkspaceSnapshot) {
        expect(baseline).toEqual({
          clean: false,
          changedPaths: ["src/existing.ts"],
          files: [
            {
              path: "src/existing.ts",
              originalPath: "src/old.ts",
              indexStatus: "M",
              worktreeStatus: " ",
              kind: "modified",
            },
          ],
        });
        return comparisonWith(["src/worker.ts"]);
      },
      async diffCheck() {
        return cleanDiff;
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker, inspector);

    const result = await runtime.handleUserMessage("Implement it.");

    expect(result.outcome).toBe("completed");
  });

  it("marks a completed worker with no new paths as inconsistent without announcing success", async () => {
    const projectRoot = await makeProjectRoot();
    let summarizeCalls = 0;
    const reasoner: Reasoner = {
      async decide() {
        return delegateDecision();
      },
      async summarize() {
        summarizeCalls += 1;
        return "success";
      },
    };
    const worker: Worker = {
      async execute() {
        return completedWorkerResult();
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker);

    const result = await runtime.handleUserMessage("Implement it.");
    const saved = await new SessionStore(projectRoot).load(result.sessionId);

    expect(result.response).not.toBe("success");
    expect(result.outcome).toBe("failed");
    expect(summarizeCalls).toBe(0);
    expect(saved.status).toBe("failed");
    expect(saved.currentTaskId).toBeUndefined();
  });

  it.each([
    [
      "needs input",
      {
        status: "needs_input" as const,
        summary: "Need a command name.",
        changedFiles: ["src/partial.ts"],
        verification: [],
        risks: [],
        question: "Which command name should I use?",
      },
      "needs_input",
    ],
    ["failed", { ...completedWorkerResult(), status: "failed" as const }, "failed"],
  ])("preserves workspace changes and fails when the worker %s", async (_label, workerResult, outcome) => {
    const projectRoot = await makeProjectRoot();
    let resetCalls = 0;
    const reasoner: Reasoner = {
      async decide() {
        return delegateDecision();
      },
      async summarize() {
        return "unexpected success";
      },
    };
    const worker: Worker = {
      async execute() {
        return workerResult;
      },
    };
    const inspector = {
      async captureBaseline() {
        return workspace;
      },
      async compare() {
        return comparisonWith(["src/partial.ts"]);
      },
      async diffCheck() {
        return cleanDiff;
      },
      reset() {
        resetCalls += 1;
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker, inspector);

    const result = await runtime.handleUserMessage("Implement it.");
    const saved = await new SessionStore(projectRoot).load(result.sessionId);
    const task = await recordedTask(projectRoot, result.sessionId);

    expect(result).toMatchObject({ outcome, changedPaths: ["src/partial.ts"] });
    expect(saved.status).toBe("failed");
    expect(saved.currentTaskId).toBeUndefined();
    expect(task).toMatchObject({
      status: outcome,
      evidence: { changedPaths: ["src/partial.ts"], workerStatus: outcome },
    });
    expect(resetCalls).toBe(0);
  });

  it("returns and persists a worker input question for the next user turn", async () => {
    const projectRoot = await makeProjectRoot();
    const question = "Which command name should I use?";
    const reasoner: Reasoner = {
      async decide() {
        return delegateDecision();
      },
      async summarize() {
        return "unexpected success";
      },
    };
    const worker: Worker = {
      async execute() {
        return {
          status: "needs_input",
          summary: "Need a name.",
          changedFiles: [],
          verification: [],
          risks: [],
          question,
        };
      },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker);

    const result = await runtime.handleUserMessage("Implement it.");
    const saved = await new SessionStore(projectRoot).load(result.sessionId);

    expect(result).toMatchObject({
      outcome: "needs_input",
      question,
    });
    expect(result.response).toContain(question);
    expect(saved.turns.at(-1)).toMatchObject({ role: "kira", text: result.response });
  });

  it("keeps a finalizing task and returns safely when the terminal session write fails", async () => {
    const projectRoot = await makeProjectRoot();
    const reasoner: Reasoner = { async decide() { return delegateDecision(); }, async summarize() { return "done"; } };
    const worker: Worker = { async execute() { return completedWorkerResult(); } };
    const inspector = { async captureBaseline() { return workspace; }, async compare() { return comparisonWith(["src/task.ts"]); }, async diffCheck() { return cleanDiff; } };
    const { runtime, sessionStore } = createRuntime(projectRoot, reasoner, worker, inspector);
    const originalSave = sessionStore.save.bind(sessionStore);
    vi.spyOn(sessionStore, "save").mockImplementation(async (session) => {
      if (session.status === "idle" && session.turns.some((turn) => turn.role === "kira")) throw new Error("terminal save failed");
      await originalSave(session);
    });

    const result = await runtime.handleUserMessage("Implement it.");
    const task = await recordedTask(projectRoot, result.sessionId);

    expect(result).toMatchObject({ outcome: "failed", response: expect.stringContaining("couldn't complete") });
    expect(task).toMatchObject({ status: "finalizing", pendingStatus: "completed", evidence: { changedPaths: ["src/task.ts"] } });
    vi.restoreAllMocks();
    const retry = createRuntime(projectRoot, {
      async decide() { return { action: "respond", response: "Recovered and ready." }; },
      async summarize() { return "unused"; },
    }).runtime;
    await expect(retry.handleUserMessage("Continue.")).resolves.toMatchObject({ response: "Recovered and ready." });
    const recoveredSession = await new SessionStore(projectRoot).load(result.sessionId);
    expect(recoveredSession.currentTaskId).toBeUndefined();
    expect((await recordedTask(projectRoot, result.sessionId)).status).toBe("completed");
  });

  it("reconciles a finalizing task after its terminal task write fails", async () => {
    const projectRoot = await makeProjectRoot();
    const reasoner: Reasoner = { async decide() { return { action: "respond", response: "reconciled" }; }, async summarize() { return "done"; } };
    const worker: Worker = { async execute() { return completedWorkerResult(); } };
    const inspector = { async captureBaseline() { return workspace; }, async compare() { return comparisonWith(["src/task.ts"]); }, async diffCheck() { return cleanDiff; } };
    const { runtime, sessionStore } = createRuntime(projectRoot, { ...reasoner, async decide() { return delegateDecision(); } }, worker, inspector);
    const originalSaveTask = sessionStore.saveTask.bind(sessionStore);
    const saveTask = vi.spyOn(sessionStore, "saveTask").mockImplementation(async (sessionId, task) => {
      if (task.status === "completed") throw new Error("terminal task save failed");
      await originalSaveTask(sessionId, task);
    });

    const first = await runtime.handleUserMessage("Implement it.");
    expect(first.outcome).toBe("completed");
    expect(await recordedTask(projectRoot, first.sessionId)).toMatchObject({ status: "finalizing", pendingStatus: "completed" });
    saveTask.mockRestore();
    const secondRuntime = createRuntime(projectRoot, reasoner).runtime;
    await secondRuntime.handleUserMessage("Are we done?");
    const reconciled = await recordedTask(projectRoot, first.sessionId);
    expect(reconciled.status).toBe("completed");
    expect(reconciled.pendingStatus).toBeUndefined();
  });

  it("forwards cancellation only while a worker task is in flight", async () => {
    const projectRoot = await makeProjectRoot();
    let beginWorker: (() => void) | undefined;
    const cancel = vi.fn(() => true);
    const worker: Worker = {
      cancel,
      async execute() {
        await new Promise<void>((resolve) => { beginWorker = resolve; });
        return completedWorkerResult();
      },
    };
    const inspector = {
      async captureBaseline() { return workspace; },
      async compare() { return comparisonWith(["src/task.ts"]); },
      async diffCheck() { return cleanDiff; },
    };
    const reasoner: Reasoner = {
      async decide() { return delegateDecision(); },
      async summarize() { return "done"; },
    };
    const { runtime } = createRuntime(projectRoot, reasoner, worker, inspector);
    const handling = runtime.handleUserMessage("Implement it.");

    const deadline = Date.now() + 1_000;
    while (beginWorker === undefined) {
      if (Date.now() >= deadline) throw new Error("worker did not start");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await expect(runtime.cancelActiveTask()).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    beginWorker();
    await handling;
    await expect(runtime.cancelActiveTask()).resolves.toBe(false);
  });
});

function delegateDecision() {
  return {
    action: "delegate" as const,
    response: "I will implement it.",
    taskBrief: {
      title: "Implement feature",
      goal: "Implement it.",
      context: [],
      constraints: [],
      acceptanceCriteria: ["Works."],
      verificationCommands: [],
      riskLevel: "low" as const,
    },
  };
}

function completedWorkerResult() {
  return {
    status: "completed" as const,
    summary: "done",
    changedFiles: [],
    verification: [],
    risks: [],
  };
}
