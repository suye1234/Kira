export type CodexRawEvent = Readonly<Record<string, unknown>> & {
  readonly type: string;
};

export interface CodexUsage {
  readonly input_tokens?: number;
  readonly cached_input_tokens?: number;
  readonly output_tokens?: number;
}

export interface CodexTurnStartedEvent {
  readonly type: "turn.started";
}

export interface CodexTurnCompletedEvent {
  readonly type: "turn.completed";
  readonly usage?: CodexUsage;
}

export interface CodexFailureEvent {
  readonly type: "turn.failed" | "error";
  readonly message: string;
  readonly raw: CodexRawEvent;
}

export interface CodexItemEvent {
  readonly type: "item.started" | "item.updated" | "item.completed";
  readonly item: Readonly<Record<string, unknown>>;
  readonly raw: CodexRawEvent;
}

export interface ParsedCodexJsonl {
  readonly rawEvents: CodexRawEvent[];
  readonly threadId?: string;
  readonly turnStarted: CodexTurnStartedEvent[];
  readonly turnCompleted: CodexTurnCompletedEvent[];
  readonly turnFailed: CodexFailureEvent[];
  readonly errors: CodexFailureEvent[];
  readonly items: CodexItemEvent[];
  readonly finalResponse?: string;
}

const MaxExcerptLength = 160;

function safeExcerpt(line: string): string {
  return line
    .replaceAll(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, MaxExcerptLength);
}

export class CodexJsonlParseError extends Error {
  readonly lineNumber: number;
  readonly excerpt: string;

  constructor(
    message: string,
    lineNumber: number,
    line: string,
    cause?: unknown,
  ) {
    const excerpt = safeExcerpt(line);
    super(
      `Invalid Codex JSONL at line ${lineNumber}: ${message}; excerpt: ${excerpt}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "CodexJsonlParseError";
    this.lineNumber = lineNumber;
    this.excerpt = excerpt;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(
  value: unknown,
  field: string,
  lineNumber: number,
  line: string,
): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CodexJsonlParseError(
      `${field} must be a non-empty string`,
      lineNumber,
      line,
    );
  }
  return value;
}

function optionalUsage(
  value: unknown,
  lineNumber: number,
  line: string,
): CodexUsage | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new CodexJsonlParseError(
      "turn.completed usage must be an object",
      lineNumber,
      line,
    );
  }

  const usage: {
    input_tokens?: number;
    cached_input_tokens?: number;
    output_tokens?: number;
  } = {};
  for (const field of [
    "input_tokens",
    "cached_input_tokens",
    "output_tokens",
  ] as const) {
    const tokenCount = value[field];
    if (tokenCount === undefined) continue;
    if (
      typeof tokenCount !== "number" ||
      !Number.isFinite(tokenCount) ||
      tokenCount < 0
    ) {
      throw new CodexJsonlParseError(
        `usage.${field} must be a non-negative number`,
        lineNumber,
        line,
      );
    }
    usage[field] = tokenCount;
  }
  return usage;
}

function failureMessage(
  event: CodexRawEvent,
  lineNumber: number,
  line: string,
): string {
  if (event.type === "error") {
    return requireString(event.message, "error message", lineNumber, line);
  }
  if (!isRecord(event.error)) {
    throw new CodexJsonlParseError(
      "turn.failed error must be an object",
      lineNumber,
      line,
    );
  }
  return requireString(
    event.error.message,
    "turn.failed error.message",
    lineNumber,
    line,
  );
}

/**
 * Parses the line-oriented subset of Codex JSONL that Kira relies on. Unknown
 * event types and fields remain available in rawEvents; this is intentionally
 * not a claim to model Codex's complete event schema.
 *
 * Empty and whitespace-only lines are ignored.
 */
export function parseCodexJsonl(text: string): ParsedCodexJsonl {
  const rawEvents: CodexRawEvent[] = [];
  const turnStarted: CodexTurnStartedEvent[] = [];
  const turnCompleted: CodexTurnCompletedEvent[] = [];
  const turnFailed: CodexFailureEvent[] = [];
  const errors: CodexFailureEvent[] = [];
  const items: CodexItemEvent[] = [];
  let threadId: string | undefined;
  let finalResponse: string | undefined;

  const lines = text.split(/\r?\n/);
  for (const [index, sourceLine] of lines.entries()) {
    const line = sourceLine.trim();
    if (line.length === 0) continue;
    const lineNumber = index + 1;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new CodexJsonlParseError(
        "line is not valid JSON",
        lineNumber,
        sourceLine,
        error,
      );
    }
    if (!isRecord(parsed)) {
      throw new CodexJsonlParseError(
        "event must be a JSON object",
        lineNumber,
        sourceLine,
      );
    }

    const type = requireString(
      parsed.type,
      "event type",
      lineNumber,
      sourceLine,
    );
    const event: CodexRawEvent = { ...parsed, type };
    rawEvents.push(event);

    switch (type) {
      case "thread.started":
        threadId = requireString(
          event.thread_id,
          "thread.started thread_id",
          lineNumber,
          sourceLine,
        );
        break;
      case "turn.started":
        turnStarted.push({ type: "turn.started" });
        break;
      case "turn.completed": {
        const usage = optionalUsage(event.usage, lineNumber, sourceLine);
        turnCompleted.push(
          usage === undefined
            ? { type: "turn.completed" }
            : { type: "turn.completed", usage },
        );
        break;
      }
      case "turn.failed":
        turnFailed.push({
          type: "turn.failed",
          message: failureMessage(event, lineNumber, sourceLine),
          raw: event,
        });
        break;
      case "error":
        errors.push({
          type: "error",
          message: failureMessage(event, lineNumber, sourceLine),
          raw: event,
        });
        break;
      case "item.started":
      case "item.updated":
      case "item.completed": {
        if (!isRecord(event.item)) {
          throw new CodexJsonlParseError(
            `${type} item must be an object`,
            lineNumber,
            sourceLine,
          );
        }
        const item = event.item;
        items.push({ type, item, raw: event });
        if (type === "item.completed" && item.type === "agent_message") {
          finalResponse = requireString(
            item.text,
            "completed agent_message text",
            lineNumber,
            sourceLine,
          );
        }
        break;
      }
    }
  }

  return {
    rawEvents,
    ...(threadId === undefined ? {} : { threadId }),
    turnStarted,
    turnCompleted,
    turnFailed,
    errors,
    items,
    ...(finalResponse === undefined ? {} : { finalResponse }),
  };
}
