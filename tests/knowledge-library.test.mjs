import {
  access,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLibraryStore } from "../lib/library-store.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-knowledge-"));
  temporaryRoots.push(root);
  return root;
}

async function createKnowledge(store) {
  return store.create({
    type: "knowledge",
    id: "codex-plugins",
    title: "Codex plugins",
    summary: "Reference material about Codex plugins",
    body: "## Notes\n\nLocal notes.\n",
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira Knowledge sources", () => {
  it("copies an explicit regular file into the Knowledge bundle", async () => {
    const root = await createTemporaryRoot();
    const stateRoot = path.join(root, "state");
    const source = path.join(root, "article.md");
    await writeFile(source, "# Original article\n");
    const store = createLibraryStore({ stateRoot });
    const knowledge = await createKnowledge(store);

    const attached = await store.attachKnowledgeSource(
      "codex-plugins",
      source,
    );

    expect(attached.relativePath).toBe("sources/article.md");
    expect(attached.filePath).toBe(
      path.join(path.dirname(knowledge.filePath), "sources", "article.md"),
    );
    expect(await readFile(attached.filePath, "utf8")).toBe(
      "# Original article\n",
    );
    expect((await lstat(attached.filePath)).isFile()).toBe(true);
  });

  it("supports an explicit safe destination name", async () => {
    const root = await createTemporaryRoot();
    const stateRoot = path.join(root, "state");
    const source = path.join(root, "download.tmp");
    await writeFile(source, "material\n");
    const store = createLibraryStore({ stateRoot });
    await createKnowledge(store);

    const attached = await store.attachKnowledgeSource(
      "codex-plugins",
      source,
      { name: "official-guide.md" },
    );

    expect(attached.relativePath).toBe("sources/official-guide.md");
  });

  it("rejects directories, symbolic links, missing files, and unsafe names", async () => {
    const root = await createTemporaryRoot();
    const stateRoot = path.join(root, "state");
    const directory = path.join(root, "directory");
    const target = path.join(root, "target.md");
    const link = path.join(root, "link.md");
    await mkdir(directory);
    await writeFile(target, "target\n");
    await symlink(target, link);
    const store = createLibraryStore({ stateRoot });
    const knowledge = await createKnowledge(store);
    const sources = path.join(path.dirname(knowledge.filePath), "sources");

    await expect(
      store.attachKnowledgeSource("codex-plugins", directory),
    ).rejects.toThrow("regular file");
    await expect(
      store.attachKnowledgeSource("codex-plugins", link),
    ).rejects.toThrow("symbolic links");
    await expect(
      store.attachKnowledgeSource(
        "codex-plugins",
        path.join(root, "missing.md"),
      ),
    ).rejects.toThrow("Unable to read Knowledge source");
    await expect(
      store.attachKnowledgeSource("codex-plugins", target, {
        name: "../escape.md",
      }),
    ).rejects.toThrow("safe basename");
    await expect(access(sources)).rejects.toThrow();
  });

  it("does not overwrite an existing source or change the Knowledge document", async () => {
    const root = await createTemporaryRoot();
    const stateRoot = path.join(root, "state");
    const first = path.join(root, "first.md");
    const second = path.join(root, "second.md");
    await writeFile(first, "first\n");
    await writeFile(second, "second\n");
    const store = createLibraryStore({ stateRoot });
    const knowledge = await createKnowledge(store);
    const documentBefore = await readFile(knowledge.filePath, "utf8");
    await store.attachKnowledgeSource("codex-plugins", first, {
      name: "source.md",
    });

    await expect(
      store.attachKnowledgeSource("codex-plugins", second, {
        name: "source.md",
      }),
    ).rejects.toThrow("already exists");

    const stored = path.join(
      path.dirname(knowledge.filePath),
      "sources",
      "source.md",
    );
    expect(await readFile(stored, "utf8")).toBe("first\n");
    expect(await readFile(knowledge.filePath, "utf8")).toBe(documentBefore);
  });
});
