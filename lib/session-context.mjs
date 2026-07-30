import { readFile } from "node:fs/promises";
import path from "node:path";
import { findEnabledProject, readProjectIndex } from "./projects.mjs";

export const CONTEXT_BUDGETS = Object.freeze({
  identity: 800,
  rules: 1200,
  project: 2000,
  total: 4000,
});

const TRUNCATION_MARKER = "\n[Content truncated by Kira context budget]";

function bounded(text, limit) {
  if (text.length <= limit) return text;
  return `${text
    .slice(0, Math.max(0, limit - TRUNCATION_MARKER.length))
    .trimEnd()}${TRUNCATION_MARKER}`;
}

async function readStateFile(filePath, label, warnings) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    warnings.push(`${label} was not loaded from ${filePath}: ${error.message}`);
    return "";
  }
}

export async function buildSessionContext({ stateRoot, identity }) {
  const warnings = [];
  const identityText = bounded(
    await readStateFile(
      path.join(stateRoot, "identity.md"),
      "Kira identity",
      warnings,
    ),
    CONTEXT_BUDGETS.identity,
  );
  const rulesText = bounded(
    await readStateFile(
      path.join(stateRoot, "rules.md"),
      "Kira personal rules",
      warnings,
    ),
    CONTEXT_BUDGETS.rules,
  );

  let projectEnabled = false;
  let projectText = "";

  try {
    const index = await readProjectIndex(stateRoot);
    projectEnabled = Boolean(findEnabledProject(index, identity));
    if (projectEnabled) {
      const directory = path.join(stateRoot, "projects", identity.id);
      const profile = await readStateFile(
        path.join(directory, "profile.md"),
        "Kira project profile",
        warnings,
      );
      const memories = await readStateFile(
        path.join(directory, "memories.md"),
        "Kira project memories",
        warnings,
      );
      projectText = bounded(
        `${profile.trim()}\n\n${memories.trim()}`.trim(),
        CONTEXT_BUDGETS.project,
      );
    }
  } catch (error) {
    warnings.push(`Kira project memory was skipped: ${error.message}`);
  }

  const sections = [
    "Follow Kira's identity and applicable rules throughout this Codex session. Never claim a memory that is not present below.",
    identityText && `## Kira identity\n${identityText.trim()}`,
    rulesText && `## Personal rules\n${rulesText.trim()}`,
    projectEnabled &&
      `## Enabled project memory\n${projectText || "(No project memories recorded.)"}`,
  ].filter(Boolean);

  return {
    context: bounded(sections.join("\n\n"), CONTEXT_BUDGETS.total),
    warnings,
    projectEnabled,
  };
}
