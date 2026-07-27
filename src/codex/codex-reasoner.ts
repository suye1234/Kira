import type { CodexClient, CodexRunResult } from "./client.js";
import { z } from "zod";
import { DecisionEnvelopeSchema, type Decision } from "../protocol.js";
import type { CompletionContext, Reasoner, RuntimeContext } from "../roles.js";
import {
  buildDecisionRepairPrompt,
  buildReasonerPrompt,
  buildSummaryPrompt,
} from "../prompts/reasoner.js";
import { ensureCodexSchemas } from "../schemas.js";

export interface CodexReasonerOptions {
  client: Pick<CodexClient, "run">;
  projectRoot: string;
  threadId?: string;
  timeoutMs?: number;
}

export type CodexRoleErrorCode = "invalid_model_output" | "invalid_summary";

export class CodexRoleError extends Error {
  readonly code: CodexRoleErrorCode;

  constructor(code: CodexRoleErrorCode, message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "CodexRoleError";
    this.code = code;
  }
}

const DefaultTimeoutMs = 120_000;

function parseDecision(result: CodexRunResult): Decision {
  try {
    return DecisionEnvelopeSchema.parse(JSON.parse(result.finalResponse)).decision;
  } catch (error) {
    throw new CodexRoleError(
      "invalid_model_output",
      "Codex reasoner returned output that does not match the decision contract",
      { cause: error },
    );
  }
}

const SummaryEnvelopeSchema = z.strictObject({
  decision: z.strictObject({
    action: z.literal("respond"),
    response: z.string().min(1),
  }),
});

function parseSummary(result: CodexRunResult): string {
  try {
    return SummaryEnvelopeSchema.parse(JSON.parse(result.finalResponse)).decision.response;
  } catch (error) {
    throw new CodexRoleError(
      "invalid_summary",
      "Codex reasoner summary must be a direct response matching the summary contract",
      { cause: error },
    );
  }
}

export class CodexReasoner implements Reasoner {
  private readonly client: Pick<CodexClient, "run">;
  private readonly projectRoot: string;
  private readonly timeoutMs: number;
  private currentThreadId: string | undefined;

  constructor(options: CodexReasonerOptions) {
    this.client = options.client;
    this.projectRoot = options.projectRoot;
    this.timeoutMs = options.timeoutMs ?? DefaultTimeoutMs;
    this.currentThreadId = options.threadId;
  }

  get threadId(): string | undefined {
    return this.currentThreadId;
  }

  restoreThreadId(threadId: string): void {
    this.currentThreadId = threadId;
  }

  async decide(context: RuntimeContext): Promise<Decision> {
    const schemas = await ensureCodexSchemas(this.projectRoot);
    const result = await this.runDecision(buildReasonerPrompt(context), schemas.decision);
    try {
      const decision = parseDecision(result);
      this.currentThreadId = result.threadId;
      return decision;
    } catch (error) {
      if (!(error instanceof CodexRoleError) || error.code !== "invalid_model_output") {
        throw error;
      }
      this.currentThreadId = result.threadId;
      const repaired = await this.runDecision(buildDecisionRepairPrompt(), schemas.decision);
      const decision = parseDecision(repaired);
      this.currentThreadId = repaired.threadId;
      return decision;
    }
  }

  private async runDecision(prompt: string, outputSchemaPath: string): Promise<CodexRunResult> {
    return this.client.run({
      cwd: this.projectRoot,
      prompt,
      sandbox: "read-only",
      outputSchemaPath,
      ...(this.currentThreadId === undefined
        ? {}
        : { resumeThreadId: this.currentThreadId }),
      timeoutMs: this.timeoutMs,
    });
  }

  async summarize(context: CompletionContext): Promise<string> {
    const schemas = await ensureCodexSchemas(this.projectRoot);
    const result = await this.client.run({
      cwd: this.projectRoot,
      prompt: buildSummaryPrompt(context),
      sandbox: "read-only",
      outputSchemaPath: schemas.summary,
      ...(this.currentThreadId === undefined
        ? {}
        : { resumeThreadId: this.currentThreadId }),
      timeoutMs: this.timeoutMs,
    });
    const response = parseSummary(result);
    this.currentThreadId = result.threadId;
    return response;
  }
}
