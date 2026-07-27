# Kira MVP Handover

**Date:** 2026-07-28
**Status:** Core live Codex delegation loop validated

## What Kira is now

Kira is a local terminal coordinator for bounded coding work. It owns the
conversation, session and task state, task policy, and evidence-based
acceptance. Codex is used through two separated roles:

- **Reasoner:** a persistent, `read-only` Codex thread that decides whether a
  request needs information, user approval, or a bounded task.
- **Worker:** an isolated `workspace-write` Codex invocation that receives an
  approved Task Brief and may change only the current repository workspace.

Kira persists sessions and task records below `.kira/`, captures the Git
baseline and resulting changed paths, runs accepted verification commands
itself, and uses a final Reasoner call to turn the evidence into the user
response. It does not accept a Worker claim without workspace evidence.

## Live MVP validation result

One real interactive Codex CLI run completed the core loop successfully. The
request created `docs/mvp-live-check-4.md` with the requested one-line
content, without a commit or unrelated requested edits. Kira then:

1. accepted a read-only Reasoner task decision;
2. delegated an isolated `workspace-write` Worker task;
3. persisted the task evidence and attributed the newly changed path;
4. independently ran `git diff --check`, which passed; and
5. returned a final Reasoner summary confirming the created file and passing
   verification.

The temporary live-validation files were deliberately removed after this
result was recorded. Automated tests remain separate evidence; they are not a
substitute for the live run.

## Critical fixes made during validation

- **Usable REPL:** startup banner, visible `Kira > ` prompt, line editing and
  input echo, local command help, case-insensitive local commands, and clear
  activity/error messages.
- **Codex response schemas:** the decision, Worker, and final-summary schemas
  were made compatible with the Codex API by supplying explicit types for
  constant fields.
- **Delegation guidance:** the Reasoner prompt now clearly distinguishes its
  read-only role from the Worker and tells it when to emit a bounded task.
- **Verification policy guidance:** Reasoner-generated verification commands
  are constrained to the runtime allowlist, including `git diff --check`, so
  safe work is not needlessly blocked.

## Preserved working-tree state

The following pre-existing, uncommitted changes are intentionally preserved
and are outside the validated MVP documentation and commits:

- `src/codex/client.ts`
- `src/codex/jsonl.ts`
- `tests/codex-client.test.ts`

Inspect and decide on these changes independently before staging or merging
future work. Do not use a broad `git add .` while they remain in the tree.

## Current limitations

- The Worker adapter is Codex CLI only; a Devin CLI adapter has not been
  implemented or validated.
- No long-term personal-memory system is included.
- The interface is a line-oriented terminal REPL, not a GUI or full-screen
  TUI.
- Runtime failures are safer and clearer than before, but diagnostic detail,
  observability, recovery UX, and broader real-world task coverage still need
  hardening.
- The live validation covered a deliberately small file-creation task. It is
  not evidence of production readiness or broad autonomous coding reliability.

## Prioritized next work

1. Improve user-visible diagnostics for Codex/Worker failures and expose task
   evidence through the REPL.
2. Exercise more bounded live tasks, including cancellation, restart recovery,
   dirty-workspace attribution, and verification failures.
3. Define and implement a replaceable Devin CLI Worker adapter for the company
   environment, then validate it with the same evidence gates.
4. Design the next-stage memory model only after the worker boundary and
   operational reliability are proven.
