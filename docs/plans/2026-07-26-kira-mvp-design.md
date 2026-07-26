# Kira MVP Design

**Date:** 2026-07-26  
**Status:** Approved  
**First implementation language:** TypeScript on Node.js

## 1. Product Definition

Kira is a standalone personal agent runtime, not a plugin embedded in Codex,
Devin, OpenCode, or another coding agent.

Kira owns:

- the user-facing conversation;
- a stable, concise collaboration identity;
- session and task state;
- judgment and planning;
- permission and risk decisions;
- delegation to specialist workers;
- independent collection of verification evidence;
- the final response to the user.

Coding agents are replaceable workers. For the MVP, Codex CLI supplies both the
reasoning model and coding worker, but the two roles use isolated sessions and
different permissions.

## 2. MVP Hypotheses

The MVP validates two hypotheses:

1. Kira can reliably delegate a software-engineering task to a coding worker,
   observe the result, verify it, and remain accountable for the outcome.
2. The user experiences Kira as a thoughtful working partner rather than a thin
   command wrapper.

Long-term memory, self-evolution, multiple concurrent workers, and a graphical
interface are outside the MVP.

## 3. User Experience

Kira starts as a terminal REPL from a project directory:

```bash
cd <project>
kira
```

The initial handwritten version supports normal conversation and `/exit`.
Kira discusses a requested change, forms its own judgment, asks for missing
information when necessary, and delegates bounded coding work.

The first self-hosting acceptance task is for Kira to implement its own
`/status` command. The command should report:

- project path;
- Git state;
- active reasoner and availability;
- active worker and availability;
- Kira session identifier;
- current task state.

## 4. Chosen Architecture

The selected architecture is a deterministic runtime managing isolated logical
sessions:

```text
Kira Runtime
├── REPL
├── Session Store
├── Orchestrator
├── Workspace Inspector
├── CodexReasoner
│   └── persistent reasoner thread, read-only
└── CodexWorker
    └── one isolated thread per engineering task, workspace-write
```

Rejected alternatives:

- One Codex session for conversation and coding: too close to a CLI wrapper and
  does not validate role or permission separation.
- New stateless processes for every turn: simple, but loses conversational
  continuity and repeatedly reinjects identity and history.

The Reasoner may recommend an action, but the Runtime decides whether that
action is valid and allowed. The Worker never speaks directly to the user.

## 5. Proposed Source Layout

```text
src/
├── cli.ts
├── repl.ts
├── runtime.ts
├── protocol.ts
├── session-store.ts
├── prompts/
│   ├── kira.ts
│   ├── reasoner.ts
│   └── worker.ts
├── reasoners/
│   └── codex-reasoner.ts
├── workers/
│   └── codex-worker.ts
└── git/
    └── workspace-inspector.ts
```

Runtime data is local and ignored by Git:

```text
.kira/
├── current-session
└── sessions/
    └── <session-id>/
        ├── session.json
        ├── events.jsonl
        └── tasks/
            └── <task-id>.json
```

## 6. Turn Data Flow

```text
1. User enters a message in the REPL.
2. Runtime gathers cwd, Git state, session summary, recent conversation,
   and current task state.
3. CodexReasoner runs with read-only permissions.
4. Reasoner returns a schema-constrained Decision.
5. Runtime validates the Decision and applies deterministic policy.
6. If delegation is allowed, Runtime records a Git baseline and starts an
   isolated CodexWorker task.
7. Worker returns a schema-constrained WorkerResult.
8. Runtime collects the actual Git diff and verification evidence.
9. Reasoner receives normalized evidence and writes Kira's final response.
10. Runtime persists the turn and task state.
```

## 7. Core Protocols

### Decision

```ts
type Decision =
  | {
      action: "respond";
      response: string;
    }
  | {
      action: "ask_user";
      question: string;
      reason: string;
    }
  | {
      action: "delegate";
      response: string;
      taskBrief: TaskBrief;
    };
```

### TaskBrief

```ts
interface TaskBrief {
  title: string;
  goal: string;
  context: string[];
  constraints: string[];
  acceptanceCriteria: string[];
  verificationCommands: string[];
  riskLevel: "low" | "medium" | "high";
}
```

### WorkerResult

```ts
interface WorkerResult {
  status: "completed" | "failed" | "needs_input";
  summary: string;
  changedFiles: string[];
  verification: Array<{
    command: string;
    passed: boolean;
    output: string;
  }>;
  risks: string[];
  question?: string;
}
```

The protocols are validated at runtime. Worker claims are treated as untrusted
until compared with the workspace and process evidence.

## 8. Permissions

The MVP has two execution levels:

| Level | Role | Allowed behavior |
|---|---|---|
| `READ` | Reasoner | Read-only repository analysis and structured decisions |
| `WORKSPACE_WRITE` | Worker | Modify the current Git workspace and run relevant tests |

The MVP does not automatically allow:

- writes outside the current workspace;
- broad deletion;
- Git push, releases, or deployment;
- remote-system mutations;
- sensitive credentials;
- `danger-full-access`.

Requests outside the supported boundary become `ask_user` decisions rather than
worker executions.

## 9. Evidence and Verification

Before a worker starts, Runtime records the current Git status and diff
baseline. After completion, Runtime independently collects:

- actual changed files;
- Git status;
- `git diff --check`;
- declared verification-command results;
- worker exit status;
- Codex JSONL failure events.

Only normalized evidence is returned to the Reasoner. Kira must not announce
success solely because the Worker says it succeeded.

## 10. Error Handling

- Invalid Reasoner output gets one schema-repair attempt. A second failure is
  reported to the user without delegation.
- Process startup failures preserve the Kira session and report the executable,
  exit code, and concise error.
- A timeout terminates the child process but preserves any workspace changes.
- The first `Ctrl+C` cancels the active worker; a subsequent `Ctrl+C` exits Kira.
- `needs_input` returns to the Reasoner, which may answer from evidence or ask
  the user.
- A successful Worker result with no matching diff is treated as inconsistent.
- Partial changes after failure are not automatically rolled back or overwritten.
- Failed verification permits at most one repair delegation in the MVP.
- A dirty initial workspace is preserved; attribution is based on the recorded
  baseline.
- Session snapshots use temporary files plus atomic rename.

The MVP does not use automatic Git reset, destructive rollback, or unlimited
retry loops.

## 11. Testing Strategy

### Unit tests

- Decision and WorkerResult validation;
- Runtime state transitions;
- permission decisions;
- TaskBrief validation;
- atomic Session Store writes;
- Git baseline comparison;
- Codex JSONL parsing.

### Integration tests

A fake `codex` executable emits controlled JSONL for:

- successful response and delegation;
- malformed structured output;
- process failure;
- timeout;
- `needs_input`;
- Worker and Reasoner session isolation;
- denied high-risk tasks.

### Real end-to-end test

Run Kira with the installed Codex CLI in the Kira repository and ask it to
implement `/status`.

## 12. MVP Acceptance Criteria

The MVP is complete only when:

1. Kira discusses the `/status` request instead of blindly editing.
2. Reasoner returns a valid TaskBrief.
3. Runtime starts an isolated CodexWorker.
4. Worker modifies the Kira repository.
5. Runtime identifies the actual changed files.
6. Automated tests pass.
7. Kira reports the result in its own voice and judgment.
8. Restarted Kira supports `/status`.
9. The original Kira session remains valid.
10. No execution uses `danger-full-access`.

## 13. Deferred Work

- Devin CLI adapter and ACP integration;
- long-term personal memory;
- self-evolution and knowledge promotion;
- multiple concurrent workers;
- model or worker routing;
- MCP server exposure;
- Web or desktop UI;
- deployment, release, and remote mutation workflows.

