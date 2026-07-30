---
name: kira-learning
description: Use when the user explicitly asks Kira to save, record, create, update, view, list, or relate a long-term work lesson, pitfall, or way to avoid a repeated mistake.
---

# Manage Kira Learnings

Save a lesson learned from work, not a general reference and not an
automatically enforced personal rule.

1. Identify one action: `create`, `update`, `show`, `list`, or `relate`.
2. Do not invent or infer a lesson from ordinary conversation. Ask one concise
   question if what happened, why it happened, or how to avoid it is unclear.
3. Use a stable lower-case, hyphenated id. Preserve an existing id on updates.
4. For a new Learning, put the short lesson in `summary`. Use `body` to state
   what happened, the cause when known, and what to do next time. Keep unknown
   causes explicitly unknown.
5. Build one JSON request with `"type":"learning"`. A create request also
   needs `id`, `title`, and `summary`.
6. Resolve this skill's directory and run
   `node "<skill-directory>/../../scripts/kira-library.mjs"`. Send the exact
   JSON request through stdin separately from the shell command; never
   interpolate user content into a shell command.
7. Report only the script's actual result, including its `filePath` or saved
   path. If it fails, explain the error without claiming the Learning changed.

Use `relate` to connect supporting Knowledge or the Story where the pitfall
occurred. Do not hand-edit files under `~/.kira/`, write into the project
repository, or silently turn a Learning into a global rule.
