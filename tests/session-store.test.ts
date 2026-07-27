import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  SessionStore,
  SessionStoreError,
  type KiraSession,
} from "../src/session-store.js";

const temporaryRoots: string[] = [];

async function makeProjectRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kira-session-store-"));
  temporaryRoots.push(root);
  return root;
}

async function listFilesRecursively(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursively(path)));
    } else {
      files.push(path);
    }
  }

  return files;
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

describe("SessionStore", () => {
  it("creates an idle session with stable identity and timestamps", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    const session = await store.create(projectRoot);
    const stored = JSON.parse(
      await readFile(
        join(
          projectRoot,
          ".kira",
          "sessions",
          session.id,
          "session.json",
        ),
        "utf8",
      ),
    ) as KiraSession;

    expect(session.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(stored.id).toBe(session.id);
    expect(stored.cwd).toBe(resolve(projectRoot));
    expect(stored.status).toBe("idle");
    expect(stored.turns).toEqual([]);
    expect(Number.isNaN(Date.parse(stored.createdAt))).toBe(false);
    expect(Number.isNaN(Date.parse(stored.updatedAt))).toBe(false);
  });

  it("marks a newly created session as current", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    const session = await store.create(projectRoot);

    expect(
      await readFile(join(projectRoot, ".kira", "current-session"), "utf8"),
    ).toBe(`${session.id}\n`);
  });

  it("reports the current pointer when creating it fails", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const currentSessionPath = join(
      projectRoot,
      ".kira",
      "current-session",
    );
    await mkdir(currentSessionPath, { recursive: true });

    await expect(store.create(projectRoot)).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "write current session",
      path: currentSessionPath,
    });
  });

  it("saves and loads optional state and appended turns without mutating input", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const created = await store.create(projectRoot);
    const input: KiraSession = {
      ...created,
      reasonerThreadId: "reasoner-thread",
      currentTaskId: "task-1",
      turns: [
        ...created.turns,
        {
          role: "user",
          text: "Please add status.",
          createdAt: new Date().toISOString(),
        },
      ],
      updatedAt: "2000-01-01T00:00:00.000Z",
    };

    await store.save(input);
    const loaded = await store.load(input.id);

    expect(input.updatedAt).toBe("2000-01-01T00:00:00.000Z");
    expect(loaded).toMatchObject({
      id: created.id,
      reasonerThreadId: "reasoner-thread",
      currentTaskId: "task-1",
      turns: input.turns,
    });
    expect(loaded.updatedAt).not.toBe(input.updatedAt);
    expect(Number.isNaN(Date.parse(loaded.updatedAt))).toBe(false);
  });

  it("loads the active saved session", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);

    await store.save({
      ...session,
      status: "reasoning",
    });

    await expect(store.loadCurrent()).resolves.toMatchObject({
      id: session.id,
      status: "reasoning",
    });
  });

  it("leaves no temporary sibling after successful atomic writes", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    const session = await store.create(projectRoot);
    await store.save({ ...session, status: "working" });
    const files = await listFilesRecursively(join(projectRoot, ".kira"));

    expect(files.filter((path) => path.endsWith(".tmp"))).toEqual([]);
  });

  it("wraps malformed session JSON with operation and cause context", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);
    const sessionPath = join(
      projectRoot,
      ".kira",
      "sessions",
      session.id,
      "session.json",
    );
    await writeFile(sessionPath, "{invalid json\n", "utf8");

    try {
      await store.load(session.id);
      expect.fail("Expected load to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(SessionStoreError);
      expect(error).not.toBeInstanceOf(SyntaxError);
      expect(error).toMatchObject({
        operation: "load session",
        path: sessionPath,
        cause: expect.any(SyntaxError),
      });
      expect((error as Error).message).toContain("load session");
      expect((error as Error).message).toContain(session.id);
    }
  });

  it("rejects a session whose embedded identity differs from its path", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);
    const otherId = randomUUID();
    const sessionPath = join(
      projectRoot,
      ".kira",
      "sessions",
      session.id,
      "session.json",
    );
    await writeFile(
      sessionPath,
      `${JSON.stringify({ ...session, id: otherId }, undefined, 2)}\n`,
      "utf8",
    );

    await expect(store.load(session.id)).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "load session",
      path: sessionPath,
      cause: expect.objectContaining({
        message: expect.stringContaining("does not match"),
      }),
    });
  });

  it("wraps missing sessions and missing current pointers", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    await expect(store.load(randomUUID())).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "load session",
    });
    await expect(store.loadCurrent()).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "load current session",
    });
  });

  it("preserves current-pointer context around an invalid session ID", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const currentSessionPath = join(
      projectRoot,
      ".kira",
      "current-session",
    );
    await mkdir(join(projectRoot, ".kira"), { recursive: true });
    await writeFile(currentSessionPath, "../outside\n", "utf8");

    await expect(store.loadCurrent()).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "load current session",
      path: currentSessionPath,
      cause: expect.objectContaining({
        name: "SessionStoreError",
        operation: "validate session id",
      }),
    });
  });

  it("appends newline-delimited JSON events", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);

    await store.appendEvent(session.id, { type: "turn.started", sequence: 1 });
    await store.appendEvent(session.id, {
      type: "turn.completed",
      sequence: 2,
    });

    const text = await readFile(
      join(
        projectRoot,
        ".kira",
        "sessions",
        session.id,
        "events.jsonl",
      ),
      "utf8",
    );
    const lines = text.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { type: "turn.started", sequence: 1 },
      { type: "turn.completed", sequence: 2 },
    ]);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("rejects traversal-like IDs before resolving storage paths", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    await expect(store.load("../outside")).rejects.toMatchObject({
      name: "SessionStoreError",
      operation: "validate session id",
    });
    await expect(
      store.appendEvent("/tmp/outside", { unsafe: true }),
    ).rejects.toBeInstanceOf(SessionStoreError);
  });

  it("rejects a task record for a session that does not exist", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);

    await expect(
      store.saveTask(randomUUID(), {
        id: randomUUID(),
        taskBrief: {
          title: "Task",
          goal: "Verify orphan rejection.",
          context: [], constraints: [], acceptanceCriteria: ["Rejected"],
          verificationCommands: [], riskLevel: "low",
        },
        status: "working",
        createdAt: "2026-07-27T00:00:00.000Z",
        updatedAt: "2026-07-27T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ name: "SessionStoreError", operation: "save task" });
  });

  it("requires pendingStatus only while a task is finalizing", async () => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);
    const task = {
      id: randomUUID(), taskBrief: { title: "Task", goal: "Validate state.", context: [], constraints: [], acceptanceCriteria: ["Valid"], verificationCommands: [], riskLevel: "low" as const },
      createdAt: "2026-07-27T00:00:00.000Z", updatedAt: "2026-07-27T00:00:00.000Z",
    };
    await expect(store.saveTask(session.id, { ...task, status: "finalizing" })).rejects.toMatchObject({ operation: "save task" });
    await expect(store.saveTask(session.id, { ...task, status: "completed", pendingStatus: "completed" })).rejects.toMatchObject({ operation: "save task" });
  });

  it.each(["working", "verifying"] as const)("marks an interrupted %s task failed before accepting a new turn", async (status) => {
    const projectRoot = await makeProjectRoot();
    const store = new SessionStore(projectRoot);
    const session = await store.create(projectRoot);
    const taskId = randomUUID();
    const task = {
      id: taskId,
      taskBrief: {
        title: "Task",
        goal: "Recover interrupted work.",
        context: [],
        constraints: [],
        acceptanceCriteria: ["Recovery is durable."],
        verificationCommands: [],
        riskLevel: "low" as const,
      },
      status: "working" as const,
      createdAt: "2026-07-27T00:00:00.000Z",
      updatedAt: "2026-07-27T00:00:00.000Z",
    };
    await store.save({ ...session, status, currentTaskId: taskId });
    await store.saveTask(session.id, task);

    const recovered = await store.reconcileTaskFinalizations(await store.load(session.id));
    const tasksDirectory = join(projectRoot, ".kira", "sessions", session.id, "tasks");
    const [taskFile] = await readdir(tasksDirectory);
    const savedTask = JSON.parse(await readFile(join(tasksDirectory, taskFile ?? ""), "utf8")) as Record<string, unknown>;

    expect(recovered).toMatchObject({ id: session.id, status: "failed" });
    expect(recovered.currentTaskId).toBeUndefined();
    expect(savedTask).toMatchObject({
      id: taskId,
      status: "failed",
      evidence: { interruptionReason: expect.stringContaining("interrupted") },
    });
  });
});
