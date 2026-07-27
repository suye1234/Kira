import { randomUUID } from "node:crypto";
import type {
  DiffCheckResult,
  WorkspaceComparison,
  WorkspaceSnapshot,
} from "./git/workspace-inspector.js";
import type { Reasoner, Worker } from "./roles.js";
import type { TaskBrief, WorkerResult } from "./protocol.js";
import type { CommandRunner } from "./process.js";
import { NodeCommandRunner } from "./process.js";
import {
  SessionStore,
  SessionStoreError,
  type KiraSession,
  type KiraTaskEvidence,
  type KiraTaskRecord,
} from "./session-store.js";
import {
  parseSafeVerificationCommand,
  taskRequiresUserApproval,
} from "./task-safety.js";

export interface WorkspaceInspectorLike {
  captureBaseline(): Promise<WorkspaceSnapshot>;
  compare(baseline: WorkspaceSnapshot): Promise<WorkspaceComparison>;
  diffCheck(): Promise<DiffCheckResult>;
}

export interface KiraRuntimeOptions {
  projectPath: string;
  sessionStore: SessionStore;
  createWorkspaceInspector: (projectPath: string) => WorkspaceInspectorLike;
  reasoner: Reasoner;
  worker: Worker;
  verificationRunner?: CommandRunner;
}

export interface RuntimeResponse {
  sessionId: string;
  response: string;
  outcome?: "completed" | "failed" | "needs_input";
  changedPaths?: string[];
  question?: string;
}

interface ThreadAwareReasoner {
  readonly threadId?: string;
  restoreThreadId?(threadId: string): void;
}

const AdapterFailureResponse = "I couldn't complete that step. Please try again.";
const InconsistentWorkerResponse =
  "The coding worker reported completion, but I found no new workspace changes. I left the workspace untouched so we can inspect it in the next turn.";
const WorkerFailureResponse =
  "The coding worker did not complete the task. I left its workspace changes untouched so we can continue from the evidence in the next turn.";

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

function cloneWorkspaceSnapshot(snapshot: WorkspaceSnapshot): WorkspaceSnapshot {
  return {
    ...snapshot,
    changedPaths: [...snapshot.changedPaths],
    files: snapshot.files.map((file) => ({ ...file })),
  };
}

export class KiraRuntime {
  private readonly projectPath: string;
  private readonly sessionStore: SessionStore;
  private readonly createWorkspaceInspector: (
    projectPath: string,
  ) => WorkspaceInspectorLike;
  private readonly reasoner: Reasoner;
  private readonly worker: Worker;
  private readonly verificationRunner: CommandRunner;
  private activeWorkerTaskId: string | undefined;

  constructor(options: KiraRuntimeOptions) {
    this.projectPath = options.projectPath;
    this.sessionStore = options.sessionStore;
    this.createWorkspaceInspector = options.createWorkspaceInspector;
    this.reasoner = options.reasoner;
    this.worker = options.worker;
    this.verificationRunner = options.verificationRunner ?? new NodeCommandRunner();
  }

  async handleUserMessage(userMessage: string): Promise<RuntimeResponse> {
    let session = await this.loadOrCreateCurrentSession();
    session = addTurn({ ...session, status: "reasoning" }, "user", userMessage);
    await this.sessionStore.save(session);

    try {
      const inspector = this.createWorkspaceInspector(this.projectPath);
      const reasonerWorkspace = await inspector.captureBaseline();
      const decision = await this.reasoner.decide({
        sessionId: session.id,
        projectPath: this.projectPath,
        userMessage,
        recentTurns: session.turns.map((turn) => ({ ...turn })),
        workspace: cloneWorkspaceSnapshot(reasonerWorkspace),
        permissions: { workspaceWrite: false },
      });
      session = this.withReasonerThreadId(session);
      await this.sessionStore.save(session);

      switch (decision.action) {
        case "respond":
          return this.persistResponse(session, decision.response, "idle");
        case "ask_user":
          return this.persistResponse(session, decision.question, "idle");
        case "delegate": {
          const approvalReason = taskRequiresUserApproval(decision.taskBrief);
          if (approvalReason !== undefined) {
            const question = `${approvalReason} I need your approval before I delegate it.`;
            return this.persistResponse(session, question, "idle", {
              outcome: "needs_input",
              question,
            });
          }
          return this.delegate(session, decision.taskBrief, inspector);
        }
      }
    } catch {
      return this.persistResponse(session, AdapterFailureResponse, "failed");
    }
  }

  /** Cancels the current worker task, if its worker supports cancellation. */
  async cancelActiveTask(): Promise<boolean> {
    if (this.activeWorkerTaskId === undefined || this.worker.cancel === undefined) {
      return false;
    }
    return (await this.worker.cancel()) === true;
  }

  private async loadOrCreateCurrentSession(): Promise<KiraSession> {
    try {
      const session = await this.sessionStore.loadCurrent();
      const reconciled = await this.sessionStore.reconcileTaskFinalizations(session);
      this.restoreReasonerThreadId(reconciled);
      return reconciled;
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
    details: Omit<RuntimeResponse, "sessionId" | "response"> = {},
  ): Promise<RuntimeResponse> {
    const completed = addTurn({ ...session, status }, "kira", response);
    await this.sessionStore.save(completed);
    return { sessionId: completed.id, response, ...details };
  }

  private async delegate(
    session: KiraSession,
    taskBrief: TaskBrief,
    inspector: WorkspaceInspectorLike,
  ): Promise<RuntimeResponse> {
    const task = {
      taskBrief,
      context: {
        taskId: randomUUID(),
        sessionId: session.id,
        projectPath: this.projectPath,
        workspaceWrite: true as const,
      },
    };
    const now = new Date().toISOString();
    const taskRecord: KiraTaskRecord = {
      id: task.context.taskId,
      taskBrief,
      status: "working",
      createdAt: now,
      updatedAt: now,
    };
    const working = {
      ...session,
      status: "working" as const,
      currentTaskId: task.context.taskId,
    };
    await this.sessionStore.save(working);
    await this.sessionStore.saveTask(session.id, taskRecord);

    let result: WorkerResult;
    let baseline: WorkspaceSnapshot;
    try {
      baseline = await inspector.captureBaseline();
      this.activeWorkerTaskId = task.context.taskId;
      try {
        result = await this.worker.execute(task);
      } finally {
        if (this.activeWorkerTaskId === task.context.taskId) {
          this.activeWorkerTaskId = undefined;
        }
      }
    } catch {
      return this.finishTaskAndRespond(session.id, this.clearCurrentTask(working), taskRecord, "failed", {
        changedPaths: [],
        verification: [],
      },
        WorkerFailureResponse,
        "failed",
        { outcome: "failed" },
      );
    }

    const verifying = { ...working, status: "verifying" as const };
    await this.sessionStore.save(verifying);

    let comparison: WorkspaceComparison;
    let diffCheck: DiffCheckResult;
    try {
      comparison = await inspector.compare(baseline);
      diffCheck = await inspector.diffCheck();
    } catch {
      return this.finishTaskAndRespond(session.id, this.clearCurrentTask(verifying), taskRecord, "failed", {
        changedPaths: [],
        workerStatus: result.status,
        verification: result.verification,
      },
        WorkerFailureResponse,
        "failed",
        { outcome: "failed" },
      );
    }

    const changedPaths = comparison.newlyChangedPaths;
    if (result.status === "needs_input") {
      return this.finishTaskAndRespond(
        session.id,
        this.clearCurrentTask(verifying),
        taskRecord,
        "needs_input",
        this.taskEvidence(changedPaths, result, diffCheck),
        `I need your input before continuing: ${result.question}`,
        "failed",
        { outcome: "needs_input", changedPaths, question: result.question },
      );
    }
    if (
      result.status !== "completed" ||
      changedPaths.length === 0 ||
      !diffCheck.passed
    ) {
      return this.finishTaskAndRespond(
        session.id,
        this.clearCurrentTask(verifying),
        taskRecord,
        "failed",
        this.taskEvidence(changedPaths, result, diffCheck),
        result.status === "completed" && changedPaths.length === 0
          ? InconsistentWorkerResponse
          : WorkerFailureResponse,
        "failed",
        { outcome: "failed", changedPaths },
      );
    }

    const verification = await this.runVerificationCommands(taskBrief);
    if (!verification.every((entry) => entry.passed)) {
      return this.finishTaskAndRespond(
        session.id,
        this.clearCurrentTask(verifying),
        taskRecord,
        "failed",
        this.taskEvidence(changedPaths, result, diffCheck, verification),
        WorkerFailureResponse,
        "failed",
        { outcome: "failed", changedPaths },
      );
    }

    try {
      const response = await this.reasoner.summarize({
        sessionId: session.id,
        projectPath: this.projectPath,
        task,
        result,
        workspace: comparison.current,
      });
      return this.finishTaskAndRespond(
        session.id,
        this.withReasonerThreadId(this.clearCurrentTask(verifying)),
        taskRecord,
        "completed",
        this.taskEvidence(changedPaths, result, diffCheck, verification),
        response,
        "idle",
        { outcome: "completed", changedPaths },
      );
    } catch {
      return this.finishTaskAndRespond(
        session.id,
        this.clearCurrentTask(verifying),
        taskRecord,
        "failed",
        this.taskEvidence(changedPaths, result, diffCheck, verification),
        WorkerFailureResponse,
        "failed",
        { outcome: "failed", changedPaths },
      );
    }
  }

  private clearCurrentTask(session: KiraSession): KiraSession {
    const { currentTaskId: _currentTaskId, ...withoutTask } = session;
    return withoutTask;
  }

  private withReasonerThreadId(session: KiraSession): KiraSession {
    const threadId = (this.reasoner as Reasoner & ThreadAwareReasoner).threadId;
    return typeof threadId === "string" ? { ...session, reasonerThreadId: threadId } : session;
  }

  private restoreReasonerThreadId(session: KiraSession): void {
    if (session.reasonerThreadId === undefined) return;
    (this.reasoner as Reasoner & ThreadAwareReasoner).restoreThreadId?.(session.reasonerThreadId);
  }

  private taskEvidence(
    changedPaths: string[],
    result: WorkerResult,
    diffCheck: DiffCheckResult,
    verification = result.verification,
  ): KiraTaskEvidence {
    return {
      changedPaths: [...changedPaths],
      diffCheckPassed: diffCheck.passed,
      workerStatus: result.status,
      verification: verification.map((entry) => ({ ...entry })),
    };
  }

  private async runVerificationCommands(taskBrief: TaskBrief): Promise<KiraTaskEvidence["verification"]> {
    const verification: KiraTaskEvidence["verification"] = [];
    for (const requestedCommand of taskBrief.verificationCommands) {
      const parsed = parseSafeVerificationCommand(requestedCommand);
      if (parsed === undefined) {
        verification.push({ command: requestedCommand, passed: false, output: "Command rejected by Kira runtime safety policy." });
        continue;
      }
      try {
        const result = await this.verificationRunner.run(parsed.command, parsed.args, {
          cwd: this.projectPath,
          timeoutMs: 120_000,
        });
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
        verification.push({
          command: requestedCommand,
          passed: result.exitCode === 0 && !result.timedOut && !result.stdoutTruncated && !result.stderrTruncated,
          output,
        });
      } catch {
        verification.push({ command: requestedCommand, passed: false, output: "Kira could not run this verification command." });
      }
    }
    return verification;
  }

  /** Persist a pending terminal task, then session, then task terminal state. */
  private async finishTaskAndRespond(
    sessionId: string,
    session: KiraSession,
    task: KiraTaskRecord,
    status: KiraTaskRecord["status"],
    evidence: KiraTaskEvidence,
    response: string,
    sessionStatus: "idle" | "failed",
    details: Omit<RuntimeResponse, "sessionId" | "response">,
  ): Promise<RuntimeResponse> {
    try {
      await this.sessionStore.saveTask(sessionId, { ...task, status: "finalizing", pendingStatus: status as "completed" | "failed" | "needs_input", evidence });
    } catch {
      return { sessionId, response: AdapterFailureResponse, outcome: "failed" };
    }
    let result: RuntimeResponse;
    try {
      result = await this.persistResponse(session, response, sessionStatus, details);
    } catch {
      return { sessionId, response: AdapterFailureResponse, outcome: "failed" };
    }
    await this.sessionStore.saveTask(sessionId, { ...task, status, evidence }).catch(() => undefined);
    return result;
  }
}
