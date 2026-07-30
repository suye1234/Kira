export const LIBRARY_TYPES = Object.freeze([
  "knowledge",
  "story",
  "learning",
  "runbook",
  "capability",
]);

export const METADATA_FIELDS = Object.freeze([
  "version",
  "type",
  "id",
  "title",
  "status",
  "summary",
  "created_at",
  "updated_at",
  "related",
]);

const COMMON_STATUSES = new Set(["active", "archived"]);
const STORY_STATUSES = new Set([
  "active",
  "paused",
  "completed",
  "abandoned",
]);
const CAPABILITY_STATUSES = new Set([
  "candidate",
  "practiced",
  "proven",
  "deprecated",
]);

export function statusesFor(type) {
  if (type === "story") return STORY_STATUSES;
  if (type === "capability") return CAPABILITY_STATUSES;
  return COMMON_STATUSES;
}

export function validateLibraryId(id) {
  if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error(
      "Library id must contain lowercase letters, numbers, and single hyphens only",
    );
  }
  return id;
}

export function validateMetadata(metadata) {
  if (metadata?.version !== 1) {
    throw new Error("Unsupported library document version");
  }
  if (!LIBRARY_TYPES.includes(metadata.type)) {
    throw new Error(`Unsupported library type "${metadata.type}"`);
  }
  validateLibraryId(metadata.id);

  for (const field of ["title", "summary", "created_at", "updated_at"]) {
    if (typeof metadata[field] !== "string" || !metadata[field].trim()) {
      throw new Error(`Metadata field "${field}" must be a non-empty string`);
    }
  }

  if (!statusesFor(metadata.type).has(metadata.status)) {
    throw new Error(
      `Unsupported ${metadata.type} status "${metadata.status}"`,
    );
  }
  if (
    !Array.isArray(metadata.related) ||
    metadata.related.some((reference) => typeof reference !== "string")
  ) {
    throw new Error('Metadata field "related" must be a string list');
  }

  return metadata;
}
