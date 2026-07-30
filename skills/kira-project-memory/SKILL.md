---
name: kira-project-memory
description: Use when the user explicitly asks Kira to remember, save, or retain a fact for the current project.
---

# Remember a Kira Project Fact

Save only the project fact the user explicitly requested.

1. Preserve the user's meaning and isolate the requested fact.
2. Run `node scripts/remember.mjs "<fact>"` from this skill's base directory.
3. Do not infer additional preferences, rules, or memories.
4. If project memory is not enabled, explain that the user must first ask to
   enable Kira for this project.
5. Report only what the script actually stored.

Do not use this skill for an inferred preference or a useful-looking detail the
user did not explicitly ask Kira to remember.
