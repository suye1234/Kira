import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectProject } from "./project-identity.mjs";
import { enableProject } from "./projects.mjs";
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
