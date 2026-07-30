---
name: kira-runbook
description: Use when the user explicitly asks Kira to save, create, update, view, list, or relate a repeatable work procedure, checklist, operating guide, or Runbook.
---

# Manage Kira Runbooks

Save a procedure that Kira can follow again. Keep it concrete enough to
execute and verify.

1. Identify one action: `create`, `update`, `show`, `list`, or `relate`.
2. Do not invent or infer missing operational facts. Ask one concise question
   when a required prerequisite, step, safety boundary, or verification is
   unknown.
3. Use a stable lower-case, hyphenated id. Preserve an existing id on updates.
4. For a new Runbook, use `body` to record prerequisites, ordered steps,
   verification, and important failure handling. Keep commands exact when they
   are known; label placeholders clearly.
5. Build one JSON request with `"type":"runbook"`. A create request also needs
   `id`, `title`, and `summary`.
6. Resolve this skill's directory and run
   `node "<skill-directory>/../../scripts/kira-library.mjs"`. Send the exact
   JSON request through stdin separately from the shell command; never
   interpolate user content into a shell command.
7. Report only the script's actual result, including its `filePath` or saved
   path. If it fails, explain the error without claiming the Runbook changed.

Use `relate` for Knowledge, Learnings, Stories, and Capabilities that explain
or depend on the procedure. Do not execute the Runbook unless the user also
asked for that work, do not hand-edit files under `~/.kira/`, and do not write
the saved Runbook into the project repository.
