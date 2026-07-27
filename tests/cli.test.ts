import { access } from "node:fs/promises";
import { join } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { createKiraRepl } from "../src/cli.js";

const roots: string[] = [];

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
});
