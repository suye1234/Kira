/// <reference types="node" />

import { spawn } from "node:child_process";

export interface CommandOptions {
  cwd: string;
  timeoutMs?: number;
  stdin?: string;
  env?: NodeJS.ProcessEnv;
  /** Cancels the command and all of its descendants when aborted. */
  signal?: AbortSignal;
}

export interface CommandResult {
  command: string;
  args: string[];
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  aborted?: boolean;
  durationMs: number;
}

export interface CommandRunner {
  run(
    command: string,
    args: string[],
    options: CommandOptions,
  ): Promise<CommandResult>;
}

export class CommandExecutionError extends Error {
  readonly command: string;
  readonly args: string[];
  readonly cwd: string;

  constructor(
    message: string,
    command: string,
    args: string[],
    cwd: string,
    cause: unknown,
  ) {
    super(message, { cause });
    this.name = "CommandExecutionError";
    this.command = command;
    this.args = [...args];
    this.cwd = cwd;
  }
}

export interface NodeCommandRunnerOptions {
  /**
   * Maximum bytes retained independently from stdout and stderr. If the cap
   * cuts a UTF-8 sequence, the incomplete suffix is omitted, so returned text
   * remains valid UTF-8 and its encoded size never exceeds this value.
   */
  maxOutputBytes?: number;
  killGraceMs?: number;
}

interface BoundedCapture {
  append(chunk: Buffer): void;
  text(): string;
  readonly truncated: boolean;
}

function trimIncompleteUtf8Suffix(buffer: Buffer): Buffer {
  if (buffer.length === 0) return buffer;

  let sequenceStart = buffer.length - 1;
  while (
    sequenceStart >= 0 &&
    ((buffer[sequenceStart] ?? 0) & 0xc0) === 0x80
  ) {
    sequenceStart -= 1;
  }
  if (sequenceStart < 0) return buffer.subarray(0, 0);

  const leadingByte = buffer[sequenceStart] ?? 0;
  const expectedBytes =
    (leadingByte & 0x80) === 0
      ? 1
      : (leadingByte & 0xe0) === 0xc0
        ? 2
        : (leadingByte & 0xf0) === 0xe0
          ? 3
          : (leadingByte & 0xf8) === 0xf0
            ? 4
            : 1;

  return buffer.length - sequenceStart < expectedBytes
    ? buffer.subarray(0, sequenceStart)
    : buffer;
}

function boundedCapture(maxBytes: number): BoundedCapture {
  const chunks: Buffer[] = [];
  let capturedBytes = 0;
  let truncated = false;

  return {
    append(chunk: Buffer): void {
      const remaining = maxBytes - capturedBytes;
      if (remaining <= 0) {
        truncated ||= chunk.length > 0;
        return;
      }

      if (chunk.length <= remaining) {
        chunks.push(chunk);
        capturedBytes += chunk.length;
        return;
      }

      chunks.push(chunk.subarray(0, remaining));
      capturedBytes += remaining;
      truncated = true;
    },
    text(): string {
      const buffer = Buffer.concat(chunks, capturedBytes);
      return (truncated ? trimIncompleteUtf8Suffix(buffer) : buffer).toString(
        "utf8",
      );
    },
    get truncated(): boolean {
      return truncated;
    },
  };
}

const DefaultMaxOutputBytes = 1024 * 1024;
const DefaultKillGraceMs = 250;

export class NodeCommandRunner implements CommandRunner {
  readonly maxOutputBytes: number;
  readonly killGraceMs: number;

  constructor(options: NodeCommandRunnerOptions = {}) {
    this.maxOutputBytes = options.maxOutputBytes ?? DefaultMaxOutputBytes;
    this.killGraceMs = options.killGraceMs ?? DefaultKillGraceMs;

    if (!Number.isSafeInteger(this.maxOutputBytes) || this.maxOutputBytes <= 0) {
      throw new RangeError("maxOutputBytes must be a positive integer");
    }
    if (!Number.isSafeInteger(this.killGraceMs) || this.killGraceMs < 0) {
      throw new RangeError("killGraceMs must be a non-negative integer");
    }
  }

  async run(
    command: string,
    args: string[],
    options: CommandOptions,
  ): Promise<CommandResult> {
    this.validateRunInputs(command, args, options);

    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const stdout = boundedCapture(this.maxOutputBytes);
      const stderr = boundedCapture(this.maxOutputBytes);
      let timedOut = false;
      let aborted = false;
      let timeout: NodeJS.Timeout | undefined;
      let forceKillTimeout: NodeJS.Timeout | undefined;
      let forcedSettleTimeout: NodeJS.Timeout | undefined;
      let settled = false;
      let forceKillSent = false;
      let terminationRequested = false;
      let pendingClose:
        | { exitCode: number | null; signal: NodeJS.Signals | null }
        | undefined;

      const child = spawn(command, args, {
        cwd: options.cwd,
        env:
          options.env === undefined
            ? process.env
            : { ...process.env, ...options.env },
        detached: process.platform !== "win32",
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });

      const clearTimers = (): void => {
        if (timeout !== undefined) {
          clearTimeout(timeout);
          timeout = undefined;
        }
        if (forceKillTimeout !== undefined) {
          clearTimeout(forceKillTimeout);
          forceKillTimeout = undefined;
        }
        if (forcedSettleTimeout !== undefined) {
          clearTimeout(forcedSettleTimeout);
          forcedSettleTimeout = undefined;
        }
      };

      const terminate = (reason: "timeout" | "abort"): void => {
        if (settled || terminationRequested) return;
        terminationRequested = true;
        timedOut = reason === "timeout";
        aborted = reason === "abort";
        this.terminateProcessTree(child.pid, false);
        forceKillTimeout = setTimeout(() => {
          forceKillSent = true;
          this.terminateProcessTree(child.pid, true);

          if (pendingClose !== undefined) {
            finish(pendingClose.exitCode, pendingClose.signal);
            return;
          }

          forcedSettleTimeout = setTimeout(() => {
            finish(child.exitCode, child.signalCode);
          }, Math.max(this.killGraceMs, 250));
        }, this.killGraceMs);
      };

      const onAbort = (): void => terminate("abort");

      const onStdout = (chunk: Buffer): void => {
        stdout.append(chunk);
      };
      const onStderr = (chunk: Buffer): void => {
        stderr.append(chunk);
      };
      const onStdinError = (error: Error & { code?: string }): void => {
        if (
          error.code === "EPIPE" ||
          error.code === "ERR_STREAM_DESTROYED"
        ) {
          // The child exited before consuming all input. Its process result is
          // authoritative for these expected early-close conditions.
          return;
        }
        onError(error);
      };

      const cleanup = (): void => {
        clearTimers();
        child.stdout.removeListener("data", onStdout);
        child.stderr.removeListener("data", onStderr);
        child.stdin.removeListener("error", onStdinError);
        child.removeListener("error", onError);
        child.removeListener("close", onClose);
        options.signal?.removeEventListener("abort", onAbort);
      };

      const finish = (
        exitCode: number | null,
        signal: NodeJS.Signals | null,
      ): void => {
        if (settled) return;
        settled = true;
        cleanup();
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({
          command,
          args: [...args],
          exitCode,
          signal,
          stdout: stdout.text(),
          stderr: stderr.text(),
          stdoutTruncated: stdout.truncated,
          stderrTruncated: stderr.truncated,
          timedOut,
          aborted,
          durationMs: Date.now() - startedAt,
        });
      };

      const onError = (error: Error): void => {
        if (settled) return;
        settled = true;
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
        cleanup();
        reject(
          new CommandExecutionError(
            `Could not execute "${command}"`,
            command,
            args,
            options.cwd,
            error,
          ),
        );
      };

      const onClose = (
        exitCode: number | null,
        signal: NodeJS.Signals | null,
      ): void => {
        if (terminationRequested && !forceKillSent) {
          pendingClose = { exitCode, signal };
          return;
        }
        finish(exitCode, signal);
      };

      child.stdout.on("data", onStdout);
      child.stderr.on("data", onStderr);
      child.stdin.on("error", onStdinError);
      child.once("error", onError);
      child.once("close", onClose);
      child.stdin.end(options.stdin);

      if (options.signal !== undefined) {
        options.signal.addEventListener("abort", onAbort, { once: true });
        if (options.signal.aborted) onAbort();
      }

      if (options.timeoutMs !== undefined) {
        timeout = setTimeout(() => {
          terminate("timeout");
        }, options.timeoutMs);
      }
    });
  }

  private terminateProcessTree(
    pid: number | undefined,
    force: boolean,
  ): void {
    if (pid === undefined) return;

    if (process.platform === "win32") {
      const killer = spawn(
        "taskkill",
        ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])],
        {
          shell: false,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      killer.once("error", () => {
        // A failed graceful attempt is retried with /F. If the forced attempt
        // also fails, the final settle guard still bounds the caller.
      });
      return;
    }

    try {
      process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !("code" in error) ||
        error.code !== "ESRCH"
      ) {
        try {
          process.kill(pid, force ? "SIGKILL" : "SIGTERM");
        } catch {
          // The process may have exited between the group and direct signals.
        }
      }
    }
  }

  private validateRunInputs(
    command: string,
    args: string[],
    options: CommandOptions,
  ): void {
    if (typeof command !== "string" || command.length === 0) {
      throw new TypeError("command must be a non-empty string");
    }
    if (command.includes("\0")) {
      throw new TypeError("command must not contain NUL bytes");
    }
    if (
      !Array.isArray(args) ||
      args.some(
        (arg) => typeof arg !== "string" || arg.includes("\0"),
      )
    ) {
      throw new TypeError("args must contain only strings without NUL bytes");
    }
    if (typeof options.cwd !== "string" || options.cwd.length === 0) {
      throw new TypeError("cwd must be a non-empty string");
    }
    if (options.cwd.includes("\0")) {
      throw new TypeError("cwd must not contain NUL bytes");
    }
    if (
      options.timeoutMs !== undefined &&
      (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
    ) {
      throw new RangeError("timeoutMs must be a positive finite number");
    }
  }
}
