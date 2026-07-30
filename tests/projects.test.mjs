import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createProjectIdentity,
  normalizeRemote,
} from "../lib/project-identity.mjs";
import {
  enableProject,
  findEnabledProject,
  readProjectIndex,
} from "../lib/projects.mjs";
import { initializeState } from "../lib/state.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-projects-"));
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

describe("project identity", () => {
  it("normalizes SSH and HTTPS GitHub remotes to the same key", () => {
    expect(normalizeRemote("git@github.com:suye1234/Kira.git")).toBe(
      "github.com/suye1234/Kira",
    );
    expect(normalizeRemote("https://github.com/suye1234/Kira.git")).toBe(
      "github.com/suye1234/Kira",
    );
  });

  it("maps clones with the same remote to one project", () => {
    const first = createProjectIdentity({
      gitRoot: "/tmp/first",
      remote: "git@github.com:suye1234/Kira.git",
    });
    const second = createProjectIdentity({
      gitRoot: "/tmp/second",
      remote: "https://github.com/suye1234/Kira.git",
    });

    expect(first.id).toBe(second.id);
    expect(first.key).toBe(second.key);
    expect(first.gitRoot).not.toBe(second.gitRoot);
  });

  it("uses the absolute Git root when no remote exists", () => {
    const identity = createProjectIdentity({
      gitRoot: "./relative-project",
      remote: null,
    });

    expect(identity.key).toBe(`path:${path.resolve("./relative-project")}`);
    expect(identity.remote).toBeNull();
  });
});

describe("enabled projects", () => {
  it("creates project state only when enableProject is called", async () => {
    const stateRoot = path.join(await createTemporaryRoot(), "state");
    await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });
    const identity = createProjectIdentity({
      gitRoot: "/tmp/first",
      remote: "git@github.com:suye1234/Kira.git",
    });

    expect(
      findEnabledProject(await readProjectIndex(stateRoot), identity),
    ).toBeNull();

    const enabled = await enableProject({
      stateRoot,
      identity,
      now: new Date("2026-07-30T08:00:00.000Z"),
    });

    expect(enabled).toMatchObject({
      id: identity.id,
      key: identity.key,
      remote: "github.com/suye1234/Kira",
      roots: [path.resolve("/tmp/first")],
      enabledAt: "2026-07-30T08:00:00.000Z",
    });
    expect(
      await readFile(
        path.join(stateRoot, "projects", identity.id, "profile.md"),
        "utf8",
      ),
    ).toBe("# Project profile\n");
    expect(
      await readFile(
        path.join(stateRoot, "projects", identity.id, "memories.md"),
        "utf8",
      ),
    ).toBe("# Project memories\n");
  });

  it("preserves enablement time and adds a new clone root", async () => {
    const stateRoot = path.join(await createTemporaryRoot(), "state");
    await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });
    const first = createProjectIdentity({
      gitRoot: "/tmp/first",
      remote: "git@github.com:suye1234/Kira.git",
    });
    const second = createProjectIdentity({
      gitRoot: "/tmp/second",
      remote: "https://github.com/suye1234/Kira.git",
    });
    await enableProject({
      stateRoot,
      identity: first,
      now: new Date("2026-07-30T08:00:00.000Z"),
    });

    const enabledAgain = await enableProject({
      stateRoot,
      identity: second,
      now: new Date("2026-07-31T08:00:00.000Z"),
    });

    expect(enabledAgain.enabledAt).toBe("2026-07-30T08:00:00.000Z");
    expect(enabledAgain.roots).toEqual([
      path.resolve("/tmp/first"),
      path.resolve("/tmp/second"),
    ]);
  });

  it("does not overwrite a malformed project index", async () => {
    const stateRoot = path.join(await createTemporaryRoot(), "state");
    await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    });
    const indexPath = path.join(stateRoot, "projects.json");
    await writeFile(indexPath, "{ malformed");
    const identity = createProjectIdentity({
      gitRoot: "/tmp/first",
      remote: null,
    });

    await expect(enableProject({ stateRoot, identity })).rejects.toThrow(
      /projects\.json/,
    );
    expect(await readFile(indexPath, "utf8")).toBe("{ malformed");
  });
});
