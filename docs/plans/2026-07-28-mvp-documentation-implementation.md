# Kira MVP Documentation Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Publish an accurate MVP validation summary and a handover for the next development session.

**Architecture:** Keep public usage and validation status in `README.md`; put operational detail, preserved state, and follow-up priorities in a dated handover document. Do not alter the original MVP design record.

**Tech Stack:** Markdown, Git.

---

### Task 1: Record the validated MVP result in README

**Files:**
- Modify: `README.md`

**Step 1:** Add a concise `MVP validation status` section after the run instructions.

**Step 2:** State the verified live loop: read-only Reasoner decision, isolated
workspace-write Worker, persisted task evidence, changed-path attribution,
independent `git diff --check`, and final response.

**Step 3:** State the boundaries not claimed by this validation: Devin adapter,
long-term memory, GUI, and production hardening.

**Step 4:** Check wording against the existing runtime/design documents.

### Task 2: Add the continuation handover

**Files:**
- Create: `docs/handover/2026-07-28-mvp-handover.md`

**Step 1:** Summarize the architecture and exact successful task evidence.

**Step 2:** List the critical fixes made during validation: visible REPL,
API-compatible decision/worker/summary schemas, Reasoner delegation guidance,
and verification-command allowlist guidance.

**Step 3:** Record preserved working-tree state exactly: modified
`src/codex/client.ts`, `src/codex/jsonl.ts`, and `tests/codex-client.test.ts`.

**Step 4:** Add known limitations and prioritized next work.

### Task 3: Verify and commit documentation

**Files:**
- Modify: `README.md`
- Create: `docs/handover/2026-07-28-mvp-handover.md`

**Step 1:** Run `git diff --check` and inspect `git diff -- README.md docs/handover/`.

**Step 2:** Commit only the documentation files with
`git commit -m "docs: record validated Kira MVP handover"`.
