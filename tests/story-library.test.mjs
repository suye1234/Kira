import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLibraryStore } from "../lib/library-store.mjs";

const temporaryRoots = [];

async function createTemporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-story-"));
  temporaryRoots.push(root);
  return root;
}

async function createStory(store) {
  return store.create({
    type: "story",
    id: "build-kira",
    title: "Build Kira",
    summary: "Build a long-term working partner",
    body: "## Current state\n\nThe framework is being built.\n",
  });
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Kira Story history", () => {
  it("starts active with an empty timeline", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });

    const story = await createStory(store);

    expect(story.metadata.status).toBe("active");
    expect(story.body).toContain("## Timeline\n");
  });

  it("appends normal updates and milestones in order", async () => {
    const stateRoot = await createTemporaryRoot();
    let current = new Date("2026-07-30T10:00:00.000Z");
    const store = createLibraryStore({ stateRoot, now: () => current });
    await createStory(store);

    await store.appendStoryEntry("build-kira", {
      entry: "完成文件存储。",
    });
    current = new Date("2026-07-31T10:00:00.000Z");
    const story = await store.appendStoryEntry("build-kira", {
      entry: "MVP 验证通过。",
      milestone: true,
    });

    expect(story.body).toContain(
      "- 2026-07-30T10:00:00.000Z [update] 完成文件存储。",
    );
    expect(story.body).toContain(
      "- 2026-07-31T10:00:00.000Z [milestone] MVP 验证通过。",
    );
    expect(story.body.indexOf("[update]")).toBeLessThan(
      story.body.indexOf("[milestone]"),
    );
  });

  it("preserves timeline entries when mutable body content changes", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createStory(store);
    await store.appendStoryEntry("build-kira", {
      entry: "Keep this history.",
    });

    const story = await store.update("story", "build-kira", {
      summary: "Updated summary",
      body: "## Current state\n\nNew current state.\n\n## Timeline\n\nFake rewrite.\n",
    });

    expect(story.body).toContain("New current state.");
    expect(story.body).toContain("Keep this history.");
    expect(story.body).not.toContain("Fake rewrite.");
  });

  it("records valid status transitions with their reason", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({
      stateRoot,
      now: () => new Date("2026-07-30T10:00:00.000Z"),
    });
    await createStory(store);

    const paused = await store.transitionStory(
      "build-kira",
      "paused",
      "等待下一轮设计确认。",
    );
    const active = await store.transitionStory(
      "build-kira",
      "active",
      "设计已经确认。",
    );
    const completed = await store.transitionStory(
      "build-kira",
      "completed",
      "框架验收通过。",
    );

    expect(paused.metadata.status).toBe("paused");
    expect(active.metadata.status).toBe("active");
    expect(completed.metadata.status).toBe("completed");
    expect(completed.body).toContain(
      "[status] active -> paused — 等待下一轮设计确认。",
    );
    expect(completed.body).toContain(
      "[status] paused -> active — 设计已经确认。",
    );
    expect(completed.body).toContain(
      "[status] active -> completed — 框架验收通过。",
    );
  });

  it("rejects invalid transitions and generic status edits", async () => {
    const stateRoot = await createTemporaryRoot();
    const store = createLibraryStore({ stateRoot });
    await createStory(store);

    await expect(
      store.update("story", "build-kira", { status: "completed" }),
    ).rejects.toThrow("transitionStory");
    await expect(
      store.transitionStory("build-kira", "active", "No change"),
    ).rejects.toThrow("cannot transition");
    await store.transitionStory("build-kira", "abandoned", "停止这个方向。");
    await expect(
      store.transitionStory("build-kira", "active", "重新开始"),
    ).rejects.toThrow("terminal");
    await expect(
      store.transitionStory("build-kira", "completed", " "),
    ).rejects.toThrow("non-empty reason");
  });
});
