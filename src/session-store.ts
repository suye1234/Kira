/// <reference types="node" />

import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  TaskBriefSchema,
  WorkerResultSchema,
  type TaskBrief,
  type VerificationResult,
  type WorkerResult,
} from "./protocol.js";

export type KiraSessionStatus =
  | "idle"
  | "reasoning"
  | "working"
  | "verifying"
  | "failed";

export interface KiraSessionTurn {
  role: "user" | "kira";
  text: string;
  createdAt: string;
}

export interface KiraSession {
  id: string;
  cwd: string;
  reasonerThreadId?: string;
  currentTaskId?: string;
  status: KiraSessionStatus;
  turns: KiraSessionTurn[];
  createdAt: string;
  updatedAt: string;
}

export type KiraTaskStatus = "working" | "finalizing" | "completed" | "failed" | "needs_input";
export type KiraTaskTerminalStatus = Exclude<KiraTaskStatus, "working" | "finalizing">;

export interface KiraTaskEvidence {
  changedPaths: string[];
  diffCheckPassed?: boolean | undefined;
  workerStatus?: WorkerResult["status"] | undefined;
  verification: VerificationResult[];
  interruptionReason?: string | undefined;
}

export interface KiraTaskRecord {
  id: string;
  taskBrief: TaskBrief;
  status: KiraTaskStatus;
  pendingStatus?: KiraTaskTerminalStatus | undefined;
  evidence?: KiraTaskEvidence | undefined;
  createdAt: string;
  updatedAt: string;
}

export class SessionStoreError extends Error {
  readonly operation: string;
  readonly path: string;

  constructor(
    message: string,
    operation: string,
    path: string,
    cause: unknown,
  ) {
    super(message, { cause });
    this.name = "SessionStoreError";
    this.operation = operation;
    this.path = path;
  }
}

const SessionIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const KiraSessionSchema = z.strictObject({
  id: z.string().regex(SessionIdPattern),
  cwd: z.string(),
  reasonerThreadId: z.string().optional(),
  currentTaskId: z.string().optional(),
  status: z.enum(["idle", "reasoning", "working", "verifying", "failed"]),
  turns: z.array(
    z.strictObject({
      role: z.enum(["user", "kira"]),
      text: z.string(),
      createdAt: z.string(),
    }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const KiraTaskEvidenceSchema = z.strictObject({
  changedPaths: z.array(z.string()),
  diffCheckPassed: z.boolean().optional(),
  workerStatus: WorkerResultSchema.options[0].shape.status
    .or(WorkerResultSchema.options[1].shape.status)
    .or(WorkerResultSchema.options[2].shape.status)
    .optional(),
  verification: z.array(
    z.strictObject({
      command: z.string(),
      passed: z.boolean(),
      output: z.string(),
    }),
  ),
  interruptionReason: z.string().min(1).optional(),
});

const KiraTaskRecordSchema = z.strictObject({
  id: z.string().regex(SessionIdPattern),
  taskBrief: TaskBriefSchema,
  status: z.enum(["working", "finalizing", "completed", "failed", "needs_input"]),
  pendingStatus: z.enum(["completed", "failed", "needs_input"]).optional(),
  evidence: KiraTaskEvidenceSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
}).superRefine((task, context) => {
  if (task.status === "finalizing" && task.pendingStatus === undefined) {
    context.addIssue({ code: "custom", message: "Finalizing task requires pendingStatus", path: ["pendingStatus"] });
  }
  if (task.status !== "finalizing" && task.pendingStatus !== undefined) {
    context.addIssue({ code: "custom", message: "Only finalizing task may have pendingStatus", path: ["pendingStatus"] });
  }
});

async function atomicWrite(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporaryPath, contents, "utf8");
    await rename(temporaryPath, path);
  } catch (error) {
    try {
      await rm(temporaryPath, { force: true });
    } catch {
      // Preserve the original write or rename failure.
    }
    throw error;
  }
}

export class SessionStore {
  readonly projectRoot: string;
  readonly kiraRoot: string;
  readonly sessionsRoot: string;
  readonly currentSessionPath: string;

  constructor(projectRoot: string) {
    this.projectRoot = resolve(projectRoot);
    this.kiraRoot = join(this.projectRoot, ".kira");
    this.sessionsRoot = join(this.kiraRoot, "sessions");
    this.currentSessionPath = join(this.kiraRoot, "current-session");
  }

  async create(cwd: string): Promise<KiraSession> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const session: KiraSession = {
      id,
      cwd: resolve(cwd),
      status: "idle",
      turns: [],
      createdAt: now,
      updatedAt: now,
    };
    const sessionPath = this.sessionPath(id);

    try {
      await atomicWrite(
        sessionPath,
        `${JSON.stringify(session, undefined, 2)}\n`,
      );
    } catch (error) {
      throw this.wrap("create session", sessionPath, error);
    }

    try {
      await atomicWrite(this.currentSessionPath, `${id}\n`);
      return session;
    } catch (error) {
      throw this.wrap(
        "write current session",
        this.currentSessionPath,
        error,
      );
    }
  }

  async load(id: string): Promise<KiraSession> {
    this.validateSessionId(id);
    const path = this.sessionPath(id);

    try {
      const contents = await readFile(path, "utf8");
      const parsed = KiraSessionSchema.parse(JSON.parse(contents));
      if (parsed.id !== id) {
        throw new Error(
          `Persisted session ID "${parsed.id}" does not match requested ID "${id}"`,
        );
      }
      return {
        id: parsed.id,
        cwd: parsed.cwd,
        ...(parsed.reasonerThreadId === undefined
          ? {}
          : { reasonerThreadId: parsed.reasonerThreadId }),
        ...(parsed.currentTaskId === undefined
          ? {}
          : { currentTaskId: parsed.currentTaskId }),
        status: parsed.status,
        turns: parsed.turns,
        createdAt: parsed.createdAt,
        updatedAt: parsed.updatedAt,
      };
    } catch (error) {
      throw this.wrap("load session", path, error, id);
    }
  }

  async loadCurrent(): Promise<KiraSession> {
    let id: string;

    try {
      id = (await readFile(this.currentSessionPath, "utf8")).trim();
      this.validateSessionId(id);
    } catch (error) {
      throw this.wrap(
        "load current session",
        this.currentSessionPath,
        error,
      );
    }

    return this.load(id);
  }

  async save(session: KiraSession): Promise<void> {
    this.validateSessionId(session.id);
    const path = this.sessionPath(session.id);
    const persistedSession: KiraSession = {
      ...session,
      turns: session.turns.map((turn) => ({ ...turn })),
      updatedAt: new Date().toISOString(),
    };

    try {
      KiraSessionSchema.parse(persistedSession);
      await atomicWrite(
        path,
        `${JSON.stringify(persistedSession, undefined, 2)}\n`,
      );
    } catch (error) {
      throw this.wrap("save session", path, error, session.id);
    }
  }

  async appendEvent(sessionId: string, event: unknown): Promise<void> {
    this.validateSessionId(sessionId);
    const path = join(this.sessionDirectory(sessionId), "events.jsonl");

    try {
      const serialized = JSON.stringify(event);
      if (serialized === undefined) {
        throw new TypeError("Event must be JSON serializable");
      }
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, `${serialized}\n`, "utf8");
    } catch (error) {
      throw this.wrap("append event", path, error, sessionId);
    }
  }

  async saveTask(sessionId: string, task: KiraTaskRecord): Promise<void> {
    this.validateSessionId(sessionId);
    this.validateSessionId(task.id);
    const path = this.taskPath(sessionId, task.id);
    let persistedTask: KiraTaskRecord = {
      ...task,
      taskBrief: { ...task.taskBrief, context: [...task.taskBrief.context], constraints: [...task.taskBrief.constraints], acceptanceCriteria: [...task.taskBrief.acceptanceCriteria], verificationCommands: [...task.taskBrief.verificationCommands] },
      ...(task.evidence === undefined
        ? {}
        : {
            evidence: {
              ...task.evidence,
              changedPaths: [...task.evidence.changedPaths],
              verification: task.evidence.verification.map((entry) => ({ ...entry })),
            },
          }),
      updatedAt: new Date().toISOString(),
    };

    try {
      // A task is meaningful only within an existing session; do not create orphan task trees.
      await this.load(sessionId);
      KiraTaskRecordSchema.parse(persistedTask);
      await atomicWrite(path, `${JSON.stringify(persistedTask, undefined, 2)}\n`);
    } catch (error) {
      throw this.wrap("save task", path, error, sessionId);
    }
  }

  /** Complete task records left in finalizing after a session reached a terminal state. */
  async reconcileTaskFinalizations(session: KiraSession): Promise<KiraSession> {
    if (session.currentTaskId !== undefined && ["working", "verifying"].includes(session.status)) {
      const path = this.taskPath(session.id, session.currentTaskId);
      try {
        const task = KiraTaskRecordSchema.parse(JSON.parse(await readFile(path, "utf8")));
        if (task.status === "finalizing" && task.pendingStatus !== undefined) {
          const { currentTaskId: _currentTaskId, ...withoutTask } = session;
          const recovered: KiraSession = {
            ...withoutTask,
            status: task.pendingStatus === "completed" ? "idle" : "failed",
          };
          await this.save(recovered);
          session = recovered;
        } else if (task.status === "working") {
          const recoveredTask: KiraTaskRecord = {
            ...task,
            status: "failed",
            evidence: {
              changedPaths: [...(task.evidence?.changedPaths ?? [])],
              ...(task.evidence?.diffCheckPassed === undefined
                ? {}
                : { diffCheckPassed: task.evidence.diffCheckPassed }),
              ...(task.evidence?.workerStatus === undefined
                ? {}
                : { workerStatus: task.evidence.workerStatus }),
              verification: task.evidence?.verification.map((entry) => ({ ...entry })) ?? [],
              interruptionReason: "This task was interrupted when Kira restarted; the worker outcome could not be verified.",
            },
          };
          await this.saveTask(session.id, recoveredTask);
          const { currentTaskId: _currentTaskId, ...withoutTask } = session;
          const recovered: KiraSession = { ...withoutTask, status: "failed" };
          await this.save(recovered);
          session = recovered;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw this.wrap("recover task finalization", path, error, session.id);
        const { currentTaskId: _currentTaskId, ...withoutTask } = session;
        const recovered: KiraSession = { ...withoutTask, status: "failed" };
        await this.save(recovered);
        session = recovered;
      }
    }
    if (session.currentTaskId !== undefined || !["idle", "failed"].includes(session.status)) return session;
    const directory = join(this.sessionDirectory(session.id), "tasks");
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return session;
      throw this.wrap("read task directory", directory, error, session.id);
    }
    for (const name of names.filter((entry) => entry.endsWith(".json"))) {
      const path = join(directory, name);
      try {
        const task = KiraTaskRecordSchema.parse(JSON.parse(await readFile(path, "utf8")));
        if (task.status === "finalizing" && task.pendingStatus !== undefined) {
          const { pendingStatus: _pendingStatus, ...finalized } = task;
          await this.saveTask(session.id, { ...finalized, status: task.pendingStatus });
        }
      } catch (error) {
        throw this.wrap("reconcile task finalization", path, error, session.id);
      }
    }
    return session;
  }

  private sessionDirectory(id: string): string {
    return join(this.sessionsRoot, id);
  }

  private sessionPath(id: string): string {
    return join(this.sessionDirectory(id), "session.json");
  }

  private taskPath(sessionId: string, taskId: string): string {
    return join(this.sessionDirectory(sessionId), "tasks", `${taskId}.json`);
  }

  private validateSessionId(id: string): void {
    if (!SessionIdPattern.test(id)) {
      throw new SessionStoreError(
        `Cannot validate session id "${id}": expected a UUID`,
        "validate session id",
        this.sessionsRoot,
        new TypeError("Invalid session ID"),
      );
    }
  }

  private wrap(
    operation: string,
    path: string,
    cause: unknown,
    sessionId?: string,
  ): SessionStoreError {
    const sessionContext =
      sessionId === undefined ? "" : ` for session "${sessionId}"`;
    return new SessionStoreError(
      `Failed to ${operation}${sessionContext} at "${path}"`,
      operation,
      path,
      cause,
    );
  }
}
