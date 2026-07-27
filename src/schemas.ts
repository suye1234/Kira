import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DecisionJsonSchema, WorkerResultJsonSchema } from "./protocol.js";

export interface CodexSchemaPaths {
  decision: string;
  workerResult: string;
}

export class CodexSchemaError extends Error {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "CodexSchemaError";
  }
}

function assertContained(root: string, path: string): void {
  const pathRelativeToRoot = relative(root, path);
  if (
    pathRelativeToRoot === "" ||
    pathRelativeToRoot === ".." ||
    pathRelativeToRoot.startsWith("../") ||
    pathRelativeToRoot.startsWith("..\\") ||
    isAbsolute(pathRelativeToRoot)
  ) {
    throw new CodexSchemaError("Schema path must remain inside the project root");
  }
}

async function atomicWrite(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;

  try {
    await writeFile(temporaryPath, contents, "utf8");
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Write the exact JSON Schemas Codex receives, without allowing caller paths. */
export async function ensureCodexSchemas(projectRoot: string): Promise<CodexSchemaPaths> {
  const root = resolve(projectRoot);
  const schemaDirectory = resolve(root, ".kira", "schemas");
  const paths: CodexSchemaPaths = {
    decision: join(schemaDirectory, "decision.json"),
    workerResult: join(schemaDirectory, "worker-result.json"),
  };

  assertContained(root, schemaDirectory);
  assertContained(root, paths.decision);
  assertContained(root, paths.workerResult);

  try {
    await Promise.all([
      atomicWrite(paths.decision, `${JSON.stringify(DecisionJsonSchema, undefined, 2)}\n`),
      atomicWrite(
        paths.workerResult,
        `${JSON.stringify(WorkerResultJsonSchema, undefined, 2)}\n`,
      ),
    ]);
  } catch (error) {
    throw new CodexSchemaError("Could not write Codex output schemas", { cause: error });
  }

  return paths;
}
