import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  readdir,
} from "node:fs/promises";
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
import { readProjectIndex } from "./projects.mjs";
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

function parseReference(reference) {
  if (typeof reference !== "string") {
    throw new Error("Library relation must use type:id");
  }
  const match = reference.match(
    /^(knowledge|story|learning|runbook|capability|project):([a-z0-9]+(?:-[a-z0-9]+)*)$/,
  );
  if (!match) {
    throw new Error(`Invalid library relation "${reference}"; expected type:id`);
  }
  return { type: match[1], id: match[2] };
}

function recordResult(filePath, metadata, body) {
  return { filePath, metadata, body };
}

function splitSection(body, heading) {
  const lines = body.split("\n");
  const headingLine = `## ${heading}`;
  const start = lines.findIndex((line) => line.trimEnd() === headingLine);
  if (start === -1) {
    return { content: body, section: null };
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith("## ")) {
      end = index;
      break;
    }
  }
  const contentLines = [...lines.slice(0, start), ...lines.slice(end)];
  return {
    content: `${contentLines.join("\n").trim()}\n`,
    section: `${lines.slice(start, end).join("\n").trimEnd()}\n`,
  };
}

function composeWithSection(content, section) {
  const normalizedContent = content.trim();
  return normalizedContent
    ? `${normalizedContent}\n\n${section.trimEnd()}\n`
    : `${section.trimEnd()}\n`;
}

function initializeProtectedSection(body, heading) {
  const { content } = splitSection(body, heading);
  return composeWithSection(content, `## ${heading}\n`);
}

function preserveProtectedSection(replacementBody, currentBody, heading) {
  const { content } = splitSection(replacementBody, heading);
  const { section } = splitSection(currentBody, heading);
  return composeWithSection(content, section ?? `## ${heading}\n`);
}

function appendToSection(body, heading, line) {
  const { content, section } = splitSection(body, heading);
  const currentSection = section ?? `## ${heading}\n`;
  return composeWithSection(
    content,
    `${currentSection.trimEnd()}\n\n${line}\n`,
  );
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

  async function ensureReferenceExists(reference) {
    const target = parseReference(reference);
    if (target.type === "project") {
      const index = await readProjectIndex(stateRoot);
      if (!index.projects[target.id]) {
        throw new Error(`${reference} does not exist`);
      }
      return target;
    }
    await show(target.type, target.id);
    return target;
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
    for (const reference of related) {
      await ensureReferenceExists(reference);
    }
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
    let normalizedBody = body;
    if (type === "story") {
      normalizedBody = initializeProtectedSection(body, "Timeline");
    }
    if (type === "capability") {
      normalizedBody = initializeProtectedSection(body, "Status history");
    }
    const content = serializeDocument(metadata, normalizedBody);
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
    if (
      Object.hasOwn(changes, "status") &&
      (type === "story" || type === "capability")
    ) {
      const action =
        type === "story" ? "transitionStory" : "transitionCapability";
      throw new Error(`Use ${action} to change ${type} status`);
    }
    if (Object.hasOwn(changes, "related")) {
      if (!Array.isArray(changes.related)) {
        throw new Error('Library field "related" must be a list');
      }
      for (const reference of changes.related) {
        await ensureReferenceExists(reference);
      }
    }

    let body = Object.hasOwn(changes, "body")
      ? changes.body
      : current.body;
    if (Object.hasOwn(changes, "body") && type === "story") {
      body = preserveProtectedSection(body, current.body, "Timeline");
    }
    if (Object.hasOwn(changes, "body") && type === "capability") {
      body = preserveProtectedSection(body, current.body, "Status history");
    }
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

  async function writeSpecialized(current, metadata, body) {
    const content = serializeDocument(metadata, body);
    await writeDocument(current.filePath, content);
    return recordResult(
      current.filePath,
      metadata,
      parseDocument(content).body,
    );
  }

  async function appendStoryEntry(id, { entry, milestone = false }) {
    if (typeof entry !== "string" || !entry.trim()) {
      throw new Error("Story entry must be non-empty");
    }
    const current = await show("story", id);
    const timestamp = normalizeDate(now());
    const kind = milestone ? "milestone" : "update";
    const body = appendToSection(
      current.body,
      "Timeline",
      `- ${timestamp} [${kind}] ${entry.trim()}`,
    );
    const metadata = {
      ...current.metadata,
      updated_at: timestamp,
    };
    return writeSpecialized(current, metadata, body);
  }

  async function transitionStory(id, nextStatus, reason) {
    if (typeof reason !== "string" || !reason.trim()) {
      throw new Error("Story status transition requires a non-empty reason");
    }
    const current = await show("story", id);
    const transitions = {
      active: new Set(["paused", "completed", "abandoned"]),
      paused: new Set(["active", "completed", "abandoned"]),
      completed: new Set(),
      abandoned: new Set(),
    };
    const currentStatus = current.metadata.status;
    if (
      currentStatus === "completed" ||
      currentStatus === "abandoned"
    ) {
      throw new Error(`Story status "${currentStatus}" is terminal`);
    }
    if (!transitions[currentStatus]?.has(nextStatus)) {
      throw new Error(
        `Story cannot transition from ${currentStatus} to ${nextStatus}`,
      );
    }
    const timestamp = normalizeDate(now());
    const body = appendToSection(
      current.body,
      "Timeline",
      `- ${timestamp} [status] ${currentStatus} -> ${nextStatus} — ${reason.trim()}`,
    );
    const metadata = validateMetadata({
      ...current.metadata,
      status: nextStatus,
      updated_at: timestamp,
    });
    return writeSpecialized(current, metadata, body);
  }

  async function transitionCapability(
    id,
    nextStatus,
    { reason, evidence } = {},
  ) {
    if (typeof reason !== "string" || !reason.trim()) {
      throw new Error(
        "Capability status transition requires a non-empty reason",
      );
    }
    if (!Array.isArray(evidence) || evidence.length === 0) {
      throw new Error(
        "Capability status transition requires at least one evidence reference",
      );
    }
    for (const reference of evidence) {
      await ensureReferenceExists(reference);
    }

    const current = await show("capability", id);
    const transitions = {
      candidate: new Set(["practiced", "deprecated"]),
      practiced: new Set(["proven", "deprecated"]),
      proven: new Set(["deprecated"]),
      deprecated: new Set(),
    };
    const currentStatus = current.metadata.status;
    if (currentStatus === "deprecated") {
      throw new Error('Capability status "deprecated" is terminal');
    }
    if (!transitions[currentStatus]?.has(nextStatus)) {
      throw new Error(
        `Capability cannot transition from ${currentStatus} to ${nextStatus}`,
      );
    }

    const timestamp = normalizeDate(now());
    const uniqueEvidence = [...new Set(evidence)];
    const related = [
      ...current.metadata.related,
      ...uniqueEvidence.filter(
        (reference) => !current.metadata.related.includes(reference),
      ),
    ];
    const body = appendToSection(
      current.body,
      "Status history",
      `- ${timestamp} ${currentStatus} -> ${nextStatus} — ${reason.trim()} | evidence: ${uniqueEvidence.join(", ")}`,
    );
    const metadata = validateMetadata({
      ...current.metadata,
      status: nextStatus,
      updated_at: timestamp,
      related,
    });
    return writeSpecialized(current, metadata, body);
  }

  async function attachKnowledgeSource(
    id,
    sourcePath,
    { name = path.basename(sourcePath) } = {},
  ) {
    const knowledge = await show("knowledge", id);
    let sourceStats;
    try {
      sourceStats = await lstat(sourcePath);
    } catch (error) {
      throw new Error(`Unable to read Knowledge source at ${sourcePath}`, {
        cause: error,
      });
    }
    if (sourceStats.isSymbolicLink()) {
      throw new Error("Knowledge source symbolic links are not allowed");
    }
    if (!sourceStats.isFile()) {
      throw new Error("Knowledge source must be a regular file");
    }
    if (
      typeof name !== "string" ||
      !name ||
      name === "." ||
      name === ".." ||
      path.basename(name) !== name ||
      path.win32.basename(name) !== name ||
      name.includes("\0")
    ) {
      throw new Error("Knowledge source name must be a safe basename");
    }

    const sourceDirectory = path.join(
      path.dirname(knowledge.filePath),
      "sources",
    );
    const filePath = path.join(sourceDirectory, name);
    await mkdir(sourceDirectory, { recursive: true, mode: 0o700 });
    try {
      await copyFile(sourcePath, filePath, constants.COPYFILE_EXCL);
    } catch (error) {
      if (error?.code === "EEXIST") {
        throw new Error(`Knowledge source "${name}" already exists`, {
          cause: error,
        });
      }
      throw error;
    }
    return {
      filePath,
      relativePath: path.posix.join("sources", name),
    };
  }

  async function relate(type, id, reference) {
    await ensureReferenceExists(reference);
    const current = await show(type, id);
    if (current.metadata.related.includes(reference)) {
      return current;
    }
    return update(type, id, {
      related: [...current.metadata.related, reference],
    });
  }

  return {
    appendStoryEntry,
    attachKnowledgeSource,
    create,
    list,
    relate,
    show,
    transitionCapability,
    transitionStory,
    update,
  };
}
