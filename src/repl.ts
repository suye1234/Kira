import { createInterface, type Interface } from "node:readline";
import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import type { WorkspaceSnapshot } from "./git/workspace-inspector.js";
import type { RuntimeResponse } from "./runtime.js";
import { SessionStoreError } from "./session-store.js";

export interface RoleAvailability {
  name: string;
  available: boolean;
}

export interface ReplDependencies {
  projectPath: string;
  runtime: {
    handleUserMessage(userMessage: string): Promise<RuntimeResponse>;
    cancelActiveTask?(): Promise<boolean>;
  };
  sessionStore: {
    loadCurrent(): Promise<{ id: string; status: string }>;
  };
  workspaceInspector: {
    captureBaseline(): Promise<WorkspaceSnapshot>;
  };
  reasoner: RoleAvailability;
  worker: RoleAvailability;
}

export interface KiraReplOptions extends ReplDependencies {
  input?: Readable;
  output?: Writable;
}

function roleStatus(role: RoleAvailability): string {
  return `${role.name} (${role.available ? "available" : "unavailable"})`;
}

export class KiraRepl {
  private readonly dependencies: ReplDependencies;
  private readonly input: Readable;
  private readonly output: Writable;
  private readline: Interface | undefined;
  private acceptingInput = true;
  private lineQueue: Promise<void> = Promise.resolve();
  private completion: { resolve: () => void; reject: (error: Error) => void } | undefined;
  private terminalError: Error | undefined;
  private finalizing = false;
  private cancellationRequested = false;
  private interruptPending = false;

  constructor(options: KiraReplOptions) {
    const { input = process.stdin, output = process.stdout, ...dependencies } = options;
    this.dependencies = dependencies;
    this.input = input;
    this.output = output;
  }

  start(): Promise<void> {
    if (this.readline !== undefined) {
      throw new Error("Kira REPL is already running");
    }

    this.readline = createInterface({
      input: this.input,
      output: this.output,
      prompt: "Kira > ",
      terminal: (this.input as Readable & { isTTY?: boolean }).isTTY === true,
    });
    this.readline.on("line", (line) => {
      if (!this.acceptingInput) return;
      this.lineQueue = this.lineQueue
        .then(() => this.handleLine(line))
        .catch((error: unknown) => this.fail(this.processingError(error)));
    });
    this.input.on("error", () => this.fail(new Error("Kira REPL input stream failed")));
    this.readline.on("error", () => this.fail(new Error("Kira REPL input stream failed")));
    this.readline.on("SIGINT", () => {
      void this.interrupt();
    });
    this.output.on("error", () => this.fail(new Error("Kira REPL output stream failed")));

    void this.write(
      [
        "Kira · local working partner",
        `Project: ${this.dependencies.projectPath}`,
        "Type /help for commands · /status for context · /exit to leave",
        "",
      ].join("\n"),
    ).then(() => this.readline?.prompt()).catch((error: unknown) => this.fail(this.processingError(error)));

    const completion = new Promise<void>((resolve, reject) => {
      this.completion = { resolve, reject };
    });
    this.readline.once("close", () => {
      this.acceptingInput = false;
      void this.finishAfterQueuedWork();
    });
    return completion;
  }

  close(): void {
    this.acceptingInput = false;
    this.readline?.close();
  }

  /** Handles an interactive Ctrl+C; exported for non-TTY embedding and tests. */
  async interrupt(): Promise<void> {
    if (this.cancellationRequested || this.interruptPending) {
      await this.write("\nGoodbye.\n");
      this.close();
      return;
    }

    this.interruptPending = true;
    const cancelled = await this.dependencies.runtime.cancelActiveTask?.() ?? false;
    this.interruptPending = false;
    if (cancelled) {
      this.cancellationRequested = true;
      await this.write("\nCancelling active task...\n");
      return;
    }

    await this.write("\nGoodbye.\n");
    this.close();
  }

  private async handleLine(line: string): Promise<void> {
    let restorePrompt = true;
    const trimmed = line.trim();
    try {
      if (trimmed.length === 0) return;

      const command = trimmed.startsWith("/") ? trimmed.toLowerCase() : undefined;
      if (command === "/exit") {
        restorePrompt = false;
        await this.write("Goodbye.\n");
        this.close();
        return;
      }

      if (command === "/status") {
        await this.renderStatus();
        return;
      }

      if (command === "/help") {
        await this.renderHelp();
        return;
      }

      if (command !== undefined) {
        await this.write(`Unknown command: ${trimmed}\nType /help for commands.\n`);
        return;
      }

      await this.write("Kira · thinking…\n");
      const result = await this.dependencies.runtime.handleUserMessage(line);
      await this.renderRuntimeResponse(result);
    } finally {
      if (restorePrompt && this.acceptingInput) {
        this.readline?.prompt();
      }
    }
  }

  private async renderRuntimeResponse(result: RuntimeResponse): Promise<void> {
    switch (result.outcome) {
      case "needs_input":
        await this.write(`Kira · input needed: ${result.response}\n`);
        return;
      case "failed":
        await this.write(
          `Kira · unable to continue: ${result.response} Use /status to inspect local state, then try again.\n`,
        );
        return;
      default:
        await this.write(`Kira: ${result.response}\n`);
    }
  }

  private async renderHelp(): Promise<void> {
    await this.write(
      [
        "Commands:",
        "  /help   Show this help.",
        "  /status Show local project and session status.",
        "  /exit   Leave Kira.",
        "",
      ].join("\n"),
    );
  }

  private async renderStatus(): Promise<void> {
    const [git, session] = await Promise.all([
      this.loadGitStatus(),
      this.loadSessionStatus(),
    ]);
    await this.write(
      [
        `Project: ${this.dependencies.projectPath}`,
        `Git: ${git}`,
        `Reasoner: ${roleStatus(this.dependencies.reasoner)}`,
        `Worker: ${roleStatus(this.dependencies.worker)}`,
        `Session: ${session.id}`,
        `Task: ${session.status}`,
        "",
      ].join("\n"),
    );
  }

  private async loadGitStatus(): Promise<string> {
    try {
      const workspace = await this.dependencies.workspaceInspector.captureBaseline();
      return workspace.clean ? "clean" : "dirty";
    } catch {
      return "unavailable";
    }
  }

  private async loadSessionStatus(): Promise<{ id: string; status: string }> {
    try {
      const session = await this.dependencies.sessionStore.loadCurrent();
      return { id: session.id, status: session.status };
    } catch (error) {
      if (this.isMissingSession(error)) {
        return { id: "none", status: "idle" };
      }
      return { id: "unavailable", status: "unavailable" };
    }
  }

  private isMissingSession(error: unknown): boolean {
    if (error instanceof SessionStoreError) {
      const cause = error.cause as NodeJS.ErrnoException | undefined;
      return error.operation === "load current session" && cause?.code === "ENOENT";
    }
    const nodeError = error as NodeJS.ErrnoException | undefined;
    return nodeError?.code === "ENOENT";
  }

  private async write(text: string): Promise<void> {
    try {
      if (!this.output.write(text)) {
        await once(this.output, "drain");
      }
    } catch {
      throw new Error("Kira REPL output stream failed");
    }
  }

  private processingError(error: unknown): Error {
    if (error instanceof Error && error.message === "Kira REPL output stream failed") {
      return error;
    }
    return new Error("Kira couldn't process that command");
  }

  private fail(error: Error): void {
    if (this.terminalError !== undefined) return;
    this.terminalError = error;
    this.close();
  }

  private async finishAfterQueuedWork(): Promise<void> {
    if (this.finalizing) return;
    this.finalizing = true;
    await this.lineQueue;
    if (this.completion === undefined) return;
    if (this.terminalError === undefined) {
      this.completion.resolve();
    } else {
      this.completion.reject(this.terminalError);
    }
  }
}
