import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const temporaryRoots = [];
const hookPath = path.resolve("hooks/scripts/session-start.mjs");

async function createRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-session-hook-"));
  temporaryRoots.push(root);
  const repository = path.join(root, "repository");
  await mkdir(repository);
  execFileSync("git", ["init", "--quiet", repository]);
  return { root, repository };
}

function runHook({ cwd, stateRoot, event = {} }) {
  const input = {
    session_id: "test-session",
    transcript_path: null,
    cwd,
    hook_event_name: "SessionStart",
    model: "test-model",
    permission_mode: "default",
    source: "startup",
    ...event,
  };

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hookPath], {
      cwd,
      env: {
        ...process.env,
        KIRA_STATE_HOME: stateRoot,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        code,
        stdout,
        stderr,
        output: stdout.trim() ? JSON.parse(stdout) : null,
      });
    });
    child.stdin.end(JSON.stringify(input));
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("SessionStart hook", () => {
  it("initializes state and returns bounded developer context", async () => {
    const { root, repository } = await createRepository();
    const result = await runHook({
      cwd: repository,
      stateRoot: path.join(root, "state"),
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.output).toMatchObject({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: expect.stringContaining("## Kira identity"),
      },
    });
    expect(
      result.output.hookSpecificOutput.additionalContext.length,
    ).toBeLessThanOrEqual(4000);
  });

  it("surfaces corrupt project state without dropping global context", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");
    await runHook({ cwd: repository, stateRoot });
    await writeFile(path.join(stateRoot, "projects.json"), "{ malformed");

    const result = await runHook({ cwd: repository, stateRoot });

    expect(result.code).toBe(0);
    expect(result.output.systemMessage).toContain(
      "Kira project memory was skipped",
    );
    expect(result.output.hookSpecificOutput.additionalContext).toContain(
      "## Kira identity",
    );
  });

  it("keeps Codex usable when the event is invalid", async () => {
    const { root, repository } = await createRepository();
    const result = await runHook({
      cwd: repository,
      stateRoot: path.join(root, "state"),
      event: { hook_event_name: "Unexpected" },
    });

    expect(result.code).toBe(0);
    expect(result.output.systemMessage).toContain(
      "Kira context was not loaded",
    );
    expect(result.output).not.toHaveProperty("hookSpecificOutput");
  });
});
