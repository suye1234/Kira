import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const temporaryRoots = [];
const scriptPath = path.resolve("skills/kira-enable/scripts/enable.mjs");

async function createRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-enable-"));
  temporaryRoots.push(root);
  const repository = path.join(root, "repository");
  await mkdir(repository);
  execFileSync("git", ["init", "--quiet", repository]);
  execFileSync("git", [
    "-C",
    repository,
    "remote",
    "add",
    "origin",
    "git@github.com:suye1234/example.git",
  ]);
  return { root, repository };
}

function runEnable({ cwd, stateRoot }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd,
      env: { ...process.env, KIRA_STATE_HOME: stateRoot },
      stdio: ["ignore", "pipe", "pipe"],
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
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("enable project action", () => {
  it("enables project state outside the repository and is idempotent", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");

    const first = await runEnable({ cwd: repository, stateRoot });
    const firstIndex = JSON.parse(
      await readFile(path.join(stateRoot, "projects.json"), "utf8"),
    );
    const second = await runEnable({ cwd: repository, stateRoot });
    const secondIndex = JSON.parse(
      await readFile(path.join(stateRoot, "projects.json"), "utf8"),
    );

    expect(first).toMatchObject({
      code: 0,
      stderr: "",
      stdout: expect.stringContaining("Start a new Codex session"),
    });
    expect(second.code).toBe(0);
    expect(Object.keys(firstIndex.projects)).toHaveLength(1);
    expect(secondIndex).toEqual(firstIndex);
    expect(
      execFileSync("git", ["-C", repository, "status", "--porcelain"], {
        encoding: "utf8",
      }),
    ).toBe("");

    const [projectId] = Object.keys(firstIndex.projects);
    expect(
      await readFile(
        path.join(stateRoot, "projects", projectId, "profile.md"),
        "utf8",
      ),
    ).toBe("# Project profile\n");
    expect(
      await readFile(
        path.join(stateRoot, "projects", projectId, "memories.md"),
        "utf8",
      ),
    ).toBe("# Project memories\n");
  });
});
