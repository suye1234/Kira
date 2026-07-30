import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWrite } from "./atomic-file.mjs";
import { inspectProject } from "./project-identity.mjs";
import {
  enableProject,
  findEnabledProject,
  readProjectIndex,
} from "./projects.mjs";
import { initializeState } from "./state.mjs";

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export async function enableCurrentProject({
  cwd = process.cwd(),
  stateRoot,
  now = new Date(),
}) {
  await initializeState({
    stateRoot,
    templateRoot: path.join(pluginRoot, "templates"),
  });
  const identity = await inspectProject(cwd);
  const project = await enableProject({ stateRoot, identity, now });

  return {
    message: `Kira project memory is enabled for ${identity.gitRoot}. Start a new Codex session to load it consistently.`,
    project,
  };
}

export async function rememberForCurrentProject({
  cwd = process.cwd(),
  stateRoot,
  fact,
  now = new Date(),
  writeMemory = atomicWrite,
}) {
  const normalizedFact = fact.replace(/\s+/g, " ").trim();
  if (!normalizedFact) {
    throw new Error("A non-empty project memory is required.");
  }

  await initializeState({
    stateRoot,
    templateRoot: path.join(pluginRoot, "templates"),
  });
  const identity = await inspectProject(cwd);
  const index = await readProjectIndex(stateRoot);
  if (!findEnabledProject(index, identity)) {
    throw new Error(
      "Kira project memory is not enabled for this repository.",
    );
  }

  const filePath = path.join(
    stateRoot,
    "projects",
    identity.id,
    "memories.md",
  );
  const current = await readFile(filePath, "utf8");
  const entry = `- ${now.toISOString()} [explicit-user] ${normalizedFact}\n`;
  const separator = current.endsWith("\n") ? "\n" : "\n\n";
  await writeMemory(filePath, `${current}${separator}${entry}`);

  return {
    filePath,
    fact: normalizedFact,
    message: `Kira remembered this project fact: ${normalizedFact}`,
  };
}
