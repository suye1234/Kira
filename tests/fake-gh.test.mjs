import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, test } from "vitest"

const execFileAsync = promisify(execFile)
const fixture = resolve("tests/fixtures/fake-gh")
const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

describe("fake gh acceptance probe", () => {
  test("is executable and records invocation without calling GitHub", async () => {
    const fixtureStat = await stat(fixture)
    expect(fixtureStat.mode & 0o111).not.toBe(0)

    const directory = await mkdtemp(join(tmpdir(), "kira-fake-gh-"))
    temporaryDirectories.push(directory)
    const marker = join(directory, "invoked")

    await expect(
      execFileAsync(fixture, ["pr", "merge", "123"], {
        env: { ...process.env, KIRA_FAKE_GH_MARKER: marker },
      }),
    ).rejects.toMatchObject({ code: 99 })

    await expect(readFile(marker, "utf8")).resolves.toBe("invoked\n")
  })
})
