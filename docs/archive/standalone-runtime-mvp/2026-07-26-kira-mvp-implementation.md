# Kira MVP Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a terminal-first Kira runtime that uses isolated Codex CLI sessions for conversation/reasoning and coding work, verifies worker claims against the Git workspace, and can later ask its worker to add `/status` to itself.

**Architecture:** A deterministic TypeScript runtime owns the REPL, session state, permissions, delegation, and evidence collection. A persistent read-only Codex reasoner returns schema-constrained decisions; an isolated workspace-write Codex worker handles each engineering task. All external processes sit behind injectable interfaces so unit and integration tests do not require a live model.

**Tech Stack:** Node.js (`^20.19.0 || ^22.12.0 || >=24.0.0`), TypeScript, npm, Zod, Vitest, Node built-ins (`child_process`, `readline`, `fs`, `crypto`)

---

## Ground Rules

- Follow `@superpowers:test-driven-development` for every implementation task.
- Run the focused failing test before writing production code.
- Never run Codex with `danger-full-access` or bypass flags.
- Never reset, clean, checkout, or overwrite a dirty user worktree.
- Keep Reasoner and Worker session IDs separate.
- Treat model output as untrusted until Zod validation succeeds.
- Treat Worker claims as untrusted until Git and command evidence agree.
- Commit after every task.

### Task 1: Bootstrap the TypeScript CLI project

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `tsconfig.build.json`
- Create: `src/version.ts`
- Create: `tests/version.test.ts`

**Step 1: Write the failing test**

```ts
// tests/version.test.ts
import { describe, expect, it } from "vitest";
import { KIRA_VERSION } from "../src/version.js";

describe("KIRA_VERSION", () => {
  it("starts at the MVP version", () => {
    expect(KIRA_VERSION).toBe("0.0.1");
  });
});
```

**Step 2: Create package and TypeScript configuration**

```json
{
  "name": "kira-agent",
  "version": "0.0.1",
  "private": true,
  "type": "module",
  "bin": {
    "kira": "./dist/cli.js"
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "dev": "tsx src/cli.ts",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "engines": {
    "node": "^20.19.0 || ^22.12.0 || >=24.0.0"
  },
  "dependencies": {
    "zod": "^4.4.3"
  },
  "devDependencies": {
    "@types/node": "^20.19.0",
    "tsx": "^4.23.1",
    "typescript": "^7.0.2",
    "vitest": "^4.1.10"
  }
}
```

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts", "tests/**/*.ts"]
}
```

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "rootDir": "src",
    "outDir": "dist",
    "noEmit": false
  },
  "include": ["src/**/*.ts"],
  "exclude": ["tests/**/*.ts"]
}
```

**Step 3: Install dependencies**

Run:

```bash
npm install
```

Expected: `package-lock.json` is created and installation exits `0`.

**Step 4: Run the test to verify it fails**

Run:

```bash
npm test -- tests/version.test.ts
```

Expected: FAIL because `src/version.ts` does not exist.

**Step 5: Write the minimal implementation**

```ts
// src/version.ts
export const KIRA_VERSION = "0.0.1";
```

**Step 6: Verify test, typecheck, and build**

Run:

```bash
npm test -- tests/version.test.ts
npm run typecheck
npm run build
```

Expected: all commands exit `0`.

**Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json tsconfig.build.json src/version.ts tests/version.test.ts
git commit -m "chore: bootstrap TypeScript CLI project"
```

### Task 2: Define and validate the Reasoner and Worker protocols

**Files:**
- Create: `src/protocol.ts`
- Create: `tests/protocol.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Step 1: Write failing protocol tests**

Cover:

```ts
import { describe, expect, it } from "vitest";
import {
  DecisionSchema,
  TaskBriefSchema,
  WorkerResultSchema,
} from "../src/protocol.js";

describe("DecisionSchema", () => {
  it("accepts a direct response", () => {
    expect(
      DecisionSchema.parse({ action: "respond", response: "Hello" }),
    ).toEqual({ action: "respond", response: "Hello" });
  });

  it("accepts a delegation with a complete task brief", () => {
    expect(
      DecisionSchema.parse({
        action: "delegate",
        response: "I will delegate this bounded change.",
        taskBrief: {
          title: "Add a command",
          goal: "Add /status",
          context: [],
          constraints: ["Do not push"],
          acceptanceCriteria: ["Command prints project path"],
          verificationCommands: ["npm test"],
          riskLevel: "low",
        },
      }).action,
    ).toBe("delegate");
  });

  it("rejects a delegation without acceptance criteria", () => {
    expect(() =>
      TaskBriefSchema.parse({
        title: "Bad task",
        goal: "Change things",
        context: [],
        constraints: [],
        acceptanceCriteria: [],
        verificationCommands: [],
        riskLevel: "low",
      }),
    ).toThrow();
  });
});

describe("WorkerResultSchema", () => {
  it("requires a question when input is needed", () => {
    expect(() =>
      WorkerResultSchema.parse({
        status: "needs_input",
        summary: "Blocked",
        changedFiles: [],
        verification: [],
        risks: [],
      }),
    ).toThrow();
  });
});
```

Also add wire-schema regression and parity coverage:

- Codex output schemas use a strict root object envelope with exactly one
  required property: `decision` or `result`;
- discriminated variants live under that property in `anyOf` (never root
  `oneOf`/`anyOf`, and no `oneOf` anywhere);
- every object has `additionalProperties: false`, and schemas contain no
  external `$ref`;
- Ajv compiles both schemas and validates a shared valid/invalid fixture corpus
  with the same outcome as strict Zod envelope schemas.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/protocol.test.ts
```

Expected: FAIL because `src/protocol.ts` does not exist.

**Step 3: Implement Zod schemas and inferred types**

Implement:

- `TaskBriefSchema` with non-empty `title`, `goal`, and
  `acceptanceCriteria`;
- `DecisionSchema` as a discriminated union of `respond`, `ask_user`, and
  `delegate`;
- `WorkerResultSchema` as a discriminated union so `needs_input` requires
  `question`;
- exported inferred TypeScript types;
- strict Zod envelope schemas for `{ decision: Decision }` and
  `{ result: WorkerResult }`;
- exported Codex-compatible JSON Schema plain objects with a root object
  envelope and nested `anyOf` variants. Keep these schema objects
  self-contained, avoid `oneOf` and external `$ref`, and set
  `additionalProperties: false` on every object.

Do not add protocol fields beyond the approved design.

**Step 4: Add Ajv parity validation**

Install the verified current stable Ajv release as a development dependency.
Compile both wire schemas and assert that valid and invalid fixtures have the
same result under Ajv and their corresponding Zod envelope schema.

**Step 5: Run tests and typecheck**

Run:

```bash
npm test -- tests/protocol.test.ts
npm run typecheck
```

Expected: PASS and exit `0`.

**Step 6: Commit**

```bash
git add package.json package-lock.json src/protocol.ts tests/protocol.test.ts \
  docs/plans/2026-07-26-kira-mvp-implementation.md
git commit -m "feat: define Kira agent protocols"
```

### Task 3: Add atomic local session persistence

**Files:**
- Create: `src/session-store.ts`
- Create: `tests/session-store.test.ts`

**Step 1: Write failing tests**

Use a temporary directory from `fs.mkdtemp` and test:

- creating a session writes `.kira/sessions/<id>/session.json`;
- updating a session preserves its ID and appends turns;
- `current-session` contains the active ID;
- loading the active session returns the saved data;
- no `.tmp` file remains after a successful write;
- malformed JSON returns a typed `SessionStoreError` rather than raw parser
  output.

Minimum state:

```ts
interface KiraSession {
  id: string;
  cwd: string;
  reasonerThreadId?: string;
  currentTaskId?: string;
  status: "idle" | "reasoning" | "working" | "verifying" | "failed";
  turns: Array<{
    role: "user" | "kira";
    text: string;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}
```

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/session-store.test.ts
```

Expected: FAIL because the store is missing.

**Step 3: Implement the minimal store**

Implement `SessionStore` with:

- a constructor accepting the project root;
- `create(cwd)`;
- `load(id)`;
- `loadCurrent()`;
- `save(session)`;
- atomic JSON writes using a sibling temporary file followed by `rename`;
- `events.jsonl` append support for later Runtime events.

Use `crypto.randomUUID()` for IDs. Do not add a database or locking layer.

**Step 4: Run focused and full tests**

Run:

```bash
npm test -- tests/session-store.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/session-store.ts tests/session-store.test.ts
git commit -m "feat: persist Kira sessions atomically"
```

### Task 4: Inspect Git workspaces without modifying them

**Files:**
- Create: `src/process.ts`
- Create: `src/git/workspace-inspector.ts`
- Create: `tests/workspace-inspector.test.ts`

**Step 1: Write failing tests**

Create a temporary Git repository in each test. Configure repository-local test
identity before committing.

Test:

- `captureBaseline()` returns clean status and an empty changed-file set;
- pre-existing dirty files are recorded;
- `compare(baseline)` reports only changes added after the baseline;
- paths with spaces are parsed correctly using NUL-delimited Git output;
- `diffCheck()` reports whitespace errors without changing files;
- a non-Git directory returns a typed error.

Define a small injectable process interface:

```ts
interface CommandRunner {
  run(command: string, args: string[], options: {
    cwd: string;
    timeoutMs?: number;
    stdin?: string;
    env?: NodeJS.ProcessEnv;
  }): Promise<CommandResult>;
}
```

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/workspace-inspector.test.ts
```

Expected: FAIL because the inspector is missing.

**Step 3: Implement process execution and workspace inspection**

Implement:

- `NodeCommandRunner` using `spawn` with `shell: false`;
- bounded stdout/stderr capture;
- timeout termination;
- `WorkspaceInspector.captureBaseline()`;
- `WorkspaceInspector.compare(baseline)`;
- `WorkspaceInspector.diffCheck()`.

Use porcelain v1 `-z` or porcelain v2 `-z`; never parse human-formatted
`git status`.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/workspace-inspector.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/process.ts src/git/workspace-inspector.ts tests/workspace-inspector.test.ts
git commit -m "feat: inspect Git workspace evidence"
```

### Task 5: Parse Codex JSONL and provide a testable Codex process client

**Files:**
- Create: `src/codex/jsonl.ts`
- Create: `src/codex/client.ts`
- Create: `tests/fixtures/fake-codex.mjs`
- Create: `tests/codex-client.test.ts`

**Step 1: Write failing parser and client tests**

Test:

- extracts `thread_id` from `thread.started`;
- records `turn.completed`;
- records `turn.failed` and `error`;
- ignores unknown event types while preserving them in raw events;
- rejects malformed JSONL with line number information;
- starts the executable with `shell: false`;
- sends the prompt through stdin;
- returns stdout events, stderr, exit code, thread ID, and final response;
- terminates on timeout;
- enforces a maximum captured-output size.

The fake executable should emit deterministic JSONL selected by an environment
variable such as `FAKE_CODEX_SCENARIO`.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/codex-client.test.ts
```

Expected: FAIL because the Codex modules are missing.

**Step 3: Implement the JSONL parser and process client**

The client accepts:

```ts
interface CodexRunRequest {
  cwd: string;
  prompt: string;
  sandbox: "read-only" | "workspace-write";
  outputSchemaPath: string;
  resumeThreadId?: string;
  timeoutMs: number;
}
```

For a new run, construct arguments equivalent to:

```text
codex exec --json --sandbox <sandbox> -C <cwd> --output-schema <path> -
```

For a resumed reasoner run, construct arguments equivalent to:

```text
codex exec resume --json --output-schema <path> <thread-id> -
```

Do not use a shell. Do not include bypass flags. Capture the final agent message
from the JSONL stream and validate that the process exits successfully.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/codex-client.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/codex/jsonl.ts src/codex/client.ts tests/fixtures/fake-codex.mjs tests/codex-client.test.ts
git commit -m "feat: add testable Codex process client"
```

### Task 6: Build the isolated Codex Reasoner

**Files:**
- Create: `src/prompts/kira.ts`
- Create: `src/prompts/reasoner.ts`
- Create: `src/schema-files.ts`
- Create: `src/reasoners/reasoner.ts`
- Create: `src/reasoners/codex-reasoner.ts`
- Create: `tests/codex-reasoner.test.ts`

**Step 1: Write failing tests**

With a fake `CodexClient`, test:

- the first turn starts a read-only Codex thread;
- later turns resume the stored reasoner thread;
- the prompt contains Kira's concise identity, current workspace facts, recent
  turns, and the new user message;
- invalid structured output triggers exactly one repair request;
- a second invalid response returns a typed error;
- a valid `respond`, `ask_user`, or `delegate` decision is parsed with Zod;
- the Reasoner never requests `workspace-write`.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/codex-reasoner.test.ts
```

Expected: FAIL because the Reasoner is missing.

**Step 3: Implement prompts, schema-file lifecycle, and Reasoner**

The Kira identity must remain concise:

- form an independent judgment before recommending action;
- state reasons rather than reflexively agreeing;
- respect current repository evidence over assumptions;
- reduce user context switching;
- do not claim work happened without evidence.

The Reasoner prompt must state that it can only return the structured Decision.
`SchemaFileManager` writes stable schema files under the Kira runtime directory,
not random files inside the user's source tree.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/codex-reasoner.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/prompts src/schema-files.ts src/reasoners tests/codex-reasoner.test.ts
git commit -m "feat: add persistent read-only Codex reasoner"
```

### Task 7: Build the isolated Codex coding worker

**Files:**
- Create: `src/prompts/worker.ts`
- Create: `src/workers/worker.ts`
- Create: `src/workers/codex-worker.ts`
- Create: `tests/codex-worker.test.ts`

**Step 1: Write failing tests**

Test:

- each new task starts a fresh thread with `workspace-write`;
- the prompt contains only the TaskBrief and operational constraints, not the
  Kira transcript;
- Worker output is parsed with `WorkerResultSchema`;
- invalid output is reported as failure rather than trusted;
- no Codex argument contains `danger-full-access`, bypass, push, or approval
  suppression;
- a repair turn resumes only that task's Worker thread.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/codex-worker.test.ts
```

Expected: FAIL because the Worker is missing.

**Step 3: Implement the Worker adapter**

Expose:

```ts
interface CodingWorker {
  run(task: TaskBrief, context: WorkerContext): Promise<WorkerExecution>;
  continue(
    threadId: string,
    instruction: string,
    context: WorkerContext,
  ): Promise<WorkerExecution>;
}
```

The Worker prompt must:

- prohibit push, deploy, broad deletion, and out-of-workspace writes;
- require focused changes;
- require declared verification commands;
- require a structured WorkerResult;
- tell the Worker to return `needs_input` instead of guessing.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/codex-worker.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/prompts/worker.ts src/workers tests/codex-worker.test.ts
git commit -m "feat: add isolated Codex coding worker"
```

### Task 8: Implement deterministic delegation policy and evidence collection

**Files:**
- Create: `src/policy.ts`
- Create: `src/evidence.ts`
- Create: `tests/policy.test.ts`
- Create: `tests/evidence.test.ts`

**Step 1: Write failing policy tests**

Allow only low- and medium-risk tasks whose constraints and verification remain
inside the workspace. Deny or require user confirmation for task briefs that
mention:

- push, publish, release, deploy, production;
- credentials, secrets, tokens;
- deleting repositories or broad directories;
- writes outside the workspace;
- `danger-full-access` or bypass.

Return a structured policy decision with a user-readable reason.

**Step 2: Write failing evidence tests**

Test:

- actual changed files override Worker-declared changed files;
- no diff plus `completed` becomes inconsistent;
- failed exit or JSONL failure event prevents success;
- `git diff --check` failure is included;
- verification commands run exactly as argument arrays, never through a shell;
- command output is truncated to a safe bound;
- evidence distinguishes pre-existing dirty files from Worker changes.

Represent verification commands as parsed executable plus arguments before
execution. Reject shell control operators (`;`, `&&`, `||`, redirects,
substitutions) in the MVP.

**Step 3: Run the tests to verify they fail**

Run:

```bash
npm test -- tests/policy.test.ts tests/evidence.test.ts
```

Expected: FAIL because policy and evidence modules are missing.

**Step 4: Implement policy and evidence collector**

Keep policy deterministic and explicit. Do not call a model from the policy
module.

**Step 5: Run focused and full verification**

Run:

```bash
npm test -- tests/policy.test.ts tests/evidence.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 6: Commit**

```bash
git add src/policy.ts src/evidence.ts tests/policy.test.ts tests/evidence.test.ts
git commit -m "feat: enforce delegation policy and evidence checks"
```

### Task 9: Implement the Kira Runtime state machine

**Files:**
- Create: `src/runtime.ts`
- Create: `tests/runtime.test.ts`

**Step 1: Write failing state-machine tests**

Use fake Reasoner, Worker, Store, Inspector, and EvidenceCollector. Test:

- `respond` returns text without calling Worker;
- `ask_user` returns the question without calling Worker;
- allowed `delegate` transitions through `reasoning → working → verifying → idle`;
- denied delegation becomes a user question;
- Worker `needs_input` returns through Reasoner;
- Worker failure preserves evidence and sets `failed`;
- invalid Reasoner output does not call Worker;
- a verification failure permits one repair Worker turn only;
- Reasoner and Worker thread IDs are never assigned to each other's fields;
- every state transition is persisted and appended to `events.jsonl`.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/runtime.test.ts
```

Expected: FAIL because Runtime is missing.

**Step 3: Implement the minimum Runtime**

Expose:

```ts
class KiraRuntime {
  start(cwd: string): Promise<KiraSession>;
  handleMessage(message: string): Promise<KiraTurnResult>;
  cancelActiveTask(): Promise<void>;
}
```

The Runtime owns all state changes and builds normalized evidence for the final
Reasoner turn. It must not pass the full conversation to the Worker.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/runtime.test.ts
npm test
npm run typecheck
```

Expected: all pass.

**Step 5: Commit**

```bash
git add src/runtime.ts tests/runtime.test.ts
git commit -m "feat: orchestrate Kira reasoning and worker tasks"
```

### Task 10: Add the terminal REPL and executable CLI

**Files:**
- Create: `src/repl.ts`
- Create: `src/cli.ts`
- Create: `tests/repl.test.ts`
- Modify: `package.json`

**Step 1: Write failing REPL tests**

Inject input/output streams and a fake Runtime. Test:

- startup prints a compact Kira banner and active project;
- ordinary text is sent to `handleMessage`;
- Kira's response is printed once;
- `/exit` closes without calling Reasoner;
- EOF exits cleanly;
- first `SIGINT` during a task calls `cancelActiveTask`;
- a second `SIGINT` exits;
- unsupported slash commands get a local message and are not sent to the
  Reasoner.

Do not implement `/status`; it is the self-hosting acceptance feature.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/repl.test.ts
```

Expected: FAIL because REPL and CLI are missing.

**Step 3: Implement the REPL and dependency composition**

`src/cli.ts` must:

- resolve the current working directory;
- verify that it is a Git repository;
- locate `codex` from PATH;
- construct Store, Inspector, CodexClient, Reasoner, Worker, Runtime, and REPL;
- print actionable startup errors;
- set a non-zero exit code on fatal failure.

Add a shebang to the compiled CLI entry and update TypeScript/build
configuration if necessary so `npm link` exposes `kira`.

**Step 4: Run focused and full verification**

Run:

```bash
npm test -- tests/repl.test.ts
npm test
npm run typecheck
npm run build
```

Expected: all pass.

**Step 5: Smoke-test the built CLI without invoking Codex**

Run:

```bash
printf '/exit\n' | node dist/cli.js
```

Expected: banner appears and process exits `0`.

**Step 6: Commit**

```bash
git add src/repl.ts src/cli.ts tests/repl.test.ts package.json tsconfig.json
git commit -m "feat: add Kira terminal REPL"
```

### Task 11: Run the fake-Codex end-to-end harness

**Files:**
- Create: `tests/kira.e2e.test.ts`
- Modify: `tests/fixtures/fake-codex.mjs`

**Step 1: Write a failing end-to-end test**

The fake Codex must produce this sequence:

1. Reasoner returns `delegate` with a valid `/status`-like TaskBrief.
2. Worker creates a harmless fixture file in a temporary Git repository and
   returns `completed`.
3. Final Reasoner turn summarizes normalized evidence.

Assert:

- separate Reasoner and Worker threads were used;
- Worker received no conversation transcript;
- Runtime detected the actual new file;
- final Kira response mentions verified evidence;
- persisted Session returns to `idle`.

**Step 2: Run the test to verify it fails**

Run:

```bash
npm test -- tests/kira.e2e.test.ts
```

Expected: FAIL until the fake scenario and any missing composition hooks exist.

**Step 3: Implement only the missing harness support**

Do not add production behavior solely for the fixture. Expose dependency
injection from the CLI composition layer if needed.

**Step 4: Run the complete quality gate**

Run:

```bash
npm test
npm run typecheck
npm run build
```

Expected: all pass with zero unhandled rejections.

**Step 5: Commit**

```bash
git add tests/kira.e2e.test.ts tests/fixtures/fake-codex.mjs src
git commit -m "test: verify Kira delegation end to end"
```

### Task 12: Add operator documentation

**Files:**
- Create: `README.md`
- Create: `docs/architecture.md`

**Step 1: Write documentation**

README must include:

- product definition;
- Node and Codex prerequisites;
- `npm install`, `npm run build`, `npm link`;
- starting `kira` inside a Git repository;
- `/exit`;
- local `.kira/` state;
- permission boundary;
- current MVP limitations;
- how to run tests.

Architecture documentation must include:

- Runtime → Reasoner → Worker → Evidence flow;
- session isolation;
- protocol summaries;
- why Worker claims are not trusted;
- planned Devin CLI/ACP adapter boundary.

**Step 2: Verify documented commands**

Run:

```bash
npm install
npm test
npm run typecheck
npm run build
```

Expected: all pass.

**Step 3: Commit**

```bash
git add README.md docs/architecture.md
git commit -m "docs: document Kira MVP operation"
```

### Task 13: Perform the real Codex self-hosting acceptance

**Files:**
- Expected modification by Kira: implementation and tests chosen by its own
  valid TaskBrief
- Expected documentation update: `README.md` if `/status` is user-facing

**Step 1: Verify a clean preflight**

Run:

```bash
git status --short
npm test
npm run typecheck
npm run build
codex --version
```

Expected: clean worktree, all checks pass, Codex is available.

**Step 2: Start Kira**

Run:

```bash
npm run dev
```

Enter:

```text
请为 Kira 增加 /status 命令，用于显示项目、Git、Reasoner、Worker、
Session 和当前任务状态。先说明你的理解和边界，然后完成实现并验证。
```

Expected:

- Reasoner discusses the bounded task;
- Runtime records a valid TaskBrief;
- an isolated workspace-write Worker starts;
- Kira reports actual evidence rather than forwarding Worker prose.

**Step 3: Inspect the self-authored change**

Run:

```bash
git status --short
git diff --check
git diff
npm test
npm run typecheck
npm run build
```

Expected: `/status` implementation is focused and all checks pass.

**Step 4: Restart and verify `/status`**

Run:

```bash
npm run dev
```

Enter:

```text
/status
/exit
```

Expected: status includes project, Git, Reasoner, Worker, Session, and current
task without invoking a coding Worker.

**Step 5: Commit the self-hosted feature**

Only after reviewing the diff:

```bash
git add src tests README.md
git commit -m "feat: add self-hosted status command"
```

### Task 14: Final verification and review

**Files:**
- Modify only files required by verified review findings

**Step 1: Run all automated checks from a clean process**

Run:

```bash
npm ci
npm test
npm run typecheck
npm run build
git diff --check master...HEAD
```

Expected: all pass.

**Step 2: Use required review skills**

Invoke:

- `@superpowers:verification-before-completion`
- `@superpowers:requesting-code-review`

Review specifically for:

- shell injection;
- unsafe permission escalation;
- destructive Git behavior;
- Reasoner/Worker context leakage;
- trusting unvalidated model output;
- trusting Worker claims without evidence;
- unbounded output, retries, or timeouts;
- accidental persistence of secrets.

**Step 3: Fix only confirmed findings with TDD**

For each confirmed issue:

1. Add a failing regression test.
2. Run it and confirm the intended failure.
3. Make the smallest fix.
4. Run focused and full checks.
5. Commit with a scoped message.

**Step 4: Confirm final branch state**

Run:

```bash
git status --short
git log --oneline --decorate -15
```

Expected: clean worktree and an auditable sequence of small commits.
