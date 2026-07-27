import { createInterface, type Interface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { WorkspaceSnapshot } from "./git/workspace-inspector.js";
import type { RuntimeResponse } from "./runtime.js";

export interface RoleAvailability {
  name: string;
  available: boolean;
}

export interface ReplDependencies {
  projectPath: string;
  runtime: {
    handleUserMessage(userMessage: string): Promise<RuntimeResponse>;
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
  private closed = false;
  private lineQueue: Promise<void> = Promise.resolve();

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

    this.readline = createInterface({ input: this.input, terminal: false });
    this.readline.on("line", (line) => {
      this.lineQueue = this.lineQueue
        .then(() => this.handleLine(line))
        .catch(() => this.write("Kira: I couldn't process that command. Please try again.\n"));
    });

    return new Promise((resolve) => {
      this.readline?.once("close", resolve);
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readline?.close();
  }

  private async handleLine(line: string): Promise<void> {
    const message = line.trim();
    if (message.length === 0 || this.closed) return;

    if (message === "/exit") {
      this.write("Goodbye.\n");
      this.close();
      return;
    }

    if (message === "/status") {
      await this.renderStatus();
      return;
    }

    const result = await this.dependencies.runtime.handleUserMessage(message);
    this.write(`Kira: ${result.response}\n`);
  }

  private async renderStatus(): Promise<void> {
    const [git, session] = await Promise.all([
      this.loadGitStatus(),
      this.loadSessionStatus(),
    ]);
    this.write(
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
    } catch {
      return { id: "none", status: "idle" };
    }
  }

  private write(text: string): void {
    this.output.write(text);
  }
}
