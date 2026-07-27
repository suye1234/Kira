import { access, chmod, mkdir, readFile, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createKiraRepl } from "../src/cli.js";

const roots: string[] = [];
const execFile = promisify(execFileCallback);

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("createKiraRepl", () => {
  it("fails before creating Kira state when Codex is unavailable", async () => {
    const projectPath = await mkdtemp(join(tmpdir(), "kira-cli-"));
    roots.push(projectPath);

    await expect(createKiraRepl({ projectPath, isCodexAvailable: async () => false }))
      .rejects.toThrow("Codex CLI is unavailable");
    await expect(access(join(projectPath, ".kira"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("uses an executable bin launcher correctly through a Unix-style symlink", async () => {
    const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
      bin: { kira: string };
    };
    expect(packageJson.bin.kira).toBe("./bin/kira.mjs");
    const launcher = new URL("../bin/kira.mjs", import.meta.url);
    expect((await readFile(launcher, "utf8")).startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect((await stat(launcher)).mode & 0o111).not.toBe(0);

    await execFile("npm", ["run", "build"], { cwd: new URL("..", import.meta.url).pathname });
    const root = await mkdtemp(join(tmpdir(), "kira-bin-"));
    roots.push(root);
    const fakePath = join(root, "path");
    await mkdir(fakePath);
    await symlink(process.execPath, join(fakePath, "node"));
    const installedBin = join(root, "kira");
    await symlink(launcher.pathname, installedBin);
    await chmod(installedBin, 0o755);

    await expect(execFile(installedBin, [], {
      cwd: root,
      env: { ...process.env, PATH: fakePath },
    })).rejects.toMatchObject({ stderr: expect.stringContaining("Codex CLI is unavailable") });
  });
});
