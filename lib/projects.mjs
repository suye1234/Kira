import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { atomicWrite } from "./atomic-file.mjs";
import { writeIfMissing } from "./state.mjs";

export async function readProjectIndex(stateRoot) {
  const filePath = path.join(stateRoot, "projects.json");
  let parsed;

  try {
    parsed = JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Unable to read Kira project index at ${filePath}`, {
      cause: error,
    });
  }

  if (
    parsed?.version !== 1 ||
    typeof parsed.projects !== "object" ||
    parsed.projects === null ||
    Array.isArray(parsed.projects)
  ) {
    throw new Error(`Unsupported Kira project index at ${filePath}`);
  }

  return parsed;
}

export function findEnabledProject(index, identity) {
  return index.projects[identity.id] ?? null;
}

export async function enableProject({
  stateRoot,
  identity,
  now = new Date(),
}) {
  const index = await readProjectIndex(stateRoot);
  const existing = findEnabledProject(index, identity);
  const directory = path.join(stateRoot, "projects", identity.id);

  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeIfMissing(
    path.join(directory, "profile.md"),
    "# Project profile\n",
  );
  await writeIfMissing(
    path.join(directory, "memories.md"),
    "# Project memories\n",
  );

  const project = {
    id: identity.id,
    key: identity.key,
    remote: identity.remote,
    roots: [...new Set([...(existing?.roots ?? []), identity.gitRoot])],
    enabledAt: existing?.enabledAt ?? now.toISOString(),
  };
  index.projects[identity.id] = project;

  await atomicWrite(
    path.join(stateRoot, "projects.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  );

  return project;
}
