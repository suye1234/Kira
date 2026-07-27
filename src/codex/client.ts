import {
  CommandExecutionError,
  NodeCommandRunner,
  type CommandResult,
  type CommandRunner,
} from "../process.js";
import {
  CodexJsonlParseError,
  parseCodexJsonl,
  type ParsedCodexJsonl,
} from "./jsonl.js";

export interface CodexRunRequest {
  cwd: string;
  prompt: string;
  sandbox: "read-only" | "workspace-write";
  outputSchemaPath: string;
  resumeThreadId?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface CodexRunResult {
  readonly events: ParsedCodexJsonl;
  readonly stderr: string;
  readonly exitCode: number;
  readonly timedOut: false;
  readonly threadId: string;
  readonly finalResponse: string;
}

export type CodexClientErrorCode =
  | "process_start_failed"
  | "timeout"
  | "output_truncated"
  | "process_failed"
  | "parse_failed"
  | "codex_failed"
  | "missing_thread"
  | "missing_final_response";

export class CodexClientError extends Error {
  readonly code: CodexClientErrorCode;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;

  constructor(
    code: CodexClientErrorCode,
    message: string,
    context: {
      stderr?: string;
      exitCode?: number | null;
      timedOut?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(
      message,
      context.cause === undefined ? undefined : { cause: context.cause },
    );
    this.name = "CodexClientError";
    this.code = code;
    this.stderr = boundedDiagnostic(context.stderr ?? "");
    this.exitCode = context.exitCode ?? null;
    this.timedOut = context.timedOut ?? false;
  }
}

export interface CodexClientOptions {
  executable?: string;
  runner?: CommandRunner;
  env?: NodeJS.ProcessEnv;
}

const MaxDiagnosticCharacters = 4096;

function boundedDiagnostic(text: string): string {
  return text.length <= MaxDiagnosticCharacters
    ? text
    : `${text.slice(0, MaxDiagnosticCharacters)}…`;
}

function newRunArgs(request: CodexRunRequest): string[] {
  return [
    "exec",
    "--json",
    "--sandbox",
    request.sandbox,
    "-C",
    request.cwd,
    "--output-schema",
    request.outputSchemaPath,
    "-",
  ];
}

function resumeArgs(request: CodexRunRequest, threadId: string): string[] {
  return [
    "exec",
    "resume",
    "--json",
    "--output-schema",
    request.outputSchemaPath,
    threadId,
    "-",
  ];
}

function processContext(result: CommandResult): {
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
} {
  return {
    stderr: result.stderr,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
  };
}

export class CodexClient {
  private readonly executable: string;
  private readonly runner: CommandRunner;
  private readonly env: NodeJS.ProcessEnv | undefined;

  constructor(options: CodexClientOptions = {}) {
    this.executable = options.executable ?? "codex";
    this.runner = options.runner ?? new NodeCommandRunner();
    this.env = options.env;
  }

  async run(request: CodexRunRequest): Promise<CodexRunResult> {
    const args =
      request.resumeThreadId === undefined
        ? newRunArgs(request)
        : resumeArgs(request, request.resumeThreadId);

    let processResult: CommandResult;
    try {
      processResult = await this.runner.run(this.executable, args, {
        cwd: request.cwd,
        timeoutMs: request.timeoutMs,
        stdin: request.prompt,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
        ...(this.env === undefined ? {} : { env: this.env }),
      });
    } catch (error) {
      throw new CodexClientError(
        "process_start_failed",
        `Could not start Codex executable "${this.executable}"`,
        {
          cause:
            error instanceof CommandExecutionError ? error : new Error(String(error)),
        },
      );
    }

    const context = processContext(processResult);
    if (processResult.timedOut) {
      throw new CodexClientError(
        "timeout",
        `Codex timed out after ${request.timeoutMs}ms`,
        context,
      );
    }
    if (
      processResult.stdoutTruncated ||
      processResult.stderrTruncated
    ) {
      throw new CodexClientError(
        "output_truncated",
        "Codex output exceeded the configured capture limit; evidence is incomplete",
        context,
      );
    }
    if (processResult.exitCode !== 0) {
      throw new CodexClientError(
        "process_failed",
        `Codex exited with code ${String(processResult.exitCode)}`,
        context,
      );
    }

    let events: ParsedCodexJsonl;
    try {
      events = parseCodexJsonl(processResult.stdout);
    } catch (error) {
      throw new CodexClientError(
        "parse_failed",
        error instanceof CodexJsonlParseError
          ? error.message
          : "Could not parse Codex JSONL output",
        { ...context, cause: error },
      );
    }

    const failures = [...events.turnFailed, ...events.errors];
    if (failures.length > 0) {
      throw new CodexClientError(
        "codex_failed",
        `Codex reported failure: ${boundedDiagnostic(
          failures.map((failure) => failure.message).join("; "),
        )}`,
        context,
      );
    }

    // `codex exec resume` may omit thread.started. In that case the requested,
    // already-known thread is authoritative. A new run must establish one.
    const threadId = events.threadId ?? request.resumeThreadId;
    if (threadId === undefined) {
      throw new CodexClientError(
        "missing_thread",
        "Codex did not emit thread.started for a new run",
        context,
      );
    }
    if (events.finalResponse === undefined) {
      throw new CodexClientError(
        "missing_final_response",
        "Codex did not emit a completed agent_message",
        context,
      );
    }

    return {
      events,
      stderr: processResult.stderr,
      exitCode: 0,
      timedOut: false,
      threadId,
      finalResponse: events.finalResponse,
    };
  }
}
