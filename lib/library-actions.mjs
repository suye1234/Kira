import { createLibraryStore } from "./library-store.mjs";

function requireRequest(request) {
  if (
    typeof request !== "object" ||
    request === null ||
    Array.isArray(request) ||
    typeof request.action !== "string"
  ) {
    throw new Error("Kira library request must contain an action");
  }
}

function requireActionType(request, expectedType) {
  if (request.type !== undefined && request.type !== expectedType) {
    throw new Error(
      `${request.action} only accepts type ${expectedType}`,
    );
  }
}

export async function dispatchLibraryAction(request, options = {}) {
  requireRequest(request);
  const store = createLibraryStore(options);

  switch (request.action) {
    case "create":
      return store.create({
        type: request.type,
        id: request.id,
        title: request.title,
        summary: request.summary,
        body: request.body,
        status: request.status,
        related: request.related,
      });
    case "update":
      return store.update(request.type, request.id, request.changes ?? {});
    case "show":
      return store.show(request.type, request.id);
    case "list":
      return store.list(request.type);
    case "relate":
      return store.relate(request.type, request.id, request.reference);
    case "append-story":
      requireActionType(request, "story");
      return store.appendStoryEntry(request.id, {
        entry: request.entry,
        milestone: request.milestone,
      });
    case "transition-story":
      requireActionType(request, "story");
      return store.transitionStory(
        request.id,
        request.status,
        request.reason,
      );
    case "transition-capability":
      requireActionType(request, "capability");
      return store.transitionCapability(request.id, request.status, {
        reason: request.reason,
        evidence: request.evidence,
      });
    case "attach-knowledge-source":
      requireActionType(request, "knowledge");
      return store.attachKnowledgeSource(
        request.id,
        request.sourcePath,
        request.name === undefined ? undefined : { name: request.name },
      );
    default:
      throw new Error(`Unknown Kira library action "${request.action}"`);
  }
}
