import { describe, expect, it } from "vitest";
import { KIRA_VERSION } from "../src/version.js";

describe("KIRA_VERSION", () => {
  it("starts at the MVP version", () => {
    expect(KIRA_VERSION).toBe("0.0.1");
  });
});
