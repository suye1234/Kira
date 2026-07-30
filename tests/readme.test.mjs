import { readFile } from "node:fs/promises"
import { describe, expect, test } from "vitest"

describe("README", () => {
  test("documents the Codex-native Kira workflow", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8")

    for (const expected of [
      "codex plugin marketplace add",
      "/plugins",
      "/hooks",
      "为当前项目启用 Kira",
      "记住",
      "~/.kira",
      "信任后，再结束当前会话并启动一个全新的 Codex 会话",
    ]) {
      expect(readme, `README should include ${expected}`).toContain(expected)
    }

  })

  test("does not present the retired standalone runtime as active behavior", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8")

    for (const retiredTerm of ["npx kira", "Kira >", "Reasoner", "Worker"]) {
      expect(readme, `README should not include ${retiredTerm}`).not.toContain(retiredTerm)
    }
  })

  test("documents the on-demand long-term memory framework", async () => {
    const readme = await readFile(new URL("../README.md", import.meta.url), "utf8")

    for (const expected of [
      "Knowledge",
      "Story",
      "Learning",
      "Runbook",
      "Capability",
      "$kira-knowledge",
      "$kira-story",
      "$kira-learning",
      "$kira-runbook",
      "$kira-capability",
      "~/.kira/knowledge",
      "按需",
    ]) {
      expect(readme, `README should include ${expected}`).toContain(expected)
    }
  })
})
