import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function normalizeRemote(value) {
  const remote = value.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  const scp = remote.match(/^(?:[^@]+@)?([^:]+):(.+)$/);

  if (scp && !remote.includes("://")) {
    return `${scp[1].toLowerCase()}/${scp[2].replace(/^\/+/, "")}`;
  }

  try {
    const url = new URL(remote);
    return `${url.hostname.toLowerCase()}/${url.pathname.replace(/^\/+/, "")}`;
  } catch {
    return remote;
  }
}

export function createProjectIdentity({ gitRoot, remote }) {
  const normalizedRoot = path.resolve(gitRoot);
  const normalizedRemote = remote ? normalizeRemote(remote) : null;
  const key = normalizedRemote
    ? `remote:${normalizedRemote}`
    : `path:${normalizedRoot}`;
  const id = createHash("sha256").update(key).digest("hex").slice(0, 16);

  return {
    id,
    key,
    gitRoot: normalizedRoot,
    remote: normalizedRemote,
  };
}

export async function inspectProject(cwd) {
  const rootResult = await execFileAsync("git", [
    "-C",
    cwd,
    "rev-parse",
    "--show-toplevel",
  ]);
  const gitRoot = rootResult.stdout.trim();
  let remote = null;

  try {
    const remoteResult = await execFileAsync("git", [
      "-C",
      gitRoot,
      "remote",
      "get-url",
      "origin",
    ]);
    remote = remoteResult.stdout.trim() || null;
  } catch {
    // Repositories without an origin are identified by their absolute root.
  }

  return createProjectIdentity({ gitRoot, remote });
}
