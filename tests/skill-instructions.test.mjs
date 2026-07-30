import { readFile } from "node:fs/promises"
import { describe, expect, test } from "vitest"

const skills = [
  "skills/kira-enable/SKILL.md",
  "skills/kira-project-memory/SKILL.md",
]

describe("Kira skill script working directories", () => {
  test.each(skills)("%s keeps the user's project as the working directory", async (file) => {
    const instructions = await readFile(new URL(`../${file}`, import.meta.url), "utf8")

    expect(instructions).toContain("Keep the user's current project as the working directory")
    expect(instructions).not.toContain("from this skill's base directory")
  })
})
