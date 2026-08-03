import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicWrite } from "../lib/atomic-file.mjs";
import { CONTEXT_BUDGETS } from "../lib/session-context.mjs";
import { initializeState, resolveStateRoot } from "../lib/state.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-state-"));
  temporaryRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira state", () => {
  it("uses the explicit Kira state override", () => {
    expect(
      resolveStateRoot({ KIRA_STATE_HOME: "/tmp/kira-test" }, "/home/user"),
    ).toBe("/tmp/kira-test");
  });

  it("defaults to a .kira directory below the user home", () => {
    expect(resolveStateRoot({}, "/home/user")).toBe("/home/user/.kira");
  });

  it("creates initial state from templates", async () => {
    const stateRoot = path.join(await createTemporaryRoot(), "state");
    const result = await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });

    expect(result.created).toEqual([
      "identity.md",
      "rules.md",
      "projects.json",
    ]);
    expect(await readFile(path.join(stateRoot, "identity.md"), "utf8")).toContain(
      "长期工作伙伴",
    );
    expect(
      JSON.parse(await readFile(path.join(stateRoot, "projects.json"), "utf8")),
    ).toEqual({ version: 1, projects: {} });
  });

  it("never overwrites existing state", async () => {
    const stateRoot = path.join(await createTemporaryRoot(), "state");
    await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });
    await writeFile(path.join(stateRoot, "identity.md"), "my identity\n");

    const result = await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });

    expect(result.created).toEqual([]);
    expect(await readFile(path.join(stateRoot, "identity.md"), "utf8")).toBe(
      "my identity\n",
    );
  });

  it("atomically replaces an existing file", async () => {
    const directory = await createTemporaryRoot();
    const target = path.join(directory, "memory.md");
    await writeFile(target, "before\n");

    await atomicWrite(target, "after\n");

    expect(await readFile(target, "utf8")).toBe("after\n");
  });

  it("ships a concise natural voice contract", async () => {
    const identity = await readFile(
      path.resolve("templates", "identity.md"),
      "utf8",
    );

    expect(identity.length).toBeLessThanOrEqual(CONTEXT_BUDGETS.identity);
    for (const expected of [
      "直接回答当前问题",
      "不主动追加",
      "不是 X，而是 Y",
      "不硬凹口语",
      "命令、路径、参数",
      "正式文档保持正式",
    ]) {
      expect(identity).toContain(expected);
    }
  });
});
