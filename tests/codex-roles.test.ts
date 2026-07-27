import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Ajv } from "ajv";
import type { CodexRunRequest, CodexRunResult } from "../src/codex/client.js";
import { CodexReasoner } from "../src/codex/codex-reasoner.js";
import { CodexWorker } from "../src/codex/codex-worker.js";
import type { TaskBrief } from "../src/protocol.js";
import type { CompletionContext, RuntimeContext, WorkerTask } from "../src/roles.js";
import { ensureCodexSchemas } from "../src/schemas.js";

const roots: string[] = [];

const taskBrief: TaskBrief = {
  title: "Add status command",
  goal: "Display the Kira status.",
  context: ["Kira is a terminal application."],
  constraints: ["Do not commit changes."],
  acceptanceCriteria: ["/status reports the current project."],
  verificationCommands: ["npm test"],
  riskLevel: "low",
};

const runtimeContext: RuntimeContext = {
  sessionId: "7a42ee49-71c2-4890-96a5-92a706e93758",
  projectPath: "/projects/kira",
  userMessage: "Please add /status.",
  recentTurns: [
    {
      role: "user",
      text: "Please add /status.",
      createdAt: "2026-07-27T10:00:00.000Z",
    },
  ],
  workspace: { clean: true, changedPaths: [], files: [] },
  permissions: { workspaceWrite: false },
};

const workerTask: WorkerTask = {
  taskBrief,
  context: {
    taskId: "task-1",
    sessionId: runtimeContext.sessionId,
    projectPath: "/projects/kira",
    workspaceWrite: true,
  },
};

const completionContext: CompletionContext = {
  sessionId: runtimeContext.sessionId,
  projectPath: runtimeContext.projectPath,
  task: workerTask,
  result: {
    status: "completed",
    summary: "Added /status.",
    changedFiles: ["src/status.ts"],
    verification: [],
    risks: [],
  },
  workspace: runtimeContext.workspace,
};

class RecordingCodexClient {
  readonly requests: CodexRunRequest[] = [];

  constructor(
    private readonly finalResponse: string,
    private readonly threadId = "thread-new",
  ) {}

  async run(request: CodexRunRequest): Promise<CodexRunResult> {
    this.requests.push(request);
    return {
      events: {} as CodexRunResult["events"],
      stderr: "",
      exitCode: 0,
      timedOut: false,
      threadId: this.threadId,
      finalResponse: this.finalResponse,
    };
  }
}

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kira-codex-roles-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("CodexReasoner", () => {
  it("runs read-only, resumes a saved thread, validates its response, and writes schemas beneath the project root", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({
        decision: { action: "respond", response: "I will inspect it first." },
      }),
      "thread-resumed",
    );
    const reasoner = new CodexReasoner({
      client,
      projectRoot,
      threadId: "thread-saved",
    });

    await expect(reasoner.decide({ ...runtimeContext, projectPath: projectRoot })).resolves.toEqual({
      action: "respond",
      response: "I will inspect it first.",
    });

    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]).toMatchObject({
      cwd: projectRoot,
      sandbox: "read-only",
      resumeThreadId: "thread-saved",
    });
    expect(reasoner.threadId).toBe("thread-resumed");
    expect(client.requests[0]?.prompt).toContain("Kira");
    expect(client.requests[0]?.prompt).toContain("Please add /status.");
    expect(client.requests[0]?.prompt).toContain(
      "Kira can delegate an allowed coding task to a separate workspace-write Worker",
    );
    expect(client.requests[0]?.prompt).toContain(
      "git diff --check",
    );
    expect(client.requests[0]?.prompt).toContain(
      "Do not use shell operators or auxiliary commands",
    );

    const schemaPath = client.requests[0]!.outputSchemaPath;
    expect(relative(projectRoot, schemaPath)).not.toMatch(/^\.\.(?:\/|$)/);
    await expect(readFile(schemaPath, "utf8")).resolves.toContain('"decision"');
  });

  it("uses its returned thread ID to resume a later decision", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({ decision: { action: "respond", response: "Acknowledged." } }),
      "thread-returned",
    );
    const reasoner = new CodexReasoner({ client, projectRoot });

    await reasoner.decide({ ...runtimeContext, projectPath: projectRoot });
    await reasoner.decide({ ...runtimeContext, projectPath: projectRoot });

    expect(client.requests[0]?.resumeThreadId).toBeUndefined();
    expect(client.requests[1]?.resumeThreadId).toBe("thread-returned");
  });

  it("rejects malformed decision output as a typed role error", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient('{"decision":{"action":"delegate"}}');
    const reasoner = new CodexReasoner({ client, projectRoot });

    await expect(reasoner.decide({ ...runtimeContext, projectPath: projectRoot })).rejects.toMatchObject({
      name: "CodexRoleError",
      code: "invalid_model_output",
    });
  });

  it("repairs one malformed decision in the same reasoner thread", async () => {
    const projectRoot = await makeRoot();
    const requests: CodexRunRequest[] = [];
    const responses = [
      {
        threadId: "thread-first",
        finalResponse: '{"decision":{"action":"delegate"}}',
      },
      {
        threadId: "thread-first",
        finalResponse: JSON.stringify({
          decision: { action: "respond", response: "Repaired response." },
        }),
      },
    ];
    const client = {
      async run(request: CodexRunRequest): Promise<CodexRunResult> {
        requests.push(request);
        const response = responses.shift();
        if (response === undefined) throw new Error("unexpected extra run");
        return {
          events: {} as CodexRunResult["events"],
          stderr: "",
          exitCode: 0,
          timedOut: false,
          ...response,
        };
      },
    };
    const reasoner = new CodexReasoner({ client, projectRoot });

    await expect(reasoner.decide({ ...runtimeContext, projectPath: projectRoot })).resolves.toEqual({
      action: "respond",
      response: "Repaired response.",
    });

    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ resumeThreadId: "thread-first" });
    expect(requests[1]?.prompt).toContain("previous response did not match");
  });

  it("uses a summary-only schema and advances its thread after a valid summary", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({ decision: { action: "respond", response: "The change is verified." } }),
      "summary-thread",
    );
    const reasoner = new CodexReasoner({ client, projectRoot, threadId: "saved-thread" });

    await expect(reasoner.summarize({ ...completionContext, projectPath: projectRoot })).resolves.toBe(
      "The change is verified.",
    );
    expect(reasoner.threadId).toBe("summary-thread");
    expect(client.requests[0]).toMatchObject({ resumeThreadId: "saved-thread" });
    await expect(readFile(client.requests[0]!.outputSchemaPath, "utf8")).resolves.toContain(
      '"const": "respond"',
    );
    await expect(readFile(client.requests[0]!.outputSchemaPath, "utf8")).resolves.not.toContain(
      '"delegate"',
    );
  });

  it("rejects non-response summaries without advancing its saved thread", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({
        decision: {
          action: "delegate",
          response: "I will delegate it.",
          taskBrief,
        },
      }),
      "invalid-summary-thread",
    );
    const reasoner = new CodexReasoner({ client, projectRoot, threadId: "saved-thread" });

    await expect(reasoner.summarize({ ...completionContext, projectPath: projectRoot })).rejects.toMatchObject({
      name: "CodexRoleError",
      code: "invalid_summary",
    });
    expect(reasoner.threadId).toBe("saved-thread");
  });
});

describe("CodexWorker", () => {
  it("always starts an isolated workspace-write thread and validates its result", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({
        result: {
          status: "completed",
          summary: "Added /status.",
          changedFiles: ["src/status.ts"],
          verification: [],
          risks: [],
        },
      }),
    );
    const worker = new CodexWorker({ client, projectRoot });

    await expect(worker.execute({ ...workerTask, context: { ...workerTask.context, projectPath: projectRoot } })).resolves.toMatchObject({
      status: "completed",
      changedFiles: ["src/status.ts"],
    });

    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]).toMatchObject({
      cwd: projectRoot,
      sandbox: "workspace-write",
    });
    expect(client.requests[0]?.resumeThreadId).toBeUndefined();
    expect(client.requests[0]?.prompt).toContain('"title": "Add status command"');
    expect(client.requests[0]?.prompt).not.toContain(runtimeContext.sessionId);
  });

  it("exposes the isolated worker thread through an execution envelope", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient(
      JSON.stringify({
        result: {
          status: "completed",
          summary: "Added /status.",
          changedFiles: ["src/status.ts"],
          verification: [],
          risks: [],
        },
      }),
      "worker-thread-1",
    );
    const worker = new CodexWorker({ client, projectRoot });

    await expect(worker.executeWithMetadata({ ...workerTask, context: { ...workerTask.context, projectPath: projectRoot } })).resolves.toMatchObject({
      threadId: "worker-thread-1",
      result: { status: "completed" },
    });
    expect(worker.threadId).toBe("worker-thread-1");
  });

  it("aborts the in-flight Codex request when cancelled", async () => {
    const projectRoot = await makeRoot();
    let requestSignal: AbortSignal | undefined;
    const client = {
      run: vi.fn(async (request: CodexRunRequest) => {
        requestSignal = request.signal;
        await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve(), { once: true }));
        throw new Error("aborted");
      }),
    };
    const worker = new CodexWorker({ client, projectRoot });
    const execution = worker.execute({ ...workerTask, context: { ...workerTask.context, projectPath: projectRoot } });

    const deadline = Date.now() + 1_000;
    while (requestSignal === undefined) {
      if (Date.now() >= deadline) throw new Error("Codex request did not start");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(worker.cancel()).toBe(true);
    expect(requestSignal.aborted).toBe(true);
    await expect(execution).rejects.toThrow("aborted");
    expect(worker.cancel()).toBe(false);
  });

  it("rejects malformed model output as a typed role error before it can be treated as a worker result", async () => {
    const projectRoot = await makeRoot();
    const client = new RecordingCodexClient('{"result":{"status":"completed"}}');
    const worker = new CodexWorker({ client, projectRoot });

    await expect(worker.execute({ ...workerTask, context: { ...workerTask.context, projectPath: projectRoot } })).rejects.toMatchObject({
      name: "CodexRoleError",
      code: "invalid_model_output",
    });
  });
});

describe("Codex output schemas", () => {
  it("materializes all valid schemas atomically without leftover temporary files", async () => {
    const projectRoot = await makeRoot();
    const paths = await ensureCodexSchemas(projectRoot);

    const decisionSchema = JSON.parse(await readFile(paths.decision, "utf8"));
    const workerSchema = JSON.parse(await readFile(paths.workerResult, "utf8"));
    const summarySchema = JSON.parse(await readFile(paths.summary, "utf8"));
    const ajv = new Ajv({ strict: false });
    expect(ajv.compile(decisionSchema)).toBeTypeOf("function");
    expect(ajv.compile(workerSchema)).toBeTypeOf("function");
    expect(ajv.compile(summarySchema)).toBeTypeOf("function");
    expect(summarySchema.properties.decision.properties.action).toEqual({
      type: "string",
      const: "respond",
    });
    await expect(readdir(join(projectRoot, ".kira", "schemas"))).resolves.not.toContain(
      expect.stringMatching(/\.tmp$/),
    );
  });

  it("rejects a schema directory symlink without writing outside the project root", async () => {
    const projectRoot = await makeRoot();
    const outsideRoot = await makeRoot();
    const kiraRoot = join(projectRoot, ".kira");
    await symlink(outsideRoot, kiraRoot);

    await expect(ensureCodexSchemas(projectRoot)).rejects.toMatchObject({
      name: "CodexSchemaError",
    });
    await expect(readdir(outsideRoot)).resolves.toEqual([]);
  });

  it("rejects a schemas symlink without writing outside the project root", async () => {
    const projectRoot = await makeRoot();
    const outsideRoot = await makeRoot();
    const kiraRoot = join(projectRoot, ".kira");
    await mkdir(kiraRoot);
    await symlink(outsideRoot, join(kiraRoot, "schemas"));

    await expect(ensureCodexSchemas(projectRoot)).rejects.toMatchObject({
      name: "CodexSchemaError",
    });
    await expect(readdir(outsideRoot)).resolves.toEqual([]);
  });

  it("cleans temporary siblings when an atomic schema rename fails", async () => {
    const projectRoot = await makeRoot();
    const temporaryWrites: string[] = [];

    await expect(
      ensureCodexSchemas(projectRoot, {
        mkdir,
        lstat,
        rename: async () => {
          throw new Error("forced rename failure");
        },
        rm,
        async writeFile(path, data, options) {
          temporaryWrites.push(String(path));
          await writeFile(path, data, options);
        },
      }),
    ).rejects.toMatchObject({ name: "CodexSchemaError" });

    expect(temporaryWrites).toHaveLength(3);
    expect(temporaryWrites).toEqual(expect.arrayContaining([
      expect.stringMatching(/decision\.json\.[^.]+\.tmp$/),
      expect.stringMatching(/worker-result\.json\.[^.]+\.tmp$/),
      expect.stringMatching(/summary\.json\.[^.]+\.tmp$/),
    ]));
    await expect(readdir(join(projectRoot, ".kira", "schemas"))).resolves.not.toContain(
      expect.stringMatching(/\.tmp$/),
    );
  });

  it("detects a schemas symlink swap before rename and leaves no schema content outside the root", async () => {
    const projectRoot = await makeRoot();
    const outsideRoot = await makeRoot();
    const schemaDirectory = join(projectRoot, ".kira", "schemas");
    let swapped = false;

    await expect(
      ensureCodexSchemas(projectRoot, {
        mkdir,
        lstat,
        rename,
        rm,
        async writeFile(path, data, options) {
          if (!swapped) {
            swapped = true;
            await rm(schemaDirectory, { recursive: true });
            await symlink(outsideRoot, schemaDirectory);
          }
          await writeFile(path, data, options);
        },
      }),
    ).rejects.toMatchObject({ name: "CodexSchemaError" });

    expect(swapped).toBe(true);
    await expect(readdir(outsideRoot)).resolves.toEqual([]);
  });

  it("does not delete an external final schema after a post-rename symlink swap", async () => {
    const projectRoot = await makeRoot();
    const outsideRoot = await makeRoot();
    const schemaDirectory = join(projectRoot, ".kira", "schemas");
    const sentinelPath = join(outsideRoot, "decision.json");
    await writeFile(sentinelPath, "do not delete", "utf8");
    let swapped = false;

    await expect(
      ensureCodexSchemas(projectRoot, {
        mkdir,
        lstat,
        async rename(from, to) {
          await rename(from, to);
          if (!swapped && String(to).endsWith("decision.json")) {
            swapped = true;
            await rm(schemaDirectory, { recursive: true });
            await symlink(outsideRoot, schemaDirectory);
          }
        },
        rm,
        writeFile,
      }),
    ).rejects.toMatchObject({ name: "CodexSchemaError" });

    expect(swapped).toBe(true);
    await expect(readFile(sentinelPath, "utf8")).resolves.toBe("do not delete");
  });
});
