# Kira MVP Evaluation

**Date:** 2026-07-28
**Status:** Core control plane validated; interaction model requires redesign

## Purpose

This document records the result of the current Kira MVP before the project
explores alternative product and interaction approaches. It separates what the
MVP proved from what remains unproven, and captures the most important finding
from hands-on use: the current implementation preserves Kira's control and
verification responsibilities, but removes most of the interactive experience
that makes a Coding Agent useful.

## Original Intent

Kira was conceived as a standalone, long-lived working partner rather than a
thin wrapper around Codex, Devin, or another Coding Agent.

Kira should own:

- the primary user conversation;
- independent judgment and task planning;
- permission and risk decisions;
- session and task continuity;
- delegation to replaceable Coding Workers;
- independent evidence and final acceptance;
- the final response to the user.

The Coding Agent should supply execution capability without becoming the
product authority. Replaceability was intended to hide implementation
differences between Workers, not to hide their working process from the user.

The MVP therefore had two distinct hypotheses:

1. Kira can delegate bounded engineering work while retaining control,
   evidence, and accountability.
2. The user experiences Kira as a thoughtful working partner rather than a
   command dispatcher.

## What Was Implemented

The MVP implements the following runtime topology:

```text
User
  -> Kira REPL
  -> Kira Runtime
       -> persistent read-only Reasoner
       -> isolated workspace-write Worker
       -> deterministic task safety policy
       -> Git workspace evidence
       -> independent verification commands
       -> session and task persistence
```

The main implementation properties are:

- The Reasoner and Worker have separate roles, prompts, permissions, and Codex
  threads.
- The Reasoner runs read-only and can respond, ask for input, or produce a
  bounded Task Brief.
- The Worker receives only the approved Task Brief and starts a fresh
  workspace-write execution.
- The Runtime applies deterministic approval policy before delegation.
- Worker claims are not authoritative. Git comparison determines actual
  changed paths.
- Kira runs accepted verification commands independently without a shell.
- Session, task, Reasoner thread, task evidence, and terminal state are stored
  under `.kira/`.
- Task finalization and restart reconciliation protect against partial terminal
  writes and interrupted Worker runs.
- The REPL provides `/help`, `/status`, `/exit`, serialized message handling,
  and best-effort Worker cancellation.

## Validation Evidence

### Live Codex validation

One real Codex CLI run completed the core delegation loop:

1. A read-only Reasoner produced a bounded Task Brief.
2. An isolated workspace-write Worker created the requested file.
3. Kira attributed the actual changed path from Git evidence.
4. Kira independently ran `git diff --check`.
5. A final read-only Reasoner response summarized the verified result.

The Worker did not commit the change, and Kira did not accept the Worker result
solely from model output.

This live task was deliberately small. It validates the control loop, not broad
autonomous coding reliability.

### Automated validation

The current main workspace was verified with:

```text
npm run build
npm run typecheck
npx vitest run --exclude '.worktrees/**'
git diff --check
```

The result was:

- build passed;
- type checking passed;
- 11 test files passed;
- 176 tests passed;
- `git diff --check` passed;
- the main worktree was clean before this document was added.

The tests cover protocols, JSON Schema parity, Codex JSONL handling, process
timeouts and cancellation, process-tree termination, Reasoner and Worker role
separation, Git attribution, Runtime state transitions, task finalization,
restart recovery, REPL behavior, and a fake-Codex end-to-end flow.

The default `npm test` command currently also discovers test copies under
`.worktrees/`. This can produce duplicated counts and failures from stale
worktrees. The main workspace result is the explicitly isolated 11-file,
176-test run above.

## What the MVP Proved

### Core architecture

The core technical architecture is feasible.

Kira can remain the accountable Runtime while delegating implementation work to
a separately permissioned Coding Worker. The project does not need to give one
model unrestricted access to conversation, planning, execution, and final
acceptance.

### Permission separation

Read-only reasoning and workspace-writing execution can be separated in real
Codex CLI runs. The Worker can be isolated from Kira's full conversation and
from the persistent Reasoner thread.

### Structured delegation

Decision, Task Brief, Worker Result, and summary contracts can be enforced with
Codex-compatible JSON Schema and validated again with Zod inside Kira.

### Independent acceptance

Kira can reject unsupported Worker claims and derive changed paths from Git.
The system can independently execute verification instead of treating the
Worker's reported verification as proof.

### Durable local state

Filesystem-based Session and Task persistence is sufficient for an MVP. The
finalizing protocol and reconciliation logic demonstrate a viable path for
restart recovery without destructive workspace rollback.

### Replaceable Worker boundary

The Runtime depends on a Worker interface rather than directly on Codex-specific
execution details. A second Worker adapter is architecturally possible, although
only the Codex adapter has been implemented and validated.

## What the MVP Did Not Prove

The current evidence does not establish:

- reliable execution of complex, multi-file engineering work;
- production-grade safety for untrusted repositories;
- long-running operational stability;
- reliable attribution when other actors modify the workspace concurrently;
- complete cancellation, timeout, repair, and restart behavior in live runs;
- a working user-approval continuation protocol for restricted tasks;
- successful integration of a second Coding Worker;
- long-term personal memory;
- product-market fit, retention, or cost effectiveness.

The original implementation plan proposed a broader self-hosting acceptance in
which Kira would implement and survive a restart with `/status`. The dated live
handover records a smaller file-creation validation instead. The accurate claim
is therefore that the core delegation and evidence loop was validated, not that
every original MVP acceptance scenario was completed.

## Main Finding From Hands-On Use

The current MVP validates the control plane but largely discards the Coding
Agent interaction plane.

The current Worker boundary is effectively:

```text
execute(task) -> Promise<WorkerResult>
```

`CodexClient` and `NodeCommandRunner` collect the process output until execution
finishes. The REPL displays a short thinking message and later renders the final
result. Intermediate Codex JSONL events are not streamed through the Runtime or
shown to the user.

As a result, the MVP removes capabilities that are central to the practical
value of a Coding Agent:

- live plans and progress;
- current tool and command activity;
- incremental command output;
- file and diff visibility;
- Worker questions;
- approval requests;
- user clarification during execution;
- live steering and correction;
- pause, continue, and richer recovery choices.

This is not only a presentation problem. The current Worker, Runtime, and REPL
contracts do not contain an event stream or bidirectional interaction protocol.

The user can therefore have a less transparent and less controllable experience
through Kira than by using Codex directly. If preserved as the final product
model, Kira risks becoming a safer but slower and more opaque Coding Agent
wrapper.

## Updated Feasibility Conclusion

The project should continue, but the MVP result must be interpreted in two
parts:

| Dimension | Result |
| --- | --- |
| Independent Kira Runtime | Validated |
| Reasoner and Worker separation | Validated |
| Structured task delegation | Validated |
| Git-based evidence and independent verification | Validated |
| Local task durability and recovery design | Validated by tests |
| Complex task reliability | Not yet validated |
| Production security | Not yet validated |
| Coding Agent interaction integration | Not implemented |
| Long-lived working-partner experience | Not yet validated |
| Product and business feasibility | Not yet validated |

The technical decision is **Go** for continued exploration. The current
architecture should not be discarded, because independent judgment, permission
separation, evidence, and Worker replaceability remain valuable. However, the
one-shot black-box Worker model should not be treated as the target product
architecture.

## Design Principle Going Forward

The next stage should follow this principle:

> Kira should hide differences between Coding Worker implementations, but it
> should not hide the Worker's working process from the user.

Kira should continue to own permissions, durable state, independent evidence,
and final acceptance. At the same time, the user should regain the Coding
Agent's progress visibility and ability to interact during execution.

The target interaction boundary is closer to:

```text
Worker Session
  -> normalized event stream
  <-> user questions, approvals, and steering
  -> independently verified Worker Result
```

## Alternatives To Explore

No alternative is selected by this document. The next discussion should compare
at least these approaches.

### Kira-owned unified interaction

Kira defines normalized Worker events and renders plans, commands, output,
questions, diffs, approvals, verification, and completion in its own REPL, TUI,
or GUI.

This preserves a consistent product experience and Worker replaceability, but
requires Kira to build and maintain a capable interaction surface.

### Native Coding Agent handoff or attach

Kira plans and authorizes the task, then lets the user enter or attach to the
native Codex or Devin interaction for execution. Kira later resumes control for
evidence and final acceptance.

This preserves native Agent capabilities with less UI duplication, but creates
context switching and tighter coupling to each Worker's interface and lifecycle.

### Hybrid model

Kira shows a normalized event stream by default and offers an optional native
attach mode for advanced interaction or debugging.

This can preserve a coherent Kira experience without permanently discarding
native Worker capabilities, but it introduces more lifecycle and synchronization
complexity.

## Known Engineering Issues To Preserve

The following issues remain open regardless of the selected interaction model:

- Vitest should exclude `.worktrees/**` by default.
- Reasoner `ask_user` should use consistent `needs_input` response semantics.
- User approval needs a durable, one-time continuation mechanism.
- Git evidence should be recaptured when Worker execution throws after making
  changes.
- The workspace should be inspected again after verification commands.
- Final summary context should distinguish new task changes from pre-existing
  dirty paths.
- Codex resume sandbox behavior should be explicitly verified.
- Session storage needs stronger symlink and concurrent-writer protection before
  production use.
- Task evidence and failure categories should be visible through the user
  interface.
- README validation wording should be made internally consistent.

## Next Step

Use this document as the baseline for comparing other feasible product and
interaction architectures. The first question is not how to add more autonomous
features, but how to preserve Kira's control and evidence model without losing
the live collaboration capabilities of the underlying Coding Agent.
