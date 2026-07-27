import type { WorkspaceSnapshot } from "./git/workspace-inspector.js";
import type { Decision, TaskBrief, WorkerResult } from "./protocol.js";
import type { KiraSessionTurn } from "./session-store.js";

export interface RuntimeContext {
  sessionId: string;
  projectPath: string;
  userMessage: string;
  recentTurns: readonly KiraSessionTurn[];
  workspace: WorkspaceSnapshot;
  permissions: {
    workspaceWrite: false;
  };
}

export interface WorkerTaskContext {
  taskId: string;
  sessionId: string;
  projectPath: string;
  workspaceWrite: true;
}

export interface WorkerTask {
  taskBrief: TaskBrief;
  context: WorkerTaskContext;
}

export interface CompletionContext {
  sessionId: string;
  projectPath: string;
  task: WorkerTask;
  result: WorkerResult;
  workspace: WorkspaceSnapshot;
}

export interface Reasoner {
  decide(context: RuntimeContext): Promise<Decision>;
  summarize(context: CompletionContext): Promise<string>;
}

export interface Worker {
  execute(task: WorkerTask): Promise<WorkerResult>;
  /** Best-effort cancellation for an in-flight worker task. */
  cancel?(): boolean | Promise<boolean>;
}
