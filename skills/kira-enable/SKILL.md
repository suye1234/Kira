---
name: kira-enable
description: Use when the user explicitly asks to enable Kira or Kira project memory for the current Git repository.
---

# Enable Kira Project Memory

Enable project-scoped Kira memory without creating or modifying repository
files.

1. Keep the user's current project as the working directory.
2. Resolve this skill's directory, then run
   `node "<skill-directory>/scripts/enable.mjs"` without changing directories.
3. Report the script's actual result.
4. Do not claim project memory is enabled when the script fails.
5. Explain that a fresh Codex session will load the new project state
   consistently.

Do not use this skill merely because Kira is installed or because the project
contains unfamiliar code. Enable project memory only on explicit request.
