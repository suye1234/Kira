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

  constructor(options: CodexWorkerOptions) {
    this.client = options.client;
    this.projectRoot = options.projectRoot;
    this.timeoutMs = options.timeoutMs ?? DefaultTimeoutMs;
  }

  async execute(task: WorkerTask): Promise<WorkerResult> {
    const schemas = await ensureCodexSchemas(this.projectRoot);
    const result = await this.client.run({
      cwd: this.projectRoot,
      prompt: buildWorkerPrompt(task.taskBrief),
      sandbox: "workspace-write",
      outputSchemaPath: schemas.workerResult,
      timeoutMs: this.timeoutMs,
    });
    return parseWorkerResult(result);
  }
}
