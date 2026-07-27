import type { CodexClient, CodexRunResult } from "./client.js";
import { WorkerResultEnvelopeSchema, type WorkerResult } from "../protocol.js";
import type { Worker, WorkerTask } from "../roles.js";
import { buildWorkerPrompt } from "../prompts/worker.js";
import { ensureCodexSchemas } from "../schemas.js";
import { CodexRoleError } from "./codex-reasoner.js";

export interface CodexWorkerOptions {
  client: Pick<CodexClient, "run">;
  projectRoot: string;
  timeoutMs?: number;
}

export interface CodexWorkerExecution {
  result: WorkerResult;
  threadId: string;
}

const DefaultTimeoutMs = 300_000;

function parseWorkerResult(result: CodexRunResult): WorkerResult {
  try {
    return WorkerResultEnvelopeSchema.parse(JSON.parse(result.finalResponse)).result;
  } catch (error) {
    throw new CodexRoleError(
      "invalid_model_output",
      "Codex worker returned output that does not match the worker result contract",
      { cause: error },
    );
  }
}

export class CodexWorker implements Worker {
  private readonly client: Pick<CodexClient, "run">;
  private readonly projectRoot: string;
  private readonly timeoutMs: number;
  private lastThreadId: string | undefined;
  private activeController: AbortController | undefined;

  constructor(options: CodexWorkerOptions) {
    this.client = options.client;
    this.projectRoot = options.projectRoot;
    this.timeoutMs = options.timeoutMs ?? DefaultTimeoutMs;
  }

  get threadId(): string | undefined {
    return this.lastThreadId;
  }

  async execute(task: WorkerTask): Promise<WorkerResult> {
    return (await this.executeWithMetadata(task)).result;
  }

  async executeWithMetadata(task: WorkerTask): Promise<CodexWorkerExecution> {
    if (this.activeController !== undefined) {
      throw new Error("Codex worker is already executing a task");
    }
    const controller = new AbortController();
    this.activeController = controller;
    try {
      const schemas = await ensureCodexSchemas(this.projectRoot);
      const result = await this.client.run({
        cwd: this.projectRoot,
        prompt: buildWorkerPrompt(task.taskBrief),
        sandbox: "workspace-write",
        outputSchemaPath: schemas.workerResult,
        timeoutMs: this.timeoutMs,
        signal: controller.signal,
      });
      const workerResult = parseWorkerResult(result);
      this.lastThreadId = result.threadId;
      return { result: workerResult, threadId: result.threadId };
    } finally {
      if (this.activeController === controller) {
        this.activeController = undefined;
      }
    }
  }

  cancel(): boolean {
    if (this.activeController === undefined) return false;
    this.activeController.abort();
    return true;
  }
}
