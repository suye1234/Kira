import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("package test scripts", () => {
  it("scopes Vitest discovery to the current repository tests", async () => {
    const packageJson = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );

    expect(packageJson.scripts.test).toBe("vitest run --dir tests");
    expect(packageJson.scripts["test:watch"]).toBe("vitest --dir tests");
  });
});
