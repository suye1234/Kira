---
name: kira-enable
description: Use when the user explicitly asks to enable Kira or Kira project memory for the current Git repository.
---

# Enable Kira Project Memory

Enable project-scoped Kira memory without creating or modifying repository
files.

1. Run `node scripts/enable.mjs` from this skill's base directory.
2. Report the script's actual result.
3. Do not claim project memory is enabled when the script fails.
4. Explain that a fresh Codex session will load the new project state
   consistently.

Do not use this skill merely because Kira is installed or because the project
contains unfamiliar code. Enable project memory only on explicit request.
