import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function resolveStateRoot(
  environment = process.env,
  homeDirectory = os.homedir(),
) {
  return environment.KIRA_STATE_HOME
    ? path.resolve(environment.KIRA_STATE_HOME)
    : path.join(homeDirectory, ".kira");
}

export async function writeIfMissing(target, content) {
  try {
    await writeFile(target, content, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return true;
  } catch (error) {
    if (error?.code === "EEXIST") return false;
    throw error;
  }
}

export async function initializeState({ stateRoot, templateRoot }) {
  await mkdir(stateRoot, { recursive: true, mode: 0o700 });

  const identity = await readFile(path.join(templateRoot, "identity.md"), "utf8");
  const rules = await readFile(path.join(templateRoot, "rules.md"), "utf8");
  const initialFiles = [
    ["identity.md", identity],
    ["rules.md", rules],
    [
      "projects.json",
      `${JSON.stringify({ version: 1, projects: {} }, null, 2)}\n`,
    ],
  ];
  const created = [];

  for (const [name, content] of initialFiles) {
    if (await writeIfMissing(path.join(stateRoot, name), content)) {
      created.push(name);
    }
  }

  return { created };
}
