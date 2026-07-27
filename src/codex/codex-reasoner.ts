import type { CodexClient, CodexRunResult } from "./client.js";
import { z } from "zod";
import { DecisionEnvelopeSchema, type Decision } from "../protocol.js";
import type { CompletionContext, Reasoner, RuntimeContext } from "../roles.js";
import { buildReasonerPrompt, buildSummaryPrompt } from "../prompts/reasoner.js";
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

  async decide(context: RuntimeContext): Promise<Decision> {
    const schemas = await ensureCodexSchemas(this.projectRoot);
    const result = await this.client.run({
      cwd: this.projectRoot,
      prompt: buildReasonerPrompt(context),
      sandbox: "read-only",
      outputSchemaPath: schemas.decision,
      ...(this.currentThreadId === undefined
        ? {}
        : { resumeThreadId: this.currentThreadId }),
      timeoutMs: this.timeoutMs,
    });
    const decision = parseDecision(result);
    this.currentThreadId = result.threadId;
    return decision;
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
