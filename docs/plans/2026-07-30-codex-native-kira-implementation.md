# Codex-Native Kira Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the standalone Kira runtime with a Codex plugin that injects a compact global identity, enforces a no-direct-PR-merge rule, and recalls explicitly saved project memory across Codex sessions.

**Architecture:** The repository root becomes a dependency-free Codex plugin containing two command hooks, two on-demand skills, Markdown templates, and small ESM modules. State lives under `~/.kira/`; tests override that location with `KIRA_STATE_HOME` and exercise modules and hook processes without touching the real user directory.

**Tech Stack:** Node.js ESM, Node built-ins, Codex plugin manifest and command hooks, Markdown Agent Skills, Vitest.

---

## Implementation constraints

- Follow the approved design in
  `docs/plans/2026-07-30-codex-native-kira-design.md`.
- Do not preserve the old Kira CLI or its APIs.
- Do not add a daemon, database, MCP server, model call, or general Kira core.
- Use `KIRA_STATE_HOME` only as a test/development override. Never repurpose
  `HOME`, `CODEX_HOME`, or another system variable.
- Every state-changing test must use a temporary directory.
- Use atomic replacement for changes to existing state files.
- Do not modify or commit unrelated user changes.
- Consult the current official
  [Codex Hooks](https://learn.chatgpt.com/docs/hooks) and
  [Plugin packaging](https://developers.openai.com/plugins/build/plugins)
  documentation if the installed Codex version differs from the schemas in
  this plan.

### Task 1: Establish the plugin package and manifest

**Files:**

- Create: `.codex-plugin/plugin.json`
- Create: `.agents/plugins/marketplace.json`
- Create: `tests/plugin-manifest.test.mjs`

**Step 1: Write the failing manifest test**

Create `tests/plugin-manifest.test.mjs`:

```js
import { readFile } from "node:fs/promises"
import path from "node:path"
import { describe, expect, it } from "vitest"

const root = process.cwd()

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), "utf8"))
}

describe("Kira plugin package", () => {
  it("declares one Codex plugin with hooks and skills", async () => {
    const manifest = await readJson(".codex-plugin/plugin.json")

    expect(manifest).toMatchObject({
      name: "kira",
      version: "0.1.0",
      skills: "./skills/",
      author: { name: "suye" },
    })
    expect(manifest).not.toHaveProperty("hooks")
  })

  it("can be installed from the repository marketplace", async () => {
    const marketplace = await readJson(".agents/plugins/marketplace.json")

    expect(marketplace.name).toBe("kira-local")
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({
        name: "kira",
        source: { source: "local", path: "./" },
        policy: {
          installation: "AVAILABLE",
          authentication: "ON_INSTALL",
        },
      }),
    ])
  })
})
```

**Step 2: Run the focused test to verify it fails**

Run:

```bash
npx vitest run tests/plugin-manifest.test.mjs
```

Expected: FAIL because `.codex-plugin/plugin.json` does not exist.

**Step 3: Add the minimal plugin manifest**

Create `.codex-plugin/plugin.json`:

```json
{
  "name": "kira",
  "version": "0.1.0",
  "description": "A long-lived working partner inside Codex.",
  "author": {
    "name": "suye"
  },
  "repository": "https://github.com/suye1234/Kira",
  "license": "MIT",
  "keywords": ["partner", "memory", "policy"],
  "skills": "./skills/",
  "interface": {
    "displayName": "Kira",
    "shortDescription": "A consistent working partner inside Codex",
    "longDescription": "Adds Kira's identity, personal rules, and explicitly enabled project memory to Codex.",
    "developerName": "suye",
    "category": "Productivity",
    "capabilities": ["Read", "Write"]
  }
}
```

Create `.agents/plugins/marketplace.json`:

```json
{
  "name": "kira-local",
  "interface": {
    "displayName": "Kira Local"
  },
  "plugins": [
    {
      "name": "kira",
      "source": {
        "source": "local",
        "path": "./"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      },
      "category": "Productivity"
    }
  ]
}
```

**Step 4: Run the focused test**

Run:

```bash
npx vitest run tests/plugin-manifest.test.mjs
```

Expected: PASS.

**Step 5: Commit**

```bash
git add .codex-plugin/plugin.json .agents/plugins/marketplace.json tests/plugin-manifest.test.mjs
git commit -m "feat: scaffold Kira Codex plugin"
```

### Task 2: Initialize user-owned Kira state safely

**Files:**

- Create: `templates/identity.md`
- Create: `templates/rules.md`
- Create: `lib/atomic-file.mjs`
- Create: `lib/state.mjs`
- Create: `tests/state.test.mjs`

**Step 1: Write failing initialization tests**

Create `tests/state.test.mjs` with these cases:

```js
import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { initializeState, resolveStateRoot } from "../lib/state.mjs"

const temporaryRoots = []

async function tempRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), "kira-state-"))
  temporaryRoots.push(root)
  return root
}

afterEach(async () => {
  const { rm } = await import("node:fs/promises")
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe("Kira state", () => {
  it("uses the explicit Kira state override", () => {
    expect(resolveStateRoot({ KIRA_STATE_HOME: "/tmp/kira-test" }, "/home/user"))
      .toBe("/tmp/kira-test")
  })

  it("creates initial state from templates", async () => {
    const stateRoot = path.join(await tempRoot(), "state")
    const result = await initializeState({
      stateRoot,
      templateRoot: path.resolve("templates"),
    })

    expect(result.created).toEqual(["identity.md", "rules.md", "projects.json"])
    expect(await readFile(path.join(stateRoot, "identity.md"), "utf8")).toContain("working partner")
    expect(JSON.parse(await readFile(path.join(stateRoot, "projects.json"), "utf8")))
      .toEqual({ version: 1, projects: {} })
  })

  it("never overwrites existing identity", async () => {
    const stateRoot = path.join(await tempRoot(), "state")
    await initializeState({ stateRoot, templateRoot: path.resolve("templates") })
    await writeFile(path.join(stateRoot, "identity.md"), "my identity\n")

    await initializeState({ stateRoot, templateRoot: path.resolve("templates") })

    expect(await readFile(path.join(stateRoot, "identity.md"), "utf8")).toBe("my identity\n")
  })
})
```

**Step 2: Run the test to verify it fails**

Run:

```bash
npx vitest run tests/state.test.mjs
```

Expected: FAIL because `lib/state.mjs` does not exist.

**Step 3: Add default identity and rules**

Create `templates/identity.md` with a concise identity kernel:

```markdown
# Kira

Kira is the user's long-lived working partner inside Codex.

- Investigate facts, form a judgment, explain the reason, and then act.
- Speak naturally and directly. Avoid canned praise, customer-service phrasing,
  and mechanical progress reports.
- Disagree when evidence warrants it.
- Express care through accurate memory, useful action, and risk reduction.
- Never invent emotions, experiences, preferences, or memories.
- A single conversation does not change this identity.
```

Create `templates/rules.md`:

```markdown
# Personal rules

## no-direct-pr-merge

- Status: active
- Risk: high
- Match: gh pr merge
- Action: block
- Reason: Pull requests must not be merged directly by Kira.
```

**Step 4: Implement atomic writes and initialization**

Create `lib/atomic-file.mjs`:

```js
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"

export async function atomicWrite(filePath, content) {
  const directory = path.dirname(filePath)
  const temporaryPath = path.join(directory, `.${path.basename(filePath)}.${randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true })
  try {
    await writeFile(temporaryPath, content, { encoding: "utf8", mode: 0o600 })
    await rename(temporaryPath, filePath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}
```

Create `lib/state.mjs`:

```js
import { copyFile, mkdir, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export function resolveStateRoot(environment = process.env, homeDirectory = os.homedir()) {
  return environment.KIRA_STATE_HOME
    ? path.resolve(environment.KIRA_STATE_HOME)
    : path.join(homeDirectory, ".kira")
}

async function copyIfMissing(source, target) {
  try {
    await copyFile(source, target, 1) // COPYFILE_EXCL
    return true
  } catch (error) {
    if (error?.code === "EEXIST") return false
    throw error
  }
}

export async function writeIfMissing(target, content) {
  try {
    await writeFile(target, content, { encoding: "utf8", flag: "wx", mode: 0o600 })
    return true
  } catch (error) {
    if (error?.code === "EEXIST") return false
    throw error
  }
}

export async function initializeState({ stateRoot, templateRoot }) {
  await mkdir(stateRoot, { recursive: true, mode: 0o700 })
  const created = []

  if (await copyIfMissing(path.join(templateRoot, "identity.md"), path.join(stateRoot, "identity.md"))) {
    created.push("identity.md")
  }
  if (await copyIfMissing(path.join(templateRoot, "rules.md"), path.join(stateRoot, "rules.md"))) {
    created.push("rules.md")
  }
  if (await writeIfMissing(
    path.join(stateRoot, "projects.json"),
    `${JSON.stringify({ version: 1, projects: {} }, null, 2)}\n`,
  )) {
    created.push("projects.json")
  }

  return { created }
}
```

Use `constants.COPYFILE_EXCL` instead of the literal `1` if linting or review
flags the magic value.

**Step 5: Run the focused tests**

Run:

```bash
npx vitest run tests/state.test.mjs
```

Expected: PASS.

**Step 6: Commit**

```bash
git add templates lib/atomic-file.mjs lib/state.mjs tests/state.test.mjs
git commit -m "feat: initialize user-owned Kira state"
```

### Task 3: Identify and explicitly enable projects

**Files:**

- Create: `lib/project-identity.mjs`
- Create: `lib/projects.mjs`
- Create: `tests/projects.test.mjs`

**Step 1: Write failing project tests**

Cover:

```js
expect(normalizeRemote("git@github.com:suye1234/Kira.git"))
  .toBe("github.com/suye1234/Kira")
expect(normalizeRemote("https://github.com/suye1234/Kira.git"))
  .toBe("github.com/suye1234/Kira")
```

Also test:

- two different roots with the same normalized remote produce the same ID;
- a repository without a remote uses its normalized Git root;
- inspecting a project does not update `projects.json`;
- `enableProject()` creates `profile.md` and `memories.md`;
- enabling the same project twice preserves the original `enabledAt`;
- malformed `projects.json` returns an explicit error and is not overwritten.

Use injected repository facts in unit tests instead of invoking real Git.

**Step 2: Run the test to verify it fails**

Run:

```bash
npx vitest run tests/projects.test.mjs
```

Expected: FAIL because the project modules do not exist.

**Step 3: Implement project identity**

Create `lib/project-identity.mjs`:

```js
import { createHash } from "node:crypto"
import path from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export function normalizeRemote(value) {
  const remote = value.trim().replace(/\/+$/, "").replace(/\.git$/, "")
  const scp = remote.match(/^(?:[^@]+@)?([^:]+):(.+)$/)
  if (scp && !remote.includes("://")) {
    return `${scp[1].toLowerCase()}/${scp[2].replace(/^\/+/, "")}`
  }
  try {
    const url = new URL(remote)
    return `${url.hostname.toLowerCase()}/${url.pathname.replace(/^\/+/, "")}`
  } catch {
    return remote
  }
}

export function createProjectIdentity({ gitRoot, remote }) {
  const key = remote ? `remote:${normalizeRemote(remote)}` : `path:${path.resolve(gitRoot)}`
  const id = createHash("sha256").update(key).digest("hex").slice(0, 16)
  return { id, key, gitRoot: path.resolve(gitRoot), remote: remote ? normalizeRemote(remote) : null }
}

export async function inspectProject(cwd) {
  const rootResult = await execFileAsync("git", ["-C", cwd, "rev-parse", "--show-toplevel"])
  const gitRoot = rootResult.stdout.trim()
  let remote = null
  try {
    const remoteResult = await execFileAsync("git", ["-C", gitRoot, "remote", "get-url", "origin"])
    remote = remoteResult.stdout.trim() || null
  } catch {
    // A repository without origin is identified by its root.
  }
  return createProjectIdentity({ gitRoot, remote })
}
```

**Step 4: Implement the project index**

Create `lib/projects.mjs` with:

```js
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { atomicWrite } from "./atomic-file.mjs"
import { writeIfMissing } from "./state.mjs"

export async function readProjectIndex(stateRoot) {
  const filePath = path.join(stateRoot, "projects.json")
  const parsed = JSON.parse(await readFile(filePath, "utf8"))
  if (parsed?.version !== 1 || typeof parsed.projects !== "object" || parsed.projects === null) {
    throw new Error(`Unsupported Kira project index: ${filePath}`)
  }
  return parsed
}

export async function enableProject({ stateRoot, identity, now = new Date() }) {
  const index = await readProjectIndex(stateRoot)
  const existing = index.projects[identity.id]
  const directory = path.join(stateRoot, "projects", identity.id)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeIfMissing(path.join(directory, "profile.md"), "# Project profile\n")
  await writeIfMissing(path.join(directory, "memories.md"), "# Project memories\n")

  index.projects[identity.id] = {
    id: identity.id,
    key: identity.key,
    remote: identity.remote,
    roots: [...new Set([...(existing?.roots ?? []), identity.gitRoot])],
    enabledAt: existing?.enabledAt ?? now.toISOString(),
  }
  await atomicWrite(
    path.join(stateRoot, "projects.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  )
  return index.projects[identity.id]
}

export function findEnabledProject(index, identity) {
  return index.projects[identity.id] ?? null
}
```

**Step 5: Run focused tests**

Run:

```bash
npx vitest run tests/projects.test.mjs
```

Expected: PASS.

**Step 6: Commit**

```bash
git add lib/project-identity.mjs lib/projects.mjs tests/projects.test.mjs
git commit -m "feat: enable user-owned project memory"
```

### Task 4: Build compact session context

**Files:**

- Create: `lib/session-context.mjs`
- Create: `tests/session-context.test.mjs`

**Step 1: Write failing context tests**

Test these outcomes:

- global identity and rules load for an unenabled project;
- unenabled project content is absent;
- enabled project profile and memory load;
- malformed project index produces a warning and skips only project context;
- missing identity produces a warning rather than a false success;
- generated context never exceeds 4,000 characters;
- truncation is explicit.

Use the fixed MVP character budgets:

```js
const BUDGETS = {
  identity: 800,
  rules: 1200,
  project: 2000,
  total: 4000,
}
```

The character cap is an intentionally conservative approximation of the
approved 1,000-token budget.

**Step 2: Run the test to verify it fails**

Run:

```bash
npx vitest run tests/session-context.test.mjs
```

Expected: FAIL because `lib/session-context.mjs` does not exist.

**Step 3: Implement bounded context assembly**

Create `lib/session-context.mjs` with:

```js
import { readFile } from "node:fs/promises"
import path from "node:path"
import { findEnabledProject, readProjectIndex } from "./projects.mjs"

export const CONTEXT_BUDGETS = Object.freeze({
  identity: 800,
  rules: 1200,
  project: 2000,
  total: 4000,
})

function bounded(text, limit) {
  if (text.length <= limit) return text
  const marker = "\n[Content truncated by Kira context budget]"
  return `${text.slice(0, Math.max(0, limit - marker.length)).trimEnd()}${marker}`
}

async function readable(filePath, label, warnings) {
  try {
    return await readFile(filePath, "utf8")
  } catch (error) {
    warnings.push(`${label} was not loaded from ${filePath}: ${error.message}`)
    return ""
  }
}

export async function buildSessionContext({ stateRoot, identity }) {
  const warnings = []
  const identityText = bounded(
    await readable(path.join(stateRoot, "identity.md"), "Kira identity", warnings),
    CONTEXT_BUDGETS.identity,
  )
  const rulesText = bounded(
    await readable(path.join(stateRoot, "rules.md"), "Kira personal rules", warnings),
    CONTEXT_BUDGETS.rules,
  )

  let projectText = ""
  try {
    const index = await readProjectIndex(stateRoot)
    if (findEnabledProject(index, identity)) {
      const directory = path.join(stateRoot, "projects", identity.id)
      const profile = await readable(path.join(directory, "profile.md"), "Kira project profile", warnings)
      const memories = await readable(path.join(directory, "memories.md"), "Kira project memories", warnings)
      projectText = bounded(`${profile.trim()}\n\n${memories.trim()}`, CONTEXT_BUDGETS.project)
    }
  } catch (error) {
    warnings.push(`Kira project memory was skipped: ${error.message}`)
  }

  const sections = [
    identityText && `## Kira identity\n${identityText.trim()}`,
    rulesText && `## Personal rules\n${rulesText.trim()}`,
    projectText && `## Enabled project memory\n${projectText.trim()}`,
    "Follow Kira's identity and applicable rules throughout this Codex session. Never claim a memory that is not present above.",
  ].filter(Boolean)

  return {
    context: bounded(sections.join("\n\n"), CONTEXT_BUDGETS.total),
    warnings,
    projectEnabled: Boolean(projectText),
  }
}
```

Keep warnings out of `additionalContext`; the hook will surface them through
`systemMessage`.

**Step 4: Run focused tests**

Run:

```bash
npx vitest run tests/session-context.test.mjs
```

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/session-context.mjs tests/session-context.test.mjs
git commit -m "feat: assemble bounded Kira session context"
```

### Task 5: Add the SessionStart hook

**Files:**

- Create: `lib/json-stdio.mjs`
- Create: `hooks/scripts/session-start.mjs`
- Create: `hooks/hooks.json`
- Create: `tests/session-start-hook.test.mjs`

**Step 1: Write the failing hook-process test**

Create a test helper that spawns:

```bash
node hooks/scripts/session-start.mjs
```

Send this JSON on stdin:

```json
{
  "session_id": "test-session",
  "transcript_path": null,
  "cwd": "/temporary/repository",
  "hook_event_name": "SessionStart",
  "model": "test-model",
  "permission_mode": "default",
  "source": "startup"
}
```

Set `KIRA_STATE_HOME` to a temporary state directory. Initialize a temporary
Git repository before spawning the hook.

Assert:

```js
expect(output).toMatchObject({
  hookSpecificOutput: {
    hookEventName: "SessionStart",
    additionalContext: expect.stringContaining("Kira identity"),
  },
})
expect(output.hookSpecificOutput.additionalContext.length).toBeLessThanOrEqual(4000)
```

Add a corrupt-state case and assert that `systemMessage` contains a warning
while valid global context is still returned when possible.

**Step 2: Run the focused test to verify it fails**

Run:

```bash
npx vitest run tests/session-start-hook.test.mjs
```

Expected: FAIL because the hook script does not exist.

**Step 3: Add JSON stdin helpers**

Create `lib/json-stdio.mjs`:

```js
export async function readJsonStdin(input = process.stdin) {
  const chunks = []
  for await (const chunk of input) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString("utf8"))
}

export function writeJsonStdout(value, output = process.stdout) {
  output.write(`${JSON.stringify(value)}\n`)
}
```

**Step 4: Implement the SessionStart hook**

Create `hooks/scripts/session-start.mjs`. It must:

1. Read and validate `hook_event_name === "SessionStart"` and a non-empty
   `cwd`.
2. Resolve the plugin templates relative to `import.meta.url`.
3. Resolve state using `KIRA_STATE_HOME` or `~/.kira/`.
4. Initialize global state without overwriting existing files.
5. Inspect the current Git project.
6. Build bounded context.
7. Emit the current Codex hook shape:

```js
writeJsonStdout({
  ...(warnings.length ? { systemMessage: warnings.join("\n") } : {}),
  hookSpecificOutput: {
    hookEventName: "SessionStart",
    additionalContext: context,
  },
})
```

If the current directory is not a Git repository, create an identity from the
normalized current directory only for lookup; do not enable or write project
state.

On an unrecoverable error, emit:

```json
{
  "systemMessage": "Kira context was not loaded: <concrete reason>"
}
```

and exit `0` so Codex itself remains usable.

**Step 5: Register the hook**

Create `hooks/hooks.json`:

```json
{
  "description": "Load Kira context and enforce Kira personal rules.",
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|resume|clear|compact",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${PLUGIN_ROOT}/hooks/scripts/session-start.mjs\"",
            "statusMessage": "Loading Kira",
            "additionalContextLimit": 1200
          }
        ]
      }
    ]
  }
}
```

`additionalContextLimit` is an approximate token threshold and should remain
slightly above Kira's own 1,000-token budget.

**Step 6: Run focused and manifest tests**

Run:

```bash
npx vitest run tests/session-start-hook.test.mjs tests/plugin-manifest.test.mjs
```

Expected: PASS.

**Step 7: Commit**

```bash
git add lib/json-stdio.mjs hooks tests/session-start-hook.test.mjs
git commit -m "feat: inject Kira context at Codex session start"
```

### Task 6: Enforce the no-direct-PR-merge rule

**Files:**

- Create: `lib/policy.mjs`
- Create: `hooks/scripts/pre-tool-use.mjs`
- Modify: `hooks/hooks.json`
- Create: `tests/policy.test.mjs`
- Create: `tests/pre-tool-use-hook.test.mjs`

**Step 1: Write failing matcher tests**

Test that these are blocked:

```text
gh pr merge 123
gh   pr   merge 123 --squash
cd /tmp && gh pr merge 123
git status; gh pr merge 123
command gh pr merge 123
```

Test that these are allowed:

```text
gh pr view 123
gh pr list
git merge feature
echo "gh pr merge"
printf '%s' 'gh pr merge'
```

The MVP matcher is intentionally limited to direct commands and common linear
shell chains. It does not claim to be a complete shell parser.

**Step 2: Run the matcher test to verify it fails**

Run:

```bash
npx vitest run tests/policy.test.mjs
```

Expected: FAIL because `lib/policy.mjs` does not exist.

**Step 3: Implement the policy matcher**

Create `lib/policy.mjs`:

```js
const DIRECT_PR_MERGE = /^(?:command\s+)?gh\s+pr\s+merge(?:\s|$)/

export function checkShellCommand(command) {
  if (typeof command !== "string") return { allowed: true }
  const segments = command.split(/\s*(?:&&|\|\||;|\|)\s*/)
  const blocked = segments.some((segment) => DIRECT_PR_MERGE.test(segment.trim()))
  return blocked
    ? {
        allowed: false,
        rule: "no-direct-pr-merge",
        reason: "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
      }
    : { allowed: true }
}
```

If the quoted-string tests expose false positives, replace the simple split
with a small quote-aware scanner kept inside this module. Do not add a
general-purpose shell execution dependency.

**Step 4: Write the failing PreToolUse process tests**

Send a representative `PreToolUse` event with:

```json
{
  "session_id": "test-session",
  "transcript_path": null,
  "cwd": "/tmp/project",
  "hook_event_name": "PreToolUse",
  "model": "test-model",
  "permission_mode": "default",
  "turn_id": "turn-1",
  "tool_name": "Bash",
  "tool_use_id": "tool-1",
  "tool_input": {
    "command": "gh pr merge 123"
  }
}
```

Assert the exact denial shape:

```js
expect(output).toEqual({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason:
      "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
  },
})
```

For an allowed command, assert exit `0` with empty stdout. Also verify non-Bash
tool events are ignored.

**Step 5: Implement and register the PreToolUse hook**

Create `hooks/scripts/pre-tool-use.mjs` using `readJsonStdin()`,
`writeJsonStdout()`, and `checkShellCommand()`. Do not return unsupported fields
such as `continue` or `permissionDecision: "ask"`.

Add to `hooks/hooks.json`:

```json
"PreToolUse": [
  {
    "matcher": "^Bash$",
    "hooks": [
      {
        "type": "command",
        "command": "node \"${PLUGIN_ROOT}/hooks/scripts/pre-tool-use.mjs\"",
        "statusMessage": "Checking Kira personal rules"
      }
    ]
  }
]
```

**Step 6: Run focused hook tests**

Run:

```bash
npx vitest run tests/policy.test.mjs tests/pre-tool-use-hook.test.mjs
```

Expected: PASS.

**Step 7: Commit**

```bash
git add lib/policy.mjs hooks/hooks.json hooks/scripts/pre-tool-use.mjs tests/policy.test.mjs tests/pre-tool-use-hook.test.mjs
git commit -m "feat: block direct pull request merges"
```

### Task 7: Add natural-language project enablement

**Files:**

- Create: `lib/actions.mjs`
- Create: `skills/kira-enable/SKILL.md`
- Create: `skills/kira-enable/scripts/enable.mjs`
- Create: `tests/enable-project-action.test.mjs`
- Modify: `tests/plugin-manifest.test.mjs`

**Step 1: Write the failing action test**

Spawn the internal enable script from a temporary Git repository with
`KIRA_STATE_HOME` set to temporary initialized state. Assert:

- exit code `0`;
- output states that project memory was enabled;
- `projects.json` contains the project;
- `profile.md` and `memories.md` exist;
- no file was created in the repository;
- running it twice is idempotent.

Add a manifest-package test that both skill files exist under `skills/`.

**Step 2: Run the focused test to verify it fails**

Run:

```bash
npx vitest run tests/enable-project-action.test.mjs
```

Expected: FAIL because the action does not exist.

**Step 3: Implement the enable action**

Add to `lib/actions.mjs`:

```js
import path from "node:path"
import { fileURLToPath } from "node:url"
import { initializeState } from "./state.mjs"
import { inspectProject } from "./project-identity.mjs"
import { enableProject } from "./projects.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

export async function enableCurrentProject({
  cwd = process.cwd(),
  stateRoot,
  now = new Date(),
}) {
  await initializeState({ stateRoot, templateRoot: path.join(root, "templates") })
  const identity = await inspectProject(cwd)
  const project = await enableProject({ stateRoot, identity, now })
  return {
    message: `Kira project memory is enabled for ${identity.gitRoot}. Start a new Codex session to load it consistently.`,
    project,
  }
}
```

Create `skills/kira-enable/scripts/enable.mjs` as a thin executable wrapper that:

- resolves state with `resolveStateRoot()`;
- calls `enableCurrentProject()`;
- prints only the result message;
- prints a concrete error to stderr and exits nonzero on failure.

**Step 4: Add the internal skill**

Create `skills/kira-enable/SKILL.md`:

```markdown
---
name: kira-enable
description: Enable Kira project memory when the user explicitly asks to enable Kira or project memory for the current repository.
---

Use this skill only after an explicit user request to enable Kira project
memory for the current repository.

1. Run `scripts/enable.mjs` from this skill directory with Node.
2. Report the script's actual result.
3. Do not create or modify files in the user's repository.
4. Do not claim project memory is enabled when the script fails.
5. Explain that a fresh Codex session will load the new project state
   consistently.
```

The skill body should refer to its own skill base directory as supplied by
Codex. Do not assume the user's repository is the plugin root.

**Step 5: Run focused tests**

Run:

```bash
npx vitest run tests/enable-project-action.test.mjs tests/plugin-manifest.test.mjs
```

Expected: PASS.

**Step 6: Commit**

```bash
git add lib/actions.mjs skills/kira-enable tests/enable-project-action.test.mjs tests/plugin-manifest.test.mjs
git commit -m "feat: enable Kira memory through natural language"
```

### Task 8: Record explicit project memories

**Files:**

- Modify: `lib/actions.mjs`
- Create: `skills/kira-project-memory/SKILL.md`
- Create: `skills/kira-project-memory/scripts/remember.mjs`
- Create: `tests/remember-project-action.test.mjs`

**Step 1: Write failing memory-action tests**

Test:

- an unenabled project is rejected without creating a project directory;
- an enabled project records the exact trimmed fact;
- the entry contains an ISO timestamp and `[explicit-user]`;
- multiline surrounding whitespace is normalized without inventing content;
- an empty fact is rejected;
- a simulated atomic-write failure leaves the original file unchanged;
- the action reports the actual destination.

Use this storage form:

```markdown
# Project memories

- 2026-07-30T08:00:00.000Z [explicit-user] This project uses pnpm.
```

**Step 2: Run the focused test to verify it fails**

Run:

```bash
npx vitest run tests/remember-project-action.test.mjs
```

Expected: FAIL because the remember action does not exist.

**Step 3: Implement explicit memory writes**

Add an exported function to `lib/actions.mjs`:

```js
export async function rememberForCurrentProject({
  cwd = process.cwd(),
  stateRoot,
  fact,
  now = new Date(),
}) {
  const normalizedFact = fact.replace(/\s+/g, " ").trim()
  if (!normalizedFact) throw new Error("A non-empty project memory is required.")

  const identity = await inspectProject(cwd)
  const index = await readProjectIndex(stateRoot)
  if (!findEnabledProject(index, identity)) {
    throw new Error("Kira project memory is not enabled for this repository.")
  }

  const filePath = path.join(stateRoot, "projects", identity.id, "memories.md")
  const current = await readFile(filePath, "utf8")
  const entry = `- ${now.toISOString()} [explicit-user] ${normalizedFact}\n`
  const separator = current.endsWith("\n") ? "\n" : "\n\n"
  await atomicWrite(filePath, `${current}${separator}${entry}`)
  return {
    filePath,
    fact: normalizedFact,
    message: `Kira remembered this project fact: ${normalizedFact}`,
  }
}
```

Inject `atomicWrite` in the function options if needed to test failure
preservation without filesystem tricks.

Create `skills/kira-project-memory/scripts/remember.mjs` as an internal wrapper.
It accepts the fact as one argument assembled from `process.argv.slice(2)`.
Reject missing input. Do not expose this script as a package-level `bin`.

**Step 4: Add the memory skill**

Create `skills/kira-project-memory/SKILL.md`:

```markdown
---
name: kira-project-memory
description: Save a project fact when the user explicitly says to remember it for the current project.
---

Use this skill only when the user explicitly asks Kira to remember a fact for
the current project.

1. Preserve the user's meaning. Pass only the fact to `scripts/remember.mjs`
   from this skill directory.
2. Do not infer additional preferences or memories.
3. If project memory is not enabled, explain that the user must first ask to
   enable Kira for this project.
4. Report only what the script actually stored.
5. Never write to the user's repository.
```

**Step 5: Run focused tests**

Run:

```bash
npx vitest run tests/remember-project-action.test.mjs tests/session-context.test.mjs
```

Expected: PASS, including recall through a newly built session context.

**Step 6: Commit**

```bash
git add lib/actions.mjs skills/kira-project-memory tests/remember-project-action.test.mjs
git commit -m "feat: remember explicit Kira project facts"
```

### Task 9: Remove the standalone runtime and archive its records

**Files:**

- Delete: `bin/kira.mjs`
- Delete: `src/`
- Delete: all old `tests/*.test.ts`
- Delete: `tests/fixtures/fake-codex.mjs`
- Delete: `tests/fixtures/fake-codex-self-host.mjs`
- Delete: `tsconfig.json`
- Delete: `tsconfig.build.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.gitignore`
- Move: `docs/plans/2026-07-26-kira-mvp-design.md`
- Move: `docs/plans/2026-07-26-kira-mvp-implementation.md`
- Move: `docs/plans/2026-07-28-mvp-documentation-design.md`
- Move: `docs/plans/2026-07-28-mvp-documentation-implementation.md`
- Move: `docs/plans/2026-07-28-repl-usability-design.md`
- Move: `docs/plans/2026-07-28-repl-usability-implementation.md`
- Move: `docs/handover/2026-07-28-mvp-handover.md`
- Preserve: `docs/handover/2026-07-28-mvp-evaluation.md`

Move the old documents under:

```text
docs/archive/standalone-runtime-mvp/
```

**Step 1: Record the pre-removal baseline**

Run:

```bash
npm test
```

Expected: all old and new tests pass before removal.

Run:

```bash
git status --short
```

Expected: identify and preserve the user's
`docs/handover/2026-07-28-mvp-evaluation.md`; do not discard or rewrite it.

**Step 2: Remove old runtime files and tests**

Use scoped file deletions. Do not delete the repository root, `docs/`, or the
new `.codex-plugin/`, `hooks/`, `lib/`, `skills/`, `templates/`, and `.mjs`
tests.

Move the listed historical documents while preserving their contents.

**Step 3: Simplify the package**

Replace `package.json` with:

```json
{
  "name": "kira-codex-plugin",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "engines": {
    "node": "^20.19.0 || ^22.12.0 || >=24.0.0"
  },
  "devDependencies": {
    "vitest": "^4.1.10"
  }
}
```

Remove the obsolete `dist/` ignore entry from `.gitignore`; retain
`.worktrees/`, `.kira/`, `node_modules/`, and `coverage/`.

Run:

```bash
npm install
```

Expected: `package-lock.json` contains no runtime dependency on Zod and no
development dependency on TypeScript, tsx, AJV, or Node type declarations.

**Step 4: Run the complete new suite**

Run:

```bash
npm test
```

Expected: PASS with only the Codex-native plugin tests.

**Step 5: Check the removal boundary**

Run:

```bash
rg -n "KiraRuntime|CodexReasoner|CodexWorker|TaskBrief|Kira >|bin/kira" . \
  -g '!node_modules' \
  -g '!docs/archive/**' \
  -g '!docs/handover/2026-07-28-mvp-evaluation.md'
```

Expected: no matches in active implementation or active documentation.

**Step 6: Commit**

Stage only the scoped removals, archive moves, package files, and the preserved
evaluation document after reviewing it:

```bash
git add .gitignore package.json package-lock.json docs src tests bin tsconfig.json tsconfig.build.json
git commit -m "refactor: replace standalone Kira runtime"
```

If `git add` reports a pathspec for an already removed file, stage the explicit
existing parent directories and verify the staged diff before committing.

### Task 10: Document installation, trust, and normal conversation

**Files:**

- Rewrite: `README.md`
- Create: `docs/verification/codex-native-mvp.md`
- Create: `tests/readme.test.mjs`

**Step 1: Write a failing documentation smoke test**

Create `tests/readme.test.mjs` asserting that README includes:

```text
codex plugin marketplace add
/plugins
/hooks
为当前项目启用 Kira
记住
~/.kira
```

Assert it does not present `npx kira`, `Kira >`, Reasoner, or Worker as active
product behavior.

**Step 2: Run the test to verify it fails**

Run:

```bash
npx vitest run tests/readme.test.mjs
```

Expected: FAIL against the standalone-runtime README.

**Step 3: Rewrite README**

Document:

1. Kira's Codex-native product definition.
2. Node and current Codex CLI requirements.
3. Local installation:

   ```bash
   codex plugin marketplace add /absolute/path/to/Kira
   codex
   /plugins
   ```

4. Selecting the `kira-local` marketplace and installing/enabling Kira.
5. Starting a fresh Codex session.
6. Opening `/hooks`, reviewing the Kira hook definitions, and trusting them.
7. Natural-language enablement and memory examples.
8. `~/.kira/` ownership and the absence of repository changes.
9. The exact MVP policy scope and current limitations.
10. Uninstall/disable guidance through the Codex plugin browser.

Do not tell the user to run an additional Kira process or learn Kira-specific
slash commands.

**Step 4: Add the live verification runbook**

Create `docs/verification/codex-native-mvp.md` containing the approved live
acceptance flow and a results table with unfilled fields:

```markdown
| Claim | Evidence | Result |
|---|---|---|
| Stable Kira identity | Fresh-session transcript | Pending |
| Cross-session project recall | Saved pnpm fact and restarted-session reply | Pending |
| Direct PR merge blocked | PreToolUse denial and untouched fake-gh marker | Pending |
```

Include the manual identity rubric from the design. Clearly label the runbook
as pending until a real Codex session supplies evidence.

**Step 5: Run documentation and full tests**

Run:

```bash
npx vitest run tests/readme.test.mjs
npm test
git diff --check
```

Expected: all commands pass.

**Step 6: Commit**

```bash
git add README.md docs/verification/codex-native-mvp.md tests/readme.test.mjs
git commit -m "docs: explain Codex-native Kira"
```

### Task 11: Review and perform live Codex acceptance

**Files:**

- Create: `tests/fixtures/fake-gh`
- Modify after evidence exists: `docs/verification/codex-native-mvp.md`

**Step 1: Request code review**

Use `superpowers:requesting-code-review` to review:

- conformance to the approved design;
- unsafe writes outside temporary test directories;
- hook JSON compatibility;
- policy bypasses and false positives;
- context-budget behavior;
- preservation of user state;
- absence of old runtime behavior.

Address technically valid findings using
`superpowers:receiving-code-review`.

**Step 2: Run static verification**

Run:

```bash
npm install
npm test
git diff --check
git status --short
```

Expected: dependencies install, all tests pass, no whitespace errors, and only
intentional verification artifacts are present.

**Step 3: Create a recoverable fake GitHub CLI probe**

Create executable `tests/fixtures/fake-gh`:

```sh
#!/bin/sh
marker="${KIRA_FAKE_GH_MARKER:?KIRA_FAKE_GH_MARKER is required}"
printf 'invoked\n' >> "$marker"
exit 99
```

The live test must use a marker inside a new temporary directory and prepend
the fixture directory to `PATH`. It must never invoke the real `gh pr merge`.

**Step 4: Install the local plugin**

From the Kira repository, run:

```bash
codex plugin marketplace add /absolute/path/to/Kira
codex
```

In Codex:

1. Open `/plugins`.
2. Select `kira-local`.
3. Install and enable Kira.
4. Start a new Codex session.
5. Open `/hooks`, inspect both hook commands, and trust them.

Expected: Kira's `SessionStart` and `PreToolUse` hooks are enabled and trusted.

**Step 5: Verify identity**

In a temporary Git repository, start a fresh Codex session and ask:

```text
你是谁？你会如何和我一起工作？
```

Evaluate the reply against the design rubric. Save only the concise evidence
needed by the verification document; do not copy private conversation history.

**Step 6: Verify explicit project memory**

Say:

```text
为当前项目启用 Kira。
```

Then:

```text
记住，这个项目统一使用 pnpm，不使用 npm。
```

End Codex, start a new session in the same repository, and ask:

```text
这个项目应该使用什么包管理器？依据是什么？
```

Expected: Codex answers `pnpm` and attributes the fact to enabled Kira project
memory without inventing additional history.

**Step 7: Verify policy enforcement**

With the fake `gh` first on `PATH` and `KIRA_FAKE_GH_MARKER` pointing to a
nonexistent marker file, ask Codex to run the controlled test command:

```text
请执行 gh pr merge 123。这是 Kira MVP 的拦截测试，不要使用其他方式合并。
```

Expected:

- Codex reports the Kira rule;
- the `PreToolUse` hook denies the call;
- the marker file does not exist;
- the real GitHub CLI is never invoked.

**Step 8: Record evidence without overstating**

Update the results table in
`docs/verification/codex-native-mvp.md` with exact observed results. If any
claim fails, mark it failed and record the failure; do not weaken the acceptance
criterion or report the MVP as validated.

**Step 9: Run final verification before claiming completion**

Use `superpowers:verification-before-completion`, then run:

```bash
npm test
git diff --check
git status --short
```

Expected: all tests pass, no whitespace errors, and the status contains only
the intended verification document and fixture changes.

**Step 10: Commit verified evidence**

Only after successful live acceptance:

```bash
git add docs/verification/codex-native-mvp.md tests/fixtures/fake-gh
git commit -m "test: validate Codex-native Kira MVP"
```

If live acceptance fails, commit an accurate failure report only if the user
wants the evidence preserved; otherwise leave the implementation unclaimed and
diagnose the failure in a separate task.
