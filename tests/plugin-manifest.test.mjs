import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const readJson = (path) =>
  JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8"));

describe("Kira Codex plugin metadata", () => {
  it("declares the Kira plugin manifest", () => {
    const manifest = readJson(".codex-plugin/plugin.json");

    expect(manifest).toMatchObject({
      name: "kira",
      author: { name: "suye" },
      skills: "./skills/",
      interface: {
        defaultPrompt: [
          "为当前项目启用 Kira",
          "记住，这个项目使用 pnpm",
          "使用 Kira 保存一条长期工作资料",
        ],
      },
    });
    expect(manifest.version).toMatch(/^0\.1\.0(?:\+codex\.\d{14})?$/);
    expect(manifest.interface.longDescription).toContain("on-demand");
    expect(manifest).not.toHaveProperty("hooks");
  });

  it("publishes Kira in the local marketplace", () => {
    const marketplace = readJson(".agents/plugins/marketplace.json");

    expect(marketplace.name).toBe("kira-local");
    expect(marketplace.plugins).toEqual([
      {
        name: "kira",
        source: { source: "local", path: "./" },
        policy: {
          installation: "AVAILABLE",
          authentication: "ON_INSTALL",
        },
        category: "Productivity",
      },
    ]);
  });

  it("packages the project enablement skill", () => {
    expect(existsSync(resolve("skills/kira-enable/SKILL.md"))).toBe(true);
    expect(
      existsSync(resolve("skills/kira-enable/scripts/enable.mjs")),
    ).toBe(true);
  });

  it("packages the explicit project memory skill", () => {
    expect(
      existsSync(resolve("skills/kira-project-memory/SKILL.md")),
    ).toBe(true);
    expect(
      existsSync(
        resolve("skills/kira-project-memory/scripts/remember.mjs"),
      ),
    ).toBe(true);
  });
});
