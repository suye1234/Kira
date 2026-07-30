import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLibraryStore } from "../lib/library-store.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-capability-"));
  temporaryRoots.push(root);
  return root;
}

async function createCapabilityWithEvidence(store) {
  await store.create({
    type: "learning",
    id: "plugin-cache",
    title: "Plugin cache",
    summary: "Refresh the local plugin after changes",
  });
  await store.create({
    type: "story",
    id: "build-kira",
    title: "Build Kira",
    summary: "Kira development story",
  });
  return store.create({
    type: "capability",
    id: "operate-kira",
    title: "Operate Kira",
    summary: "Enable, use, and maintain Kira",
    body: "## Scope\n\nCodex-native Kira.\n",
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira Capability maturity", () => {
  it("starts candidate with an empty status history", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });

    const capability = await createCapabilityWithEvidence(store);

    expect(capability.metadata.status).toBe("candidate");
    expect(capability.body).toContain("## Status history\n");
  });

  it("records candidate, practiced, and proven transitions with evidence", async () => {
    const stateRoot = await createTemporaryRoot();
    let current = new Date("2026-07-30T10:00:00.000Z");
    const store = createLibraryStore({ stateRoot, now: () => current });
    await createCapabilityWithEvidence(store);

    await store.transitionCapability("operate-kira", "practiced", {
      reason: "在真实 Codex 会话中完成一次安装。",
      evidence: ["learning:plugin-cache"],
    });
    current = new Date("2026-07-31T10:00:00.000Z");
    const proven = await store.transitionCapability(
      "operate-kira",
      "proven",
      {
        reason: "MVP 已完成重复验证。",
        evidence: ["story:build-kira"],
      },
    );

    expect(proven.metadata.status).toBe("proven");
    expect(proven.metadata.related).toEqual([
      "learning:plugin-cache",
      "story:build-kira",
    ]);
    expect(proven.body).toContain(
      "- 2026-07-30T10:00:00.000Z candidate -> practiced — 在真实 Codex 会话中完成一次安装。 | evidence: learning:plugin-cache",
    );
    expect(proven.body).toContain(
      "- 2026-07-31T10:00:00.000Z practiced -> proven — MVP 已完成重复验证。 | evidence: story:build-kira",
    );
  });

  it.each(["candidate", "practiced", "proven"])(
    "can deprecate a %s capability",
    async (startingStatus) => {
      const stateRoot = await createTemporaryRoot();
      const store = createLibraryStore({ stateRoot });
      await createCapabilityWithEvidence(store);
      if (startingStatus === "practiced" || startingStatus === "proven") {
        await store.transitionCapability("operate-kira", "practiced", {
          reason: "Used once",
          evidence: ["story:build-kira"],
        });
      }
      if (startingStatus === "proven") {
        await store.transitionCapability("operate-kira", "proven", {
          reason: "Used repeatedly",
          evidence: ["story:build-kira"],
        });
      }

      const deprecated = await store.transitionCapability(
        "operate-kira",
        "deprecated",
        {
          reason: "A better method replaced it",
          evidence: ["story:build-kira"],
        },
      );

      expect(deprecated.metadata.status).toBe("deprecated");
    },
  );

  it("rejects skipped, backward, and post-deprecation transitions", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createCapabilityWithEvidence(store);

    await expect(
      store.transitionCapability("operate-kira", "proven", {
        reason: "Skip practiced",
        evidence: ["story:build-kira"],
      }),
    ).rejects.toThrow("cannot transition");
    await store.transitionCapability("operate-kira", "practiced", {
      reason: "Used once",
      evidence: ["story:build-kira"],
    });
    await expect(
      store.transitionCapability("operate-kira", "candidate", {
        reason: "Move backward",
        evidence: ["story:build-kira"],
      }),
    ).rejects.toThrow("cannot transition");
    await store.transitionCapability("operate-kira", "deprecated", {
      reason: "Retired",
      evidence: ["story:build-kira"],
    });
    await expect(
      store.transitionCapability("operate-kira", "proven", {
        reason: "Come back",
        evidence: ["story:build-kira"],
      }),
    ).rejects.toThrow("terminal");
  });

  it("requires a reason and valid evidence before changing status", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    const capability = await createCapabilityWithEvidence(store);

    await expect(
      store.transitionCapability("operate-kira", "practiced", {
        reason: " ",
        evidence: ["story:build-kira"],
      }),
    ).rejects.toThrow("non-empty reason");
    await expect(
      store.transitionCapability("operate-kira", "practiced", {
        reason: "No evidence",
        evidence: [],
      }),
    ).rejects.toThrow("at least one evidence");
    await expect(
      store.transitionCapability("operate-kira", "practiced", {
        reason: "Missing evidence",
        evidence: ["story:missing"],
      }),
    ).rejects.toThrow("does not exist");

    expect((await store.show("capability", "operate-kira")).metadata).toEqual(
      capability.metadata,
    );
  });

  it("preserves status history during body updates and blocks direct status edits", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createCapabilityWithEvidence(store);
    await store.transitionCapability("operate-kira", "practiced", {
      reason: "Used once",
      evidence: ["story:build-kira"],
    });

    const updated = await store.update("capability", "operate-kira", {
      body: "## Scope\n\nUpdated scope.\n\n## Status history\n\nFake.\n",
    });

    expect(updated.body).toContain("Updated scope.");
    expect(updated.body).toContain("candidate -> practiced");
    expect(updated.body).not.toContain("Fake.");
    await expect(
      store.update("capability", "operate-kira", { status: "proven" }),
    ).rejects.toThrow("transitionCapability");
  });
});
