import { describe, expect, it } from "vitest";
import { checkShellCommand } from "../lib/policy.mjs";

describe("Kira shell policy", () => {
  it.each([
    "gh pr merge 123",
    "gh   pr   merge 123 --squash",
    "cd /tmp && gh pr merge 123",
    "git status; gh pr merge 123",
    "git status\ngh pr merge 123",
    "command gh pr merge 123",
  ])("blocks direct pull request merge command: %s", (command) => {
    expect(checkShellCommand(command)).toEqual({
      allowed: false,
      rule: "no-direct-pr-merge",
      reason:
        "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
    });
  });

  it.each([
    "gh pr view 123",
    "gh pr list",
    "git merge feature",
    'echo "gh pr merge"',
    "printf '%s' 'gh pr merge'",
    'echo "safe; gh pr merge"',
  ])("allows a non-matching command: %s", (command) => {
    expect(checkShellCommand(command)).toEqual({ allowed: true });
  });

  it("allows non-string tool input", () => {
    expect(checkShellCommand(undefined)).toEqual({ allowed: true });
  });
});
