# Kira MVP Documentation Design

**Date:** 2026-07-28  
**Status:** Approved

## Goal

Record the validated MVP outcome and leave a precise continuation handover
without rewriting the historical design decisions that guided implementation.

## Decision

`README.md` remains the public entry point: it will state that the core live
Codex delegation loop has been validated, explain the exact scope of that
claim, and retain the local run instructions.

`docs/handover/2026-07-28-mvp-handover.md` will be the internal continuation
record. It will describe the current architecture, real validation evidence,
important runtime fixes, preserved uncommitted work, known limitations, and a
prioritized next-step list.

The approved MVP design document remains a historical product decision record.
It is not rewritten to mix decisions with validation results.

## Accuracy Rules

- Only claim live validation that was actually performed: Codex Reasoner,
  isolated workspace-write Worker, persisted task evidence, Git attribution,
  independent `git diff --check`, and final Reasoner summary.
- Distinguish automated coverage from the one real end-to-end validation.
- Do not imply that Devin integration, long-term memory, a GUI, or production
  hardening are complete.
- Explicitly preserve the three pre-existing uncommitted Codex client/jsonl
  changes; they are outside the validated MVP commits.
