import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

async function readSkill(name) {
  return readFile(path.join("skills", name, "SKILL.md"), "utf8");
}

function expectSharedLibraryProtocol(content, type) {
  expect(content).toContain("scripts/kira-library.mjs");
  expect(content).toContain("JSON");
  expect(content).toContain("stdin");
  expect(content).toContain(`"type":"${type}"`);
  expect(content).toMatch(/saved path|filePath/i);
  expect(content).toMatch(/do not (invent|infer)/i);
}

describe("Kira library skill instructions", () => {
  it("gives kira-knowledge explicit triggers and the safe shared protocol", async () => {
    const content = await readSkill("kira-knowledge");

    expect(content).toMatch(
      /description: Use when the user explicitly asks Kira to (save|create|manage)/,
    );
    expect(content).toContain("attach-knowledge-source");
    expectSharedLibraryProtocol(content, "knowledge");
  });

  it("keeps kira-story milestones and status changes explicit", async () => {
    const content = await readSkill("kira-story");

    expect(content).toMatch(
      /description: Use when the user explicitly asks Kira to (create|record|update)/,
    );
    expect(content).toContain("append-story");
    expect(content).toContain("transition-story");
    expect(content).toMatch(/reason/i);
    expectSharedLibraryProtocol(content, "story");
  });

  it("stores kira-learning only as an explicit work lesson", async () => {
    const content = await readSkill("kira-learning");

    expect(content).toMatch(
      /description: Use when the user explicitly asks Kira to (save|record|create)/,
    );
    expect(content).toMatch(/lesson|pitfall/i);
    expect(content).toMatch(/what happened|avoid/i);
    expectSharedLibraryProtocol(content, "learning");
  });

  it("makes kira-runbook capture prerequisites, steps, and verification", async () => {
    const content = await readSkill("kira-runbook");

    expect(content).toMatch(
      /description: Use when the user explicitly asks Kira to (save|create|update)/,
    );
    expect(content).toMatch(/prerequisite/i);
    expect(content).toMatch(/steps/i);
    expect(content).toMatch(/verification/i);
    expectSharedLibraryProtocol(content, "runbook");
  });

  it("requires evidence for kira-capability maturity changes", async () => {
    const content = await readSkill("kira-capability");

    expect(content).toMatch(
      /description: Use when the user explicitly asks Kira to (create|update|record)/,
    );
    expect(content).toContain("transition-capability");
    expect(content).toContain(
      "candidate -> practiced -> proven -> deprecated",
    );
    expect(content).toMatch(/evidence/i);
    expect(content).toMatch(/reason/i);
    expectSharedLibraryProtocol(content, "capability");
  });
});
