/// <reference types="node" />

import { spawn } from "node:child_process";

export interface CommandOptions {
  cwd: string;
  timeoutMs?: number;
  stdin?: string;
  env?: NodeJS.ProcessEnv;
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
  maxOutputBytes?: number;
  killGraceMs?: number;
}

interface BoundedCapture {
  append(chunk: Buffer): void;
  text(): string;
  readonly truncated: boolean;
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
      return Buffer.concat(chunks, capturedBytes).toString("utf8");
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

    if (!Number.isSafeInteger(this.maxOutputBytes) || this.maxOutputBytes < 0) {
      throw new RangeError("maxOutputBytes must be a non-negative integer");
    }
    if (!Number.isSafeInteger(this.killGraceMs) || this.killGraceMs < 0) {
      throw new RangeError("killGraceMs must be a non-negative integer");
    }
  }

  run(
    command: string,
    args: string[],
    options: CommandOptions,
  ): Promise<CommandResult> {
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      const stdout = boundedCapture(this.maxOutputBytes);
      const stderr = boundedCapture(this.maxOutputBytes);
      let timedOut = false;
      let timeout: NodeJS.Timeout | undefined;
      let forceKillTimeout: NodeJS.Timeout | undefined;
      let settled = false;

      const child = spawn(command, args, {
        cwd: options.cwd,
        ...(options.env === undefined ? {} : { env: options.env }),
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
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
      };

      child.stdout.on("data", (chunk: Buffer) => {
        stdout.append(chunk);
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr.append(chunk);
      });

      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimers();
        reject(
          new CommandExecutionError(
            `Could not execute "${command}"`,
            command,
            args,
            options.cwd,
            error,
          ),
        );
      });

      child.once("close", (exitCode, signal) => {
        if (settled) return;
        settled = true;
        clearTimers();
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
          durationMs: Date.now() - startedAt,
        });
      });

      child.stdin.on("error", () => {
        // A child may exit before consuming all input. Its exit result remains
        // the authoritative outcome, so EPIPE must not become an uncaught error.
      });
      child.stdin.end(options.stdin);

      if (options.timeoutMs !== undefined) {
        if (
          !Number.isFinite(options.timeoutMs) ||
          options.timeoutMs < 0
        ) {
          child.kill("SIGTERM");
          reject(new RangeError("timeoutMs must be a non-negative number"));
          return;
        }

        timeout = setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          forceKillTimeout = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
              child.kill("SIGKILL");
            }
          }, this.killGraceMs);
          forceKillTimeout.unref();
        }, options.timeoutMs);
        timeout.unref();
      }
    });
  }
}
