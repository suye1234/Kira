import { access, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLibraryStore } from "../lib/library-store.mjs";

const temporaryRoots = [];
const now = new Date("2026-07-30T10:00:00.000Z");

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-library-"));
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

describe("Kira library store", () => {
  it("creates each record type in its canonical bundle", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot, now: () => now });
    const cases = [
      ["knowledge", "codex-plugins", "knowledge/codex-plugins/KNOWLEDGE.md"],
      ["story", "build-kira", "stories/build-kira/STORY.md"],
      ["learning", "branch-prefix", "learnings/branch-prefix/LEARNING.md"],
      ["runbook", "install-kira", "runbooks/install-kira/RUNBOOK.md"],
      [
        "capability",
        "operate-kira",
        "capabilities/operate-kira/CAPABILITY.md",
      ],
    ];

    for (const [type, id, relativePath] of cases) {
      const created = await store.create({
        type,
        id,
        title: `${type} title`,
        summary: `${type} summary`,
        body: `# ${type}\n`,
      });

      expect(created.filePath).toBe(path.join(stateRoot, relativePath));
      expect(created.metadata).toMatchObject({
        version: 1,
        type,
        id,
        title: `${type} title`,
        summary: `${type} summary`,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
        related: [],
      });
      expect(await readFile(created.filePath, "utf8")).toContain(`# ${type}`);
    }

    expect((await store.show("story", "build-kira")).metadata.status).toBe(
      "active",
    );
    expect(
      (await store.show("capability", "operate-kira")).metadata.status,
    ).toBe("candidate");
  });

  it("rejects unsafe ids and duplicate records", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot, now: () => now });

    await expect(
      store.create({
        type: "knowledge",
        id: "../escape",
        title: "Unsafe",
        summary: "Unsafe",
      }),
    ).rejects.toThrow("lowercase letters");

    const input = {
      type: "knowledge",
      id: "codex-plugins",
      title: "Codex plugins",
      summary: "Plugin notes",
    };
    await store.create(input);
    await expect(store.create(input)).rejects.toThrow("already exists");
  });

  it("lists records from metadata and shows a full record", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot, now: () => now });
    await store.create({
      type: "learning",
      id: "second",
      title: "Second",
      summary: "B",
      body: "SECOND SECRET BODY\n",
    });
    await store.create({
      type: "learning",
      id: "first",
      title: "First",
      summary: "A",
      body: "FIRST SECRET BODY\n",
    });

    const listed = await store.list("learning");
    expect(listed.map((record) => record.id)).toEqual(["first", "second"]);
    expect(listed[0]).not.toHaveProperty("body");

    const shown = await store.show("learning", "first");
    expect(shown.body).toBe("FIRST SECRET BODY\n");
    expect(shown.filePath).toBe(
      path.join(stateRoot, "learnings", "first", "LEARNING.md"),
    );
  });

  it("updates mutable fields while preserving identity and creation time", async () => {
    const stateRoot = await createTemporaryRoot();
    let current = now;
    const store = createLibraryStore({
      stateRoot,
      now: () => current,
    });
    await store.create({
      type: "runbook",
      id: "install-kira",
      title: "Install",
      summary: "Old summary",
      body: "old body\n",
    });
    current = new Date("2026-07-31T10:00:00.000Z");

    const updated = await store.update("runbook", "install-kira", {
      title: "Install Kira",
      summary: "New summary",
      body: "new body\n",
      status: "archived",
    });

    expect(updated.metadata).toMatchObject({
      id: "install-kira",
      title: "Install Kira",
      summary: "New summary",
      status: "archived",
      created_at: now.toISOString(),
      updated_at: current.toISOString(),
    });
    expect(updated.body).toBe("new body\n");
  });

  it("creates optional directories only when another feature needs them", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot, now: () => now });
    const knowledge = await store.create({
      type: "knowledge",
      id: "source-free",
      title: "No source",
      summary: "No local source",
    });
    const runbook = await store.create({
      type: "runbook",
      id: "plain-runbook",
      title: "Plain",
      summary: "No supporting files",
    });

    expect(await readdir(path.dirname(knowledge.filePath))).toEqual([
      "KNOWLEDGE.md",
    ]);
    expect(await readdir(path.dirname(runbook.filePath))).toEqual([
      "RUNBOOK.md",
    ]);
  });

  it("keeps the original document when an update is invalid", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot, now: () => now });
    const created = await store.create({
      type: "knowledge",
      id: "stable",
      title: "Stable",
      summary: "Keep this",
      body: "original\n",
    });
    const before = await readFile(created.filePath, "utf8");

    await expect(
      store.update("knowledge", "stable", { status: "proven" }),
    ).rejects.toThrow("Unsupported knowledge status");
    expect(await readFile(created.filePath, "utf8")).toBe(before);
    await expect(access(path.join(stateRoot, "capabilities"))).rejects.toThrow();
  });
});
