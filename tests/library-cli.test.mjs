import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const temporaryRoots = [];
const scriptPath = path.resolve("scripts/kira-library.mjs");

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-library-cli-"));
  temporaryRoots.push(root);
  return root;
}

function runCli({ stateRoot, input }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      env: { ...process.env, KIRA_STATE_HOME: stateRoot },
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
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira library CLI", () => {
  it("reads one JSON request from stdin and writes a JSON result", async () => {
    const stateRoot = await createTemporaryRoot();

    const created = await runCli({
      stateRoot,
      input: JSON.stringify({
        action: "create",
        type: "learning",
        id: "branch-prefix",
        title: "Branch prefix",
        summary: "Use accepted prefixes",
      }),
    });
    const listed = await runCli({
      stateRoot,
      input: JSON.stringify({ action: "list", type: "learning" }),
    });

    expect(created.code).toBe(0);
    expect(JSON.parse(created.stdout)).toMatchObject({
      ok: true,
      result: { metadata: { id: "branch-prefix" } },
    });
    expect(created.stderr).toBe("");
    expect(JSON.parse(listed.stdout)).toMatchObject({
      ok: true,
      result: [{ id: "branch-prefix" }],
    });
  });

  it("returns an actionable JSON error without polluting stdout", async () => {
    const stateRoot = await createTemporaryRoot();

    const result = await runCli({
      stateRoot,
      input: JSON.stringify({
        action: "show",
        type: "story",
        id: "missing",
      }),
    });

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toEqual({
      ok: false,
      error: "story:missing does not exist",
    });
  });
});
