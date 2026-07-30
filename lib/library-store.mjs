import { mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "./atomic-file.mjs";
import {
  parseDocument,
  parseMetadata,
  serializeDocument,
} from "./frontmatter.mjs";
import {
  LIBRARY_TYPES,
  validateLibraryId,
  validateMetadata,
} from "./library-schema.mjs";
import { resolveStateRoot, writeIfMissing } from "./state.mjs";

const TYPE_PATHS = Object.freeze({
  knowledge: ["knowledge", "KNOWLEDGE.md"],
  story: ["stories", "STORY.md"],
  learning: ["learnings", "LEARNING.md"],
  runbook: ["runbooks", "RUNBOOK.md"],
  capability: ["capabilities", "CAPABILITY.md"],
});

const DEFAULT_STATUSES = Object.freeze({
  knowledge: "active",
  story: "active",
  learning: "active",
  runbook: "active",
  capability: "candidate",
});

function validateType(type) {
  if (!LIBRARY_TYPES.includes(type)) {
    throw new Error(`Unsupported library type "${type}"`);
  }
  return type;
}

function recordPath(stateRoot, type, id) {
  validateType(type);
  validateLibraryId(id);
  const [directory, filename] = TYPE_PATHS[type];
  return path.join(stateRoot, directory, id, filename);
}

function normalizeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.valueOf())) {
    throw new Error("Kira library timestamp must be a valid date");
  }
  return date.toISOString();
}

function recordResult(filePath, metadata, body) {
  return { filePath, metadata, body };
}

export function createLibraryStore({
  stateRoot = resolveStateRoot(),
  now = () => new Date(),
  writeDocument = atomicWrite,
} = {}) {
  async function show(type, id) {
    const filePath = recordPath(stateRoot, type, id);
    let document;
    try {
      document = parseDocument(await readFile(filePath, "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw new Error(`${type}:${id} does not exist`, { cause: error });
      }
      throw error;
    }
    return recordResult(filePath, document.metadata, document.body);
  }

  async function create({
    type,
    id,
    title,
    summary,
    body = "",
    status = DEFAULT_STATUSES[type],
    related = [],
  }) {
    const timestamp = normalizeDate(now());
    const metadata = validateMetadata({
      version: 1,
      type,
      id,
      title,
      status,
      summary,
      created_at: timestamp,
      updated_at: timestamp,
      related: [...related],
    });
    const filePath = recordPath(stateRoot, type, id);
    await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const content = serializeDocument(metadata, body);
    if (!(await writeIfMissing(filePath, content))) {
      throw new Error(`${type}:${id} already exists`);
    }
    return recordResult(filePath, metadata, parseDocument(content).body);
  }

  async function list(type) {
    validateType(type);
    const [directory] = TYPE_PATHS[type];
    const root = path.join(stateRoot, directory);
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }

    const records = [];
    for (const entry of entries.filter((item) => item.isDirectory())) {
      const filePath = recordPath(stateRoot, type, entry.name);
      try {
        records.push(parseMetadata(await readFile(filePath, "utf8")));
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
    }
    return records.sort((left, right) => left.id.localeCompare(right.id));
  }

  async function update(type, id, changes) {
    const current = await show(type, id);
    const allowed = new Set(["title", "summary", "body", "status", "related"]);
    for (const field of Object.keys(changes)) {
      if (!allowed.has(field)) {
        throw new Error(`Library field "${field}" cannot be updated`);
      }
    }

    const body = Object.hasOwn(changes, "body")
      ? changes.body
      : current.body;
    const metadata = validateMetadata({
      ...current.metadata,
      ...Object.fromEntries(
        Object.entries(changes).filter(([field]) => field !== "body"),
      ),
      updated_at: normalizeDate(now()),
    });
    const content = serializeDocument(metadata, body);
    await writeDocument(current.filePath, content);
    return recordResult(
      current.filePath,
      metadata,
      parseDocument(content).body,
    );
  }

  return {
    create,
    list,
    show,
    update,
  };
}
