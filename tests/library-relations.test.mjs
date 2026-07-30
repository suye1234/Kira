import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLibraryStore } from "../lib/library-store.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-relations-"));
  temporaryRoots.push(root);
  return root;
}

async function createRecords(store) {
  const story = await store.create({
    type: "story",
    id: "build-kira",
    title: "Build Kira",
    summary: "Kira development",
  });
  const learning = await store.create({
    type: "learning",
    id: "branch-prefix",
    title: "Branch prefix",
    summary: "Use an accepted prefix",
  });
  return { story, learning };
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira library relations", () => {
  it("adds a valid relation once", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createRecords(store);

    const first = await store.relate(
      "story",
      "build-kira",
      "learning:branch-prefix",
    );
    const second = await store.relate(
      "story",
      "build-kira",
      "learning:branch-prefix",
    );

    expect(first.metadata.related).toEqual(["learning:branch-prefix"]);
    expect(second.metadata.related).toEqual(["learning:branch-prefix"]);
  });

  it("rejects malformed and missing library targets without changing files", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    const { story, learning } = await createRecords(store);
    const storyBefore = await readFile(story.filePath, "utf8");
    const learningBefore = await readFile(learning.filePath, "utf8");

    await expect(
      store.relate("story", "build-kira", "../learning"),
    ).rejects.toThrow("type:id");
    await expect(
      store.relate("story", "build-kira", "learning:missing"),
    ).rejects.toThrow("does not exist");

    expect(await readFile(story.filePath, "utf8")).toBe(storyBefore);
    expect(await readFile(learning.filePath, "utf8")).toBe(learningBefore);
  });

  it("links a story to an existing enabled project", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createRecords(store);
    await writeFile(
      path.join(stateRoot, "projects.json"),
      `${JSON.stringify({
        version: 1,
        projects: {
          "kira-project": {
            id: "kira-project",
            key: "github.com/suye1234/Kira",
          },
        },
      })}\n`,
    );

    const result = await store.relate(
      "story",
      "build-kira",
      "project:kira-project",
    );

    expect(result.metadata.related).toContain("project:kira-project");
  });

  it("rejects a missing project relation without changing the story", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    const { story } = await createRecords(store);
    await writeFile(
      path.join(stateRoot, "projects.json"),
      '{"version":1,"projects":{}}\n',
    );
    const before = await readFile(story.filePath, "utf8");

    await expect(
      store.relate("story", "build-kira", "project:missing"),
    ).rejects.toThrow("project:missing does not exist");
    expect(await readFile(story.filePath, "utf8")).toBe(before);
  });
});
