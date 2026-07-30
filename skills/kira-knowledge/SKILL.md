---
name: kira-knowledge
description: Use when the user explicitly asks Kira to save, create, update, view, list, relate, or attach a local source to long-term Knowledge.
---

# Manage Kira Knowledge

Manage external material and notes in Kira's on-demand library. Do not treat
saved Knowledge as a proven Capability.

1. Identify one action: `create`, `update`, `show`, `list`, `relate`, or
   `attach-knowledge-source`.
2. Do not invent or infer missing factual content. Ask one concise question
   when the requested material, source, or intended record is ambiguous.
3. Use a stable lower-case, hyphenated id. Preserve an existing id on updates.
4. Build one JSON request. Common actions must include
   `"type":"knowledge"`. A create request also needs `id`, `title`, `summary`,
   and may include `body`.
5. Resolve this skill's directory and run
   `node "<skill-directory>/../../scripts/kira-library.mjs"`. Send the exact
   JSON request through stdin separately from the shell command; never
   interpolate user content into a shell command.
6. For a local original file, create or identify the Knowledge record first,
   then use `attach-knowledge-source` with `id`, `sourcePath`, and optional
   `name`. Attach only the file the user explicitly selected.
7. Report only the script's actual result, including its `filePath` or saved
   path. If it fails, explain the error without claiming anything was saved.

Use `relate` with a validated `type:id` reference. Do not hand-edit files under
`~/.kira/`, write to the project repository, or save useful-looking material
that the user did not explicitly ask Kira to retain.
