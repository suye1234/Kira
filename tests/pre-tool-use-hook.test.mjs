import { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const hookPath = path.resolve("hooks/scripts/pre-tool-use.mjs");

function runHook(event) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hookPath], {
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
    child.stdin.end(JSON.stringify(event));
  });
}

function eventFor(command, overrides = {}) {
  return {
    session_id: "test-session",
    transcript_path: null,
    cwd: "/tmp/project",
    hook_event_name: "PreToolUse",
    model: "test-model",
    permission_mode: "default",
    turn_id: "turn-1",
    tool_name: "Bash",
    tool_use_id: "tool-1",
    tool_input: { command },
    ...overrides,
  };
}

describe("PreToolUse hook", () => {
  it("returns the current Codex denial shape for gh pr merge", async () => {
    const result = await runHook(eventFor("gh pr merge 123"));

    expect(result).toEqual({
      code: 0,
      stdout: `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
        },
      })}\n`,
      stderr: "",
      output: {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
        },
      },
    });
  });

  it("returns no output for an allowed command", async () => {
    const result = await runHook(eventFor("gh pr view 123"));

    expect(result).toMatchObject({
      code: 0,
      stdout: "",
      stderr: "",
      output: null,
    });
  });

  it("ignores non-Bash tools", async () => {
    const result = await runHook(
      eventFor("gh pr merge 123", { tool_name: "apply_patch" }),
    );

    expect(result).toMatchObject({ code: 0, stdout: "", output: null });
  });
});
