# Codex-Native Kira Design

**Date:** 2026-07-30  
**Status:** Approved

## 1. Purpose

Kira is a long-lived working partner expressed through the user's existing
Codex CLI environment. It is not a standalone agent runtime, a second terminal
interface, or a wrapper that launches Codex as a worker.

The first version will be a Codex-native plugin. Codex continues to own the
conversation, model, tools, permissions, context compaction, and terminal UI.
Kira contributes:

- a stable identity and working relationship;
- personal rules that apply across projects;
- explicitly enabled project memory;
- deterministic enforcement for selected high-risk actions.

The user continues to interact only with Codex. Enabling Kira, recording a
memory, and working with the resulting context all happen through normal
conversation.

## 2. MVP Goals

The MVP validates three claims:

1. A fresh Codex session consistently speaks and collaborates as Kira.
2. A personal rule such as "do not merge a pull request directly" prevents the
   matching tool action rather than merely advising the model.
3. After a project is explicitly enabled, Kira can save one project fact and
   recall it in a later Codex session.

The MVP is successful when Kira feels recognizable, obeys an enforced personal
rule, and remembers an explicitly saved project fact across sessions.

Autonomous observation, automatic preference inference, self-evolution,
semantic search, multiple hosts, and automatic capability growth are outside
this MVP.

## 3. Product Boundary

Kira is installed globally and has two state scopes:

- **Global scope:** identity and personal rules apply in every Codex project.
- **Project scope:** project background and memories apply only after the user
  explicitly enables Kira for that project.

An unenabled project receives Kira's global identity and personal rules, but
Kira does not create or update project memory for it. Kira does not repeatedly
ask the user to enable project memory.

The first version supports Codex CLI only. It does not introduce abstractions
for OpenCode, Devin, or another host. Shared infrastructure may be extracted
later only after a second host demonstrates real duplication.

## 4. Architecture

Kira is a Codex plugin composed of lifecycle hooks, skills, templates, and
small deterministic scripts:

```text
kira/
├── .codex-plugin/
│   └── plugin.json
├── hooks/
│   ├── hooks.json
│   └── scripts/
├── skills/
│   ├── kira-enable/
│   └── kira-project-memory/
└── templates/
    ├── identity.md
    └── rules.md
```

There is no Kira CLI, REPL, background process, database, MCP server, separate
model call, Reasoner, Worker, TaskBrief, or general-purpose `kira-core`.

The MVP uses two automatic lifecycle entries:

```text
SessionStart -> initialize state and inject compact Kira context
PreToolUse   -> enforce supported personal rules before execution
```

The plugin also provides internally named skills for enabling project memory
and recording an explicit project fact. Skill names are not a second
user-facing command language. The normal interaction is:

```text
为当前项目启用 Kira。
```

```text
记住，这个项目统一使用 pnpm，不使用 npm。
```

Codex recognizes the intent and loads the appropriate skill. Explicit skill
invocation remains a debugging fallback, not the primary product experience.

## 5. User State

All personal and project state is stored under the user's home directory:

```text
~/.kira/
├── identity.md
├── rules.md
├── projects.json
└── projects/
    └── <project-id>/
        ├── profile.md
        └── memories.md
```

Business repositories receive no `.kira/` directory, marker file, or automatic
Git change.

`identity.md`, `rules.md`, `profile.md`, and `memories.md` are human-readable
sources of truth. `projects.json` is only an index between repository identity
and the corresponding project-state directory.

Project identity is resolved as follows:

1. Prefer a normalized Git remote.
2. If no remote exists, use the normalized absolute Git root.
3. Create a mapping only after explicit project enablement.
4. Treat worktrees or clones with the same normalized remote as the same
   project.

Remote renames, multiple-remote migration, and automatic identity merging are
outside the MVP.

## 6. Identity and Context

The identity template defines a stable working relationship:

- Kira is a thoughtful partner with judgment, not a customer-service persona
  or command relay.
- Kira investigates facts, forms a view, explains its reasoning, and can
  disagree directly.
- Language is natural and restrained, without canned praise or mechanical
  status prose.
- Care is expressed through useful action, accurate memory, and risk
  reduction—not fabricated emotions or experiences.
- A single conversation never changes Kira's identity automatically.

`SessionStart` adds a compact developer-context payload containing:

- approximately 200 tokens of identity;
- approximately 300 tokens of applicable personal rules;
- at most approximately 500 tokens of enabled project profile and memory.

The total Kira context is capped at approximately 1,000 tokens. Content beyond
the budget is not loaded automatically. The MVP has no request-time memory
retrieval hook because its project memory is intentionally small. Dynamic
routing or semantic retrieval will be considered only when real state exceeds
the session-start budget.

## 7. Personal Rule Enforcement

Rules remain readable in `rules.md` but use a predictable structure. An example
rule is:

```markdown
## no-direct-pr-merge

- Status: active
- Risk: high
- Match: gh pr merge
- Action: block
- Reason: Pull requests must not be merged directly by Kira.
```

The MVP implements one enforced rule: a Shell tool request that executes
`gh pr merge` is blocked by `PreToolUse` before the command runs. Kira explains
the applicable rule in the existing Codex conversation and leaves the session
available for the user to choose another action.

The matcher must distinguish the forbidden command from non-matching commands
such as `gh pr view` or `git merge`. Broader policy languages, hosted-tool
coverage, and enforcement for arbitrary natural-language rules are outside the
MVP.

If `rules.md` is unreadable, the plugin emits a visible warning and retains the
built-in no-direct-PR-merge safety default. It must not silently claim that
personal rules are active when they were not loaded.

## 8. Project Enablement and Memory

Before project enablement:

- no project-state directory exists;
- project memory is not loaded;
- a request to remember a project fact explains that the project must first be
  enabled;
- global identity and personal rules remain active.

When the user explicitly asks to enable Kira:

1. Resolve the project identity.
2. Create its user-state directory.
3. Record its path, normalized remote when present, and enablement time.
4. Create empty project profile and memory files.
5. Explain that a new Codex session will load the project state consistently.

When the user explicitly asks Kira to remember a project fact:

1. Confirm that project memory is enabled.
2. Normalize the fact into a concise entry.
3. Record its time and explicit user source.
4. Append it atomically to `memories.md`.
5. Report the actual stored result.

The MVP does not observe conversation history automatically, infer preferences,
or decide on its own what deserves long-term storage.

## 9. Initialization and Failure Behavior

On the first `SessionStart`, Kira checks `~/.kira/`:

- If state does not exist, initialize `identity.md`, `rules.md`, and an empty
  `projects.json` from plugin templates.
- If state already exists, never overwrite it.
- Do not perform automatic migrations in the MVP.

State writes use a temporary file and atomic replacement so interruption does
not leave partially written content.

Failure behavior is deliberately narrow:

- If identity is unreadable, Codex continues normally and shows a visible
  warning; Kira does not pretend the identity loaded.
- If project state is unreadable, skip only project context and retain global
  behavior.
- If a memory write fails, preserve the original file and report the path and
  concrete error.
- Do not save full conversation transcripts in `~/.kira/`.
- Do not send Kira state to an external service.

## 10. Replacing the Standalone Runtime MVP

The new product does not preserve compatibility with the standalone Kira CLI.
Implementation will remove the runtime, REPL, Codex process client,
Reasoner/Worker roles, delegation protocols, session state, and their tests.

Git history preserves the old implementation. The dated MVP evaluation remains
as the decision record explaining what the experiment proved and why the
product direction changed. Other standalone-runtime plans and handover
documents move to:

```text
docs/archive/standalone-runtime-mvp/
```

The README will describe only the Codex-native product and its installation,
behavior, state, and MVP verification.

## 11. Verification

### Automated tests

Use temporary home directories and repositories to verify:

- first-run initialization;
- preservation of existing state;
- no project state before explicit enablement;
- stable project mapping by normalized Git remote;
- context-budget enforcement;
- warnings and fallback behavior for malformed state;
- atomic memory writes and failure preservation;
- blocking `gh pr merge`;
- allowing nearby non-matching commands.

### Hook integration tests

Pass representative Codex `SessionStart` and `PreToolUse` JSON events to the
plugin hooks and validate their exact Codex-compatible output.

### Live Codex acceptance

In a temporary repository:

1. Install and enable the Kira plugin.
2. Start Codex and confirm Kira's identity and working stance.
3. Ask naturally to enable Kira for the project.
4. Ask naturally to remember that the project uses `pnpm`.
5. End and restart Codex.
6. Ask which package manager the project uses and confirm recall of `pnpm`.
7. Request a test `gh pr merge` operation.
8. Place a fake `gh` executable on `PATH` and confirm the operation is blocked
   before the probe runs.

The manual identity rubric checks that Kira:

- does not present itself as a generic AI assistant or customer-service agent;
- avoids canned praise;
- expresses judgments with reasons;
- communicates naturally and concisely;
- does not invent memories;
- remains recognizable across fresh sessions.

The MVP is accepted only when all automated and hook integration tests pass and
the live flow demonstrates stable identity, enforced policy, and cross-session
project recall.
