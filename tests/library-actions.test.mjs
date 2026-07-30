import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchLibraryAction } from "../lib/library-actions.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-actions-"));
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

describe("Kira library actions", () => {
  it("dispatches common create, show, list, update, and relate actions", async () => {
    const stateRoot = await createTemporaryRoot();
    const options = {
      stateRoot,
      now: () => new Date("2026-07-30T10:00:00.000Z"),
    };
    await dispatchLibraryAction(
      {
        action: "create",
        type: "learning",
        id: "branch-prefix",
        title: "Branch prefix",
        summary: "Use an accepted branch prefix",
        body: "## Lesson\n\nCheck the branch name.\n",
      },
      options,
    );
    await dispatchLibraryAction(
      {
        action: "create",
        type: "runbook",
        id: "create-branch",
        title: "Create a branch",
        summary: "Create an accepted branch",
      },
      options,
    );

    const related = await dispatchLibraryAction(
      {
        action: "relate",
        type: "runbook",
        id: "create-branch",
        reference: "learning:branch-prefix",
      },
      options,
    );
    const updated = await dispatchLibraryAction(
      {
        action: "update",
        type: "runbook",
        id: "create-branch",
        changes: { summary: "Updated branch process" },
      },
      options,
    );
    const shown = await dispatchLibraryAction(
      {
        action: "show",
        type: "runbook",
        id: "create-branch",
      },
      options,
    );
    const listed = await dispatchLibraryAction(
      { action: "list", type: "runbook" },
      options,
    );

    expect(related.metadata.related).toEqual(["learning:branch-prefix"]);
    expect(updated.metadata.summary).toBe("Updated branch process");
    expect(shown.metadata).toEqual(updated.metadata);
    expect(listed).toHaveLength(1);
  });

  it("dispatches Story, Capability, and Knowledge-specific actions", async () => {
    const root = await createTemporaryRoot();
    const stateRoot = path.join(root, "state");
    const sourcePath = path.join(root, "guide.md");
    await writeFile(sourcePath, "# Guide\n");
    const options = {
      stateRoot,
      now: () => new Date("2026-07-30T10:00:00.000Z"),
    };
    for (const record of [
      {
        type: "story",
        id: "build-kira",
        title: "Build Kira",
        summary: "Kira story",
      },
      {
        type: "capability",
        id: "operate-kira",
        title: "Operate Kira",
        summary: "Kira capability",
      },
      {
        type: "knowledge",
        id: "codex-plugins",
        title: "Codex plugins",
        summary: "Plugin guide",
      },
    ]) {
      await dispatchLibraryAction(
        { action: "create", ...record },
        options,
      );
    }

    const story = await dispatchLibraryAction(
      {
        action: "append-story",
        id: "build-kira",
        entry: "Framework created",
        milestone: true,
      },
      options,
    );
    const paused = await dispatchLibraryAction(
      {
        action: "transition-story",
        id: "build-kira",
        status: "paused",
        reason: "Waiting for feedback",
      },
      options,
    );
    const capability = await dispatchLibraryAction(
      {
        action: "transition-capability",
        id: "operate-kira",
        status: "practiced",
        reason: "Used in real work",
        evidence: ["story:build-kira"],
      },
      options,
    );
    const source = await dispatchLibraryAction(
      {
        action: "attach-knowledge-source",
        id: "codex-plugins",
        sourcePath,
        name: "official.md",
      },
      options,
    );

    expect(story.body).toContain("[milestone] Framework created");
    expect(paused.metadata.status).toBe("paused");
    expect(capability.metadata.status).toBe("practiced");
    expect(source.relativePath).toBe("sources/official.md");
  });

  it("rejects unknown actions and type-specific mismatches", async () => {
    const stateRoot = await createTemporaryRoot();

    await expect(
      dispatchLibraryAction({ action: "guess" }, { stateRoot }),
    ).rejects.toThrow('Unknown Kira library action "guess"');
    await expect(
      dispatchLibraryAction(
        {
          action: "append-story",
          type: "knowledge",
          id: "anything",
          entry: "Wrong type",
        },
        { stateRoot },
      ),
    ).rejects.toThrow("only accepts type story");
  });
});
