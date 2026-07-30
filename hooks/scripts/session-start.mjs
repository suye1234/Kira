import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonStdin, writeJsonStdout } from "../../lib/json-stdio.mjs";
import {
  createProjectIdentity,
  inspectProject,
} from "../../lib/project-identity.mjs";
import { buildSessionContext } from "../../lib/session-context.mjs";
import { initializeState, resolveStateRoot } from "../../lib/state.mjs";

const pluginRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

async function currentProjectIdentity(cwd) {
  try {
    return await inspectProject(cwd);
  } catch {
    return createProjectIdentity({ gitRoot: cwd, remote: null });
  }
}

async function main() {
  try {
    const event = await readJsonStdin();
    if (
      event?.hook_event_name !== "SessionStart" ||
      typeof event.cwd !== "string" ||
      event.cwd.trim() === ""
    ) {
      throw new Error("expected a SessionStart event with a working directory");
    }

    const stateRoot = resolveStateRoot();
    await initializeState({
      stateRoot,
      templateRoot: path.join(pluginRoot, "templates"),
    });
    const identity = await currentProjectIdentity(event.cwd);
    const { context, warnings } = await buildSessionContext({
      stateRoot,
      identity,
    });

    writeJsonStdout({
      ...(warnings.length > 0
        ? { systemMessage: warnings.join("\n") }
        : {}),
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: context,
      },
    });
  } catch (error) {
    writeJsonStdout({
      systemMessage: `Kira context was not loaded: ${error.message}`,
    });
  }
}

await main();
