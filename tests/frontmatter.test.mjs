import { describe, expect, it } from "vitest";
import {
  parseDocument,
  parseMetadata,
  serializeDocument,
} from "../lib/frontmatter.mjs";

const metadata = {
  version: 1,
  type: "capability",
  id: "operate-kira",
  title: "使用和维护 Kira",
  status: "candidate",
  summary: "在 Codex 中启用、使用和维护 Kira。",
  created_at: "2026-07-30T10:00:00.000Z",
  updated_at: "2026-07-30T10:00:00.000Z",
  related: ["runbook:install-kira", "learning:codex-plugin-cache"],
};

describe("Kira library frontmatter", () => {
  it("round-trips canonical metadata, Unicode text, and body content", () => {
    const markdown = serializeDocument(metadata, "# 使用方法\n\n先启用插件。\n");

    expect(markdown).toMatch(/^---\nversion: 1\ntype: "capability"\n/);
    expect(parseDocument(markdown)).toEqual({
      metadata,
      body: "# 使用方法\n\n先启用插件。\n",
    });
  });

  it("reads metadata without returning the document body", () => {
    const markdown = serializeDocument(metadata, "SECRET BODY MARKER\n");

    expect(parseMetadata(markdown)).toEqual(metadata);
    expect(parseMetadata(markdown)).not.toHaveProperty("body");
  });

  it("normalizes a missing final newline in the body", () => {
    const markdown = serializeDocument(metadata, "body");

    expect(parseDocument(markdown).body).toBe("body\n");
  });

  it("rejects a document without frontmatter delimiters", () => {
    expect(() => parseDocument("# no metadata\n")).toThrow(
      "frontmatter delimiter",
    );
  });

  it("rejects unsupported and duplicate metadata fields", () => {
    const unsupported = serializeDocument(metadata, "").replace(
      "related:\n",
      'extra: "value"\nrelated:\n',
    );
    const duplicate = serializeDocument(metadata, "").replace(
      'type: "capability"\n',
      'type: "capability"\ntype: "story"\n',
    );

    expect(() => parseDocument(unsupported)).toThrow(
      'Unsupported metadata field "extra"',
    );
    expect(() => parseDocument(duplicate)).toThrow(
      'Duplicate metadata field "type"',
    );
  });

  it("rejects malformed metadata and invalid schema values", () => {
    const malformed = serializeDocument(metadata, "").replace(
      'title: "使用和维护 Kira"',
      "title: plain YAML is intentionally unsupported",
    );
    const invalidType = serializeDocument(metadata, "").replace(
      'type: "capability"',
      'type: "unknown"',
    );

    expect(() => parseDocument(malformed)).toThrow("JSON-quoted string");
    expect(() => parseDocument(invalidType)).toThrow(
      'Unsupported library type "unknown"',
    );
  });
});
