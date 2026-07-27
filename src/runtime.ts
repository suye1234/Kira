import type { WorkspaceSnapshot } from "./git/workspace-inspector.js";
import type { Reasoner, Worker } from "./roles.js";
import {
  SessionStore,
  SessionStoreError,
  type KiraSession,
} from "./session-store.js";

export interface WorkspaceInspectorLike {
  captureBaseline(): Promise<WorkspaceSnapshot>;
}

export interface KiraRuntimeOptions {
  projectPath: string;
  sessionStore: SessionStore;
  createWorkspaceInspector: (projectPath: string) => WorkspaceInspectorLike;
  reasoner: Reasoner;
  worker: Worker;
}

export interface RuntimeResponse {
  sessionId: string;
  response: string;
}

const AdapterFailureResponse = "I couldn't complete that step. Please try again.";
const UnsupportedDecisionResponse = "I can't delegate tasks yet. Please ask me to plan or clarify the work.";

function addTurn(
  session: KiraSession,
  role: "user" | "kira",
  text: string,
): KiraSession {
  return {
    ...session,
    turns: [
      ...session.turns,
      { role, text, createdAt: new Date().toISOString() },
    ],
  };
}

function isMissingCurrentSession(error: unknown): boolean {
  if (!(error instanceof SessionStoreError)) return false;
  const cause = error.cause as NodeJS.ErrnoException | undefined;
  return error.operation === "load current session" && cause?.code === "ENOENT";
}

export class KiraRuntime {
  private readonly projectPath: string;
  private readonly sessionStore: SessionStore;
  private readonly createWorkspaceInspector: (
    projectPath: string,
  ) => WorkspaceInspectorLike;
  private readonly reasoner: Reasoner;
  // The worker is intentionally retained here: later runtime decisions will use it
  // for delegation, while this first slice deliberately allows no delegation.
  private readonly worker: Worker;

  constructor(options: KiraRuntimeOptions) {
    this.projectPath = options.projectPath;
    this.sessionStore = options.sessionStore;
    this.createWorkspaceInspector = options.createWorkspaceInspector;
    this.reasoner = options.reasoner;
    this.worker = options.worker;
  }

  async handleUserMessage(userMessage: string): Promise<RuntimeResponse> {
    let session = await this.loadOrCreateCurrentSession();
    session = addTurn({ ...session, status: "reasoning" }, "user", userMessage);
    await this.sessionStore.save(session);

    try {
      const workspace = await this.createWorkspaceInspector(
        this.projectPath,
      ).captureBaseline();
      const decision = await this.reasoner.decide({
        sessionId: session.id,
        projectPath: this.projectPath,
        userMessage,
        recentTurns: session.turns.map((turn) => ({ ...turn })),
        workspace,
        permissions: { workspaceWrite: false },
      });

      switch (decision.action) {
        case "respond":
          return this.persistResponse(session, decision.response, "idle");
        case "ask_user":
          return this.persistResponse(session, decision.question, "idle");
        case "delegate":
          return this.persistResponse(
            session,
            UnsupportedDecisionResponse,
            "failed",
          );
      }
    } catch {
      return this.persistResponse(session, AdapterFailureResponse, "failed");
    }
  }

  private async loadOrCreateCurrentSession(): Promise<KiraSession> {
    try {
      return await this.sessionStore.loadCurrent();
    } catch (error) {
      if (isMissingCurrentSession(error)) {
        return this.sessionStore.create(this.projectPath);
      }
      throw error;
    }
  }

  private async persistResponse(
    session: KiraSession,
    response: string,
    status: "idle" | "failed",
  ): Promise<RuntimeResponse> {
    const completed = addTurn({ ...session, status }, "kira", response);
    await this.sessionStore.save(completed);
    return { sessionId: completed.id, response };
  }
}
