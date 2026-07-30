import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enableCurrentProject,
  rememberForCurrentProject,
} from "../lib/actions.mjs";

const temporaryRoots = [];
const scriptPath = path.resolve(
  "skills/kira-project-memory/scripts/remember.mjs",
);

async function createRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-remember-"));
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

function runRemember({ cwd, stateRoot, fact }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, fact], {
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
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("remember project action", () => {
  it("rejects an unenabled project without creating project state", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");

    const result = await runRemember({
      cwd: repository,
      stateRoot,
      fact: "This project uses pnpm.",
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("not enabled");
    await expect(
      readFile(path.join(stateRoot, "projects.json"), "utf8"),
    ).resolves.toContain('"projects": {}');
    await expect(
      readFile(path.join(stateRoot, "projects"), "utf8"),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("records a normalized explicit user fact", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");
    const enabled = await enableCurrentProject({
      cwd: repository,
      stateRoot,
      now: new Date("2026-07-30T07:00:00.000Z"),
    });

    const result = await rememberForCurrentProject({
      cwd: repository,
      stateRoot,
      fact: "  This project\nuses   pnpm.  ",
      now: new Date("2026-07-30T08:00:00.000Z"),
    });

    expect(result).toMatchObject({
      fact: "This project uses pnpm.",
      message: "Kira remembered this project fact: This project uses pnpm.",
    });
    expect(result.filePath).toBe(
      path.join(
        stateRoot,
        "projects",
        enabled.project.id,
        "memories.md",
      ),
    );
    expect(await readFile(result.filePath, "utf8")).toBe(
      "# Project memories\n\n" +
        "- 2026-07-30T08:00:00.000Z [explicit-user] This project uses pnpm.\n",
    );
  });

  it("rejects an empty fact", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");
    await enableCurrentProject({ cwd: repository, stateRoot });

    await expect(
      rememberForCurrentProject({
        cwd: repository,
        stateRoot,
        fact: " \n ",
      }),
    ).rejects.toThrow("non-empty project memory");
  });

  it("preserves the memory file when the atomic write fails", async () => {
    const { root, repository } = await createRepository();
    const stateRoot = path.join(root, "state");
    const enabled = await enableCurrentProject({ cwd: repository, stateRoot });
    const filePath = path.join(
      stateRoot,
      "projects",
      enabled.project.id,
      "memories.md",
    );
    const before = await readFile(filePath, "utf8");

    await expect(
      rememberForCurrentProject({
        cwd: repository,
        stateRoot,
        fact: "This should not be stored.",
        writeMemory: async () => {
          throw new Error("simulated write failure");
        },
      }),
    ).rejects.toThrow("simulated write failure");
    expect(await readFile(filePath, "utf8")).toBe(before);
  });
});
