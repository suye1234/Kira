import {
  METADATA_FIELDS,
  validateMetadata,
} from "./library-schema.mjs";

const SCALAR_FIELDS = new Set(METADATA_FIELDS.slice(1, -1));

function parseQuotedString(value, field) {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error(
      `Metadata field "${field}" must use a JSON-quoted string`,
    );
  }
  if (typeof parsed !== "string") {
    throw new Error(
      `Metadata field "${field}" must use a JSON-quoted string`,
    );
  }
  return parsed;
}

function findFrontmatter(markdown) {
  if (typeof markdown !== "string" || !markdown.startsWith("---\n")) {
    throw new Error("Kira library document is missing a frontmatter delimiter");
  }
  const closing = markdown.indexOf("\n---\n", 4);
  if (closing === -1) {
    throw new Error("Kira library document is missing a frontmatter delimiter");
  }
  return {
    header: markdown.slice(4, closing),
    body: markdown.slice(closing + 5),
  };
}

function parseHeader(header) {
  const metadata = {};
  let listField = null;

  for (const line of header.split("\n")) {
    if (line.startsWith("  - ")) {
      if (listField !== "related") {
        throw new Error("Unexpected metadata list item");
      }
      metadata.related.push(parseQuotedString(line.slice(4), "related"));
      continue;
    }

    const separator = line.indexOf(":");
    if (separator <= 0) {
      throw new Error(`Malformed metadata line "${line}"`);
    }
    const field = line.slice(0, separator);
    const value = line.slice(separator + 1).trimStart();

    if (!METADATA_FIELDS.includes(field)) {
      throw new Error(`Unsupported metadata field "${field}"`);
    }
    if (Object.hasOwn(metadata, field)) {
      throw new Error(`Duplicate metadata field "${field}"`);
    }

    listField = null;
    if (field === "related") {
      if (value) {
        throw new Error('Metadata field "related" must be a YAML list');
      }
      metadata.related = [];
      listField = field;
    } else if (field === "version") {
      if (value !== "1") {
        throw new Error("Unsupported library document version");
      }
      metadata.version = 1;
    } else if (SCALAR_FIELDS.has(field)) {
      metadata[field] = parseQuotedString(value, field);
    }
  }

  for (const field of METADATA_FIELDS) {
    if (!Object.hasOwn(metadata, field)) {
      throw new Error(`Missing metadata field "${field}"`);
    }
  }
  return validateMetadata(metadata);
}

export function parseMetadata(markdown) {
  return parseHeader(findFrontmatter(markdown).header);
}

export function parseDocument(markdown) {
  const { header, body } = findFrontmatter(markdown);
  return {
    metadata: parseHeader(header),
    body,
  };
}

export function serializeDocument(metadata, body = "") {
  validateMetadata(metadata);
  if (typeof body !== "string") {
    throw new Error("Library document body must be a string");
  }

  const lines = [
    "---",
    `version: ${metadata.version}`,
    `type: ${JSON.stringify(metadata.type)}`,
    `id: ${JSON.stringify(metadata.id)}`,
    `title: ${JSON.stringify(metadata.title)}`,
    `status: ${JSON.stringify(metadata.status)}`,
    `summary: ${JSON.stringify(metadata.summary)}`,
    `created_at: ${JSON.stringify(metadata.created_at)}`,
    `updated_at: ${JSON.stringify(metadata.updated_at)}`,
    "related:",
    ...metadata.related.map((reference) => `  - ${JSON.stringify(reference)}`),
    "---",
  ];
  const normalizedBody = body && !body.endsWith("\n") ? `${body}\n` : body;
  return `${lines.join("\n")}\n${normalizedBody}`;
}
