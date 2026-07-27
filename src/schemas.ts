import { randomUUID } from "node:crypto";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { DecisionJsonSchema, WorkerResultJsonSchema } from "./protocol.js";

export interface SchemaFileSystem {
  mkdir: typeof mkdir;
  lstat: typeof lstat;
  rename: typeof rename;
  rm: typeof rm;
  writeFile: typeof writeFile;
}

const NodeSchemaFileSystem: SchemaFileSystem = {
  mkdir,
  lstat,
  rename,
  rm,
  writeFile,
};

export interface CodexSchemaPaths {
  decision: string;
  workerResult: string;
  summary: string;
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

async function revalidateDirectoryChain(
  root: string,
  schemaDirectory: string,
  fileSystem: SchemaFileSystem,
): Promise<void> {
  for (const path of [root, join(root, ".kira"), schemaDirectory]) {
    const entry = await fileSystem.lstat(path);
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new CodexSchemaError("Schema path contains a non-directory or symbolic link");
    }
  }
}

async function atomicWrite(
  path: string,
  contents: string,
  root: string,
  schemaDirectory: string,
  fileSystem: SchemaFileSystem,
): Promise<void> {
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  try {
    await revalidateDirectoryChain(root, schemaDirectory, fileSystem);
    await fileSystem.writeFile(temporaryPath, contents, "utf8");
    await revalidateDirectoryChain(root, schemaDirectory, fileSystem);
    await fileSystem.rename(temporaryPath, path);
    await revalidateDirectoryChain(root, schemaDirectory, fileSystem);
  } catch (error) {
    // Do not remove the final path after a failed chain validation: a swapped
    // parent may redirect that path to an attacker-owned existing file. The
    // temporary path is unique to this write and is the only cleanup target.
    await fileSystem.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function ensureDirectory(
  path: string,
  fileSystem: SchemaFileSystem,
): Promise<void> {
  try {
    await fileSystem.mkdir(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const entry = await fileSystem.lstat(path);
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new CodexSchemaError("Schema path contains a non-directory or symbolic link");
  }
}

const SummaryResponseJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    decision: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", const: "respond" },
        response: { type: "string", minLength: 1 },
      },
      required: ["action", "response"],
    },
  },
  required: ["decision"],
} as const;

/** Write the exact JSON Schemas Codex receives, without allowing caller paths. */
export async function ensureCodexSchemas(
  projectRoot: string,
  fileSystem: SchemaFileSystem = NodeSchemaFileSystem,
): Promise<CodexSchemaPaths> {
  const root = resolve(projectRoot);
  const schemaDirectory = resolve(root, ".kira", "schemas");
  const paths: CodexSchemaPaths = {
    decision: join(schemaDirectory, "decision.json"),
    workerResult: join(schemaDirectory, "worker-result.json"),
    summary: join(schemaDirectory, "summary.json"),
  };

  assertContained(root, schemaDirectory);
  assertContained(root, paths.decision);
  assertContained(root, paths.workerResult);
  assertContained(root, paths.summary);

  try {
    await ensureDirectory(root, fileSystem);
    await ensureDirectory(join(root, ".kira"), fileSystem);
    await ensureDirectory(schemaDirectory, fileSystem);
    await revalidateDirectoryChain(root, schemaDirectory, fileSystem);
    // Node's portable path APIs lack openat/dirfd handles. A hostile process can
    // still replace a directory between a check and an operation; rechecking
    // before and after each write/rename detects that swap and avoids following
    // an unsafe final path for cleanup, but cannot make this sequence fully
    // race-free.
    const writes = await Promise.allSettled([
      atomicWrite(
        paths.decision,
        `${JSON.stringify(DecisionJsonSchema, undefined, 2)}\n`,
        root,
        schemaDirectory,
        fileSystem,
      ),
      atomicWrite(
        paths.workerResult,
        `${JSON.stringify(WorkerResultJsonSchema, undefined, 2)}\n`,
        root,
        schemaDirectory,
        fileSystem,
      ),
      atomicWrite(
        paths.summary,
        `${JSON.stringify(SummaryResponseJsonSchema, undefined, 2)}\n`,
        root,
        schemaDirectory,
        fileSystem,
      ),
    ]);
    const failedWrite = writes.find(
      (write): write is PromiseRejectedResult => write.status === "rejected",
    );
    if (failedWrite !== undefined) throw failedWrite.reason;
    await revalidateDirectoryChain(root, schemaDirectory, fileSystem);
  } catch (error) {
    throw new CodexSchemaError("Could not write Codex output schemas", { cause: error });
  }

  return paths;
}
