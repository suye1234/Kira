---
name: kira-capability
description: Use when the user explicitly asks Kira to create, update, record, view, list, relate, or change the maturity of a long-term Capability.
---

# Manage Kira Capabilities

Record what Kira can reliably do, when to use it, its boundaries, and the
Knowledge, Learnings, Runbooks, or Stories that support it. A Capability is
not the same thing as a Codex Skill.

1. Identify one action: `create`, `update`, `show`, `list`, `relate`, or
   `transition-capability`.
2. Do not invent or infer an ability, successful use, reason, or evidence. Ask
   one concise question when any required fact is unclear.
3. Use a stable lower-case, hyphenated id. Preserve an existing id on updates.
4. For a new Capability, describe its use cases and boundaries in `body`. New
   records begin as `candidate`.
5. Build one JSON request. Common actions must include
   `"type":"capability"` and create also needs `id`, `title`, and `summary`.
6. Change maturity only with `transition-capability`. Follow
   `candidate -> practiced -> proven -> deprecated`; `deprecated` may also be
   reached directly from an earlier state. Include a non-empty `reason` and at
   least one existing `type:id` in `evidence`. Never change maturity through
   common `update`.
7. Resolve this skill's directory and run
   `node "<skill-directory>/../../scripts/kira-library.mjs"`. Send the exact
   JSON request through stdin separately from the shell command; never
   interpolate user content into a shell command.
8. Report only the script's actual result, including its `filePath` or saved
   path. If it fails, explain the error without claiming the Capability
   changed.

Use `relate` for supporting material that is not itself transition evidence.
Do not promote maturity merely because a method sounds plausible, do not
hand-edit the append-only status history, and do not write Capability files
into the project repository.
