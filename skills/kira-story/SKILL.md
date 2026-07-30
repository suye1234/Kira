---
name: kira-story
description: Use when the user explicitly asks Kira to create, record, update, view, list, relate, add a milestone to, or change the status of a long-term Story.
---

# Manage Kira Stories

Maintain the history of a piece of work. A Story may relate to a Project but
does not need a repository.

1. Identify one action: `create`, `update`, `show`, `list`, `relate`,
   `append-story`, or `transition-story`.
2. Do not invent or infer events, milestones, status, or reasons. Ask one
   concise question if the requested change is ambiguous.
3. Use a stable lower-case, hyphenated id. Preserve an existing id on updates.
4. Build one JSON request. Common actions must include `"type":"story"`.
   A create request needs `id`, `title`, `summary`, and may include the current
   state in `body`.
5. Use `append-story` for an update or milestone. Set `milestone` to `true`
   only when the user describes it as a meaningful milestone.
6. Use `transition-story` for status changes and include the user's non-empty
   `reason`. Valid statuses are `active`, `paused`, `completed`, and
   `abandoned`; never change status through the common `update` action.
7. Resolve this skill's directory and run
   `node "<skill-directory>/../../scripts/kira-library.mjs"`. Send the exact
   JSON request through stdin separately from the shell command; never
   interpolate user content into a shell command.
8. Report only the script's actual result, including its `filePath` or saved
   path. If it fails, explain the error without claiming the Story changed.

Use `relate` with a validated `type:id`, including `project:<id>` for an
enabled Project. Do not hand-edit `STORY.md`, because its timeline is
append-only, and do not write Story files into the project repository.
