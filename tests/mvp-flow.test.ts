import { chmod, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { CodexClient } from "../src/codex/client.js";
import { CodexReasoner } from "../src/codex/codex-reasoner.js";
import { CodexWorker } from "../src/codex/codex-worker.js";
import { WorkspaceInspector } from "../src/git/workspace-inspector.js";
import { KiraRuntime } from "../src/runtime.js";
import { SessionStore } from "../src/session-store.js";

const execFile = promisify(execFileCallback);
const roots: string[] = [];
const fakeCodexPath = fileURLToPath(
  new URL("./fixtures/fake-codex-self-host.mjs", import.meta.url),
);

async function git(cwd: string, ...args: string[]): Promise<void> {
  await execFile("git", args, { cwd });
}

async function makeProject(): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), "kira-mvp-flow-"));
  roots.push(project);
  await git(project, "init");
  await git(project, "config", "user.email", "kira-test@example.test");
  await git(project, "config", "user.name", "Kira Test");
  return project;
}

beforeAll(async () => {
  await chmod(fakeCodexPath, 0o755);
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("Kira self-hosting MVP flow", () => {
  it("delegates /status through isolated Codex roles, records the session, and verifies actual Git evidence", async () => {
    const project = await makeProject();
    const logDirectory = await mkdtemp(join(tmpdir(), "kira-fake-codex-log-"));
    roots.push(logDirectory);
    const invocationLog = join(logDirectory, "fake-codex.jsonl");
    const client = new CodexClient({
      executable: fakeCodexPath,
      env: { ...process.env, FAKE_CODEX_LOG: invocationLog },
    });
    const reasoner = new CodexReasoner({ client, projectRoot: project });
    const worker = new CodexWorker({ client, projectRoot: project });
    const store = new SessionStore(project);
    const runtime = new KiraRuntime({
      projectPath: project,
      sessionStore: store,
      createWorkspaceInspector: (cwd) => new WorkspaceInspector(cwd),
      reasoner,
      worker,
    });

    const result = await runtime.handleUserMessage("Please add /status to Kira.");
    const saved = await store.load(result.sessionId);
    const current = await store.loadCurrent();
    const taskFiles = await readdir(
      join(project, ".kira", "sessions", result.sessionId, "tasks"),
    );
    const recordedTask = JSON.parse(
      await readFile(
        join(project, ".kira", "sessions", result.sessionId, "tasks", taskFiles[0] ?? ""),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const invocations = (await readFile(invocationLog, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { args: string[]; stdin: string });

    expect(result).toMatchObject({
      outcome: "completed",
      response: "I added /status and verified the workspace diff.",
      changedPaths: ["src/status-command.ts"],
    });
    await expect(readFile(join(project, "src", "status-command.ts"), "utf8")).resolves.toContain(
      "'/status'",
    );
    expect(reasoner.threadId).toBe("reasoner-thread");
    expect(worker.threadId).toBe("worker-thread");
    expect(reasoner.threadId).not.toBe(worker.threadId);
    expect(saved).toMatchObject({
      id: result.sessionId,
      reasonerThreadId: "reasoner-thread",
      status: "idle",
    });
    expect(current.id).toBe(result.sessionId);
    expect(saved.currentTaskId).toBeUndefined();
    expect(taskFiles).toHaveLength(1);
    expect(recordedTask).toMatchObject({
      taskBrief: { title: "Add /status command" },
      status: "completed",
      evidence: {
        changedPaths: ["src/status-command.ts"],
        diffCheckPassed: true,
        workerStatus: "completed",
        verification: [{ command: "git diff --check", passed: true }],
      },
    });
    expect(recordedTask.id).toEqual(expect.any(String));
    expect(saved.turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "Please add /status to Kira."],
      ["kira", "I added /status and verified the workspace diff."],
    ]);

    expect(invocations).toHaveLength(3);
    expect(invocations[0]?.args).toContain("read-only");
    expect(invocations[1]?.args).toContain("workspace-write");
    expect(invocations[2]?.args).toContain("resume");
    expect(invocations.every(({ args }) => !args.join(" ").match(/danger|bypass/i))).toBe(true);
  });
});
