/// <reference types="node" />

import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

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

  private sessionDirectory(id: string): string {
    return join(this.sessionsRoot, id);
  }

  private sessionPath(id: string): string {
    return join(this.sessionDirectory(id), "session.json");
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
