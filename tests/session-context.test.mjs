import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProjectIdentity } from "../lib/project-identity.mjs";
import { enableProject } from "../lib/projects.mjs";
import {
  buildSessionContext,
  CONTEXT_BUDGETS,
} from "../lib/session-context.mjs";
import { initializeState } from "../lib/state.mjs";

const temporaryRoots = [];

async function createState() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-context-"));
  temporaryRoots.push(root);
  const stateRoot = path.join(root, "state");
  await initializeState({
    stateRoot,
    templateRoot: path.resolve("templates"),
  });
  return stateRoot;
}

function projectIdentity() {
  return createProjectIdentity({
    gitRoot: "/tmp/project",
    remote: "git@github.com:suye1234/Kira.git",
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira session context", () => {
  it("loads global identity and rules without enabling project memory", async () => {
    const stateRoot = await createState();

    const result = await buildSessionContext({
      stateRoot,
      identity: projectIdentity(),
    });

    expect(result.context).toContain("## Kira identity");
    expect(result.context).toContain("## Personal rules");
    expect(result.context).not.toContain("## Enabled project memory");
    expect(result.projectEnabled).toBe(false);
    expect(result.warnings).toEqual([]);
  });

  it("loads profile and memories for an enabled project", async () => {
    const stateRoot = await createState();
    const identity = projectIdentity();
    await enableProject({ stateRoot, identity });
    const projectDirectory = path.join(stateRoot, "projects", identity.id);
    await writeFile(
      path.join(projectDirectory, "profile.md"),
      "# Project profile\nKira is a Codex plugin.\n",
    );
    await writeFile(
      path.join(projectDirectory, "memories.md"),
      "# Project memories\nThis project uses pnpm.\n",
    );

    const result = await buildSessionContext({ stateRoot, identity });

    expect(result.context).toContain("## Enabled project memory");
    expect(result.context).toContain("This project uses pnpm.");
    expect(result.projectEnabled).toBe(true);
  });

  it("skips project context and warns when the index is malformed", async () => {
    const stateRoot = await createState();
    await writeFile(path.join(stateRoot, "projects.json"), "{ malformed");

    const result = await buildSessionContext({
      stateRoot,
      identity: projectIdentity(),
    });

    expect(result.context).toContain("## Kira identity");
    expect(result.context).not.toContain("## Enabled project memory");
    expect(result.warnings).toEqual([
      expect.stringContaining("project memory was skipped"),
    ]);
  });

  it("warns instead of pretending a missing identity was loaded", async () => {
    const stateRoot = await createState();
    await unlink(path.join(stateRoot, "identity.md"));

    const result = await buildSessionContext({
      stateRoot,
      identity: projectIdentity(),
    });

    expect(result.context).not.toContain("## Kira identity");
    expect(result.warnings).toEqual([
      expect.stringContaining("Kira identity was not loaded"),
    ]);
  });

  it("caps the complete context and marks truncation", async () => {
    const stateRoot = await createState();
    const identity = projectIdentity();
    await enableProject({ stateRoot, identity });
    await writeFile(path.join(stateRoot, "identity.md"), "I".repeat(5000));
    await writeFile(path.join(stateRoot, "rules.md"), "R".repeat(5000));
    const memoriesPath = path.join(
      stateRoot,
      "projects",
      identity.id,
      "memories.md",
    );
    await writeFile(memoriesPath, `# Project memories\n${"M".repeat(5000)}`);

    const result = await buildSessionContext({ stateRoot, identity });

    expect(result.context.length).toBeLessThanOrEqual(CONTEXT_BUDGETS.total);
    expect(result.context).toContain("Content truncated by Kira context budget");
    expect(await readFile(memoriesPath, "utf8")).toContain("M".repeat(100));
  });

  it("never loads the on-demand library into SessionStart context", async () => {
    const stateRoot = await createState();
    const marker = "ON_DEMAND_LIBRARY_SECRET_MARKER";
    const records = [
      ["knowledge", "one", "KNOWLEDGE.md"],
      ["stories", "one", "STORY.md"],
      ["learnings", "one", "LEARNING.md"],
      ["runbooks", "one", "RUNBOOK.md"],
      ["capabilities", "one", "CAPABILITY.md"],
    ];
    for (const [directory, id, filename] of records) {
      const bundle = path.join(stateRoot, directory, id);
      await mkdir(bundle, { recursive: true });
      await writeFile(path.join(bundle, filename), marker);
    }

    const result = await buildSessionContext({
      stateRoot,
      identity: projectIdentity(),
    });

    expect(result.context).not.toContain(marker);
    expect(result.context).not.toContain("KNOWLEDGE.md");
    expect(result.context).not.toContain("CAPABILITY.md");
  });

  it("loads the complete default natural voice contract without truncation", async () => {
    const stateRoot = await createState();

    const result = await buildSessionContext({
      stateRoot,
      identity: projectIdentity(),
    });

    expect(result.context).toContain("直接回答当前问题");
    expect(result.context).toContain("正式文档保持正式");
    expect(result.context).not.toContain(
      "Content truncated by Kira context budget",
    );
  });
});
