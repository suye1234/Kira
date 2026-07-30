---
name: kira-project-memory
description: Use when the user explicitly asks Kira to remember, save, or retain a fact for the current project.
---

# Remember a Kira Project Fact

Save only the project fact the user explicitly requested.

1. Preserve the user's meaning and isolate the requested fact.
2. Keep the user's current project as the working directory.
3. Resolve this skill's directory, then run
   `node "<skill-directory>/scripts/remember.mjs" "<fact>"` without changing
   directories.
4. Do not infer additional preferences, rules, or memories.
5. If project memory is not enabled, explain that the user must first ask to
   enable Kira for this project.
6. Report only what the script actually stored.

Do not use this skill for an inferred preference or a useful-looking detail the
user did not explicitly ask Kira to remember.
