import { access } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { constants } from "node:fs";
import { CodexClient } from "./codex/client.js";
import { CodexReasoner } from "./codex/codex-reasoner.js";
import { CodexWorker } from "./codex/codex-worker.js";
import { WorkspaceInspector } from "./git/workspace-inspector.js";
import { KiraRepl } from "./repl.js";
import { KiraRuntime } from "./runtime.js";
import { SessionStore } from "./session-store.js";

async function commandIsAvailable(command: string): Promise<boolean> {
  const path = process.env.PATH;
  if (path === undefined) return false;
  const candidates = path.split(delimiter).filter(Boolean).map((entry) => join(entry, command));
  const checks = await Promise.all(
    candidates.map(async (candidate) => {
      try {
        await access(candidate, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }),
  );
  return checks.some(Boolean);
}

async function main(): Promise<void> {
  const projectPath = resolve(process.cwd());
  const sessionStore = new SessionStore(projectPath);
  const client = new CodexClient();
  const reasoner = new CodexReasoner({ client, projectRoot: projectPath });
  const worker = new CodexWorker({ client, projectRoot: projectPath });
  const runtime = new KiraRuntime({
    projectPath,
    sessionStore,
    createWorkspaceInspector: (cwd) => new WorkspaceInspector(cwd),
    reasoner,
    worker,
  });
  const codexAvailable = await commandIsAvailable("codex");
  const repl = new KiraRepl({
    projectPath,
    runtime,
    sessionStore,
    workspaceInspector: new WorkspaceInspector(projectPath),
    reasoner: { name: "Codex", available: codexAvailable },
    worker: { name: "Codex", available: codexAvailable },
  });
  await repl.start();
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup failure";
  process.stderr.write(`Kira could not start: ${message}\n`);
  process.exitCode = 1;
});
