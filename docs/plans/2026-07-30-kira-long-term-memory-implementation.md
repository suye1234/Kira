# Kira Long-Term Memory Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add an on-demand, file-based library for Knowledge, Story, Learning, Runbook, and Capability without increasing Kira's SessionStart context.

**Architecture:** Keep all records under `~/.kira/` as one Markdown bundle per record. A dependency-free shared library owns schema validation, frontmatter parsing, atomic writes, relations, history, and JSON stdio; five thin Codex skills translate natural-language requests into that shared interface.

**Tech Stack:** Node.js ESM, built-in `fs/promises`, Vitest, Codex plugin skills and hooks.

---

### Task 1: Fixed Frontmatter Format

**Files:**
- Create: `lib/library-schema.mjs`
- Create: `lib/frontmatter.mjs`
- Test: `tests/frontmatter.test.mjs`

**Step 1: Write the failing tests**

Add tests that describe the fixed metadata shape, serialize Unicode text and relationships, parse the generated document, reject missing delimiters, and reject unsupported or duplicate fields.

The public API should be:

```js
serializeDocument(metadata, body)
parseDocument(markdown)
parseMetadata(markdown)
```

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/frontmatter.test.mjs`

Expected: FAIL because `lib/frontmatter.mjs` does not exist.

**Step 3: Implement the minimal parser and serializer**

Use a deliberately small YAML subset:

- scalar values are JSON-quoted strings or integers;
- `related` is a list of JSON-quoted strings;
- unknown keys and duplicate keys fail;
- the serializer always emits fields in the canonical order.

Do not add a YAML dependency.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/frontmatter.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-schema.mjs lib/frontmatter.mjs tests/frontmatter.test.mjs
git commit -m "feat: add Kira library document format"
```

### Task 2: Bundle Store and Common Operations

**Files:**
- Create: `lib/library-store.mjs`
- Test: `tests/library-store.test.mjs`

**Step 1: Write the failing tests**

Cover:

- creating all five record types in their canonical directories;
- rejecting unsafe IDs and duplicate records;
- showing and listing records from frontmatter;
- updating title, summary, body, and status without moving the bundle;
- creating no empty optional directories;
- preserving the original file when validation fails.

Inject `stateHome` and `now` into the store so tests use temporary directories and stable timestamps.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/library-store.test.mjs`

Expected: FAIL because `lib/library-store.mjs` does not exist.

**Step 3: Implement minimal storage**

Use `resolveStateRoot()` by default and the existing atomic file helper. Define canonical mappings:

```js
knowledge   -> knowledge/<id>/KNOWLEDGE.md
story       -> stories/<id>/STORY.md
learning    -> learnings/<id>/LEARNING.md
runbook     -> runbooks/<id>/RUNBOOK.md
capability  -> capabilities/<id>/CAPABILITY.md
```

Initialize only the directory needed by the current operation.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/library-store.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-store.mjs tests/library-store.test.mjs
git commit -m "feat: add Kira library bundle storage"
```

### Task 3: Relations and Project Links

**Files:**
- Modify: `lib/library-store.mjs`
- Test: `tests/library-relations.test.mjs`

**Step 1: Write the failing tests**

Cover:

- adding a relation once;
- ignoring an already-present relation;
- rejecting malformed references;
- rejecting missing library targets;
- accepting `project:<id>` only when that project exists in `projects.json`;
- keeping both source and target files unchanged after a failed relation.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/library-relations.test.mjs`

Expected: FAIL because relation handling is missing.

**Step 3: Implement relation validation**

Add `relate(type, id, reference)` to the store. Validate the target before writing the source. Reuse the existing project index reader for project references.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/library-relations.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-store.mjs tests/library-relations.test.mjs
git commit -m "feat: link Kira library records"
```

### Task 4: Story Timeline and Status

**Files:**
- Modify: `lib/library-schema.mjs`
- Modify: `lib/library-store.mjs`
- Test: `tests/story-library.test.mjs`

**Step 1: Write the failing tests**

Cover:

- new stories start as `active`;
- appending a normal update and a milestone;
- preserving prior entries when body and summary change;
- writing status changes to the timeline with a reason;
- allowing `active <-> paused` and terminal transitions to `completed` or `abandoned`;
- rejecting transitions out of terminal states.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/story-library.test.mjs`

Expected: FAIL because Story-specific actions are missing.

**Step 3: Implement Story actions**

Add `appendStoryEntry()` and `transitionStory()`. Keep the timeline under a stable `## Timeline` heading and append ISO-dated entries without rewriting old entries.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/story-library.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-schema.mjs lib/library-store.mjs tests/story-library.test.mjs
git commit -m "feat: preserve Kira story history"
```

### Task 5: Capability Maturity History

**Files:**
- Modify: `lib/library-schema.mjs`
- Modify: `lib/library-store.mjs`
- Test: `tests/capability-library.test.mjs`

**Step 1: Write the failing tests**

Cover:

- new capabilities start as `candidate`;
- `candidate -> practiced -> proven`;
- deprecating any non-deprecated state;
- rejecting skipped, backward, and post-deprecation transitions;
- requiring a non-empty reason and at least one `type:id` evidence reference;
- preserving every status-history entry.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/capability-library.test.mjs`

Expected: FAIL because Capability transition handling is missing.

**Step 3: Implement Capability transitions**

Add `transitionCapability()`. Validate all evidence references before writing, update frontmatter status, and append a dated entry under `## Status history`.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/capability-library.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-schema.mjs lib/library-store.mjs tests/capability-library.test.mjs
git commit -m "feat: track Kira capability maturity"
```

### Task 6: Knowledge Source Attachments

**Files:**
- Modify: `lib/library-store.mjs`
- Test: `tests/knowledge-library.test.mjs`

**Step 1: Write the failing tests**

Cover:

- copying an explicitly named regular file into `sources/`;
- returning the stored relative path;
- rejecting directories, symbolic links, missing files, and duplicate destination names;
- leaving the Knowledge document and existing source files untouched after failure.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/knowledge-library.test.mjs`

Expected: FAIL because source attachment handling is missing.

**Step 3: Implement safe source attachment**

Add `attachKnowledgeSource()`. Use `lstat`, accept regular files only, sanitize the destination basename, create `sources/` lazily, and copy with exclusive-create semantics.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/knowledge-library.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-store.mjs tests/knowledge-library.test.mjs
git commit -m "feat: attach sources to Kira knowledge"
```

### Task 7: Deterministic JSON Command Interface

**Files:**
- Create: `lib/library-actions.mjs`
- Create: `scripts/kira-library.mjs`
- Test: `tests/library-actions.test.mjs`
- Test: `tests/library-cli.test.mjs`

**Step 1: Write the failing tests**

Define JSON requests for:

```text
create, update, show, list, relate,
append-story, transition-story,
transition-capability, attach-knowledge-source
```

Test valid responses, actionable error responses, unknown actions, type/action mismatches, JSON stdio, and the `KIRA_STATE_HOME` override.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/library-actions.test.mjs tests/library-cli.test.mjs`

Expected: FAIL because the action layer and script do not exist.

**Step 3: Implement action dispatch and CLI**

Reuse `lib/json-stdio.mjs`. Keep stdout machine-readable and send unexpected diagnostics to stderr. The CLI performs one request and exits.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/library-actions.test.mjs tests/library-cli.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add lib/library-actions.mjs scripts/kira-library.mjs tests/library-actions.test.mjs tests/library-cli.test.mjs
git commit -m "feat: expose Kira library actions"
```

### Task 8: Five Thin Codex Skills

**Files:**
- Create: `skills/kira-knowledge/SKILL.md`
- Create: `skills/kira-knowledge/agents/openai.yaml`
- Create: `skills/kira-story/SKILL.md`
- Create: `skills/kira-story/agents/openai.yaml`
- Create: `skills/kira-learning/SKILL.md`
- Create: `skills/kira-learning/agents/openai.yaml`
- Create: `skills/kira-runbook/SKILL.md`
- Create: `skills/kira-runbook/agents/openai.yaml`
- Create: `skills/kira-capability/SKILL.md`
- Create: `skills/kira-capability/agents/openai.yaml`
- Test: `tests/library-skill-instructions.test.mjs`

**Step 1: Write the failing contract tests**

For the first skill, assert that its description has explicit natural-language triggers, its instructions call the shared script with JSON stdin, it asks before inventing missing facts, and it reports the saved path. Run the test before creating that skill.

Repeat RED-GREEN for each skill rather than creating all five before testing.

**Step 2: Initialize and write each skill**

For each skill:

1. run the official `init_skill.py` with the repository `skills/` directory;
2. replace the generated SKILL.md with short, imperative instructions;
3. generate matching `agents/openai.yaml`;
4. run its contract test;
5. run `quick_validate.py` on that skill before moving to the next.

The skills must never claim automatic memory, must not edit the project repo, and must use the deterministic script instead of hand-editing library files.

**Step 3: Run all skill tests**

Run: `npx vitest run tests/library-skill-instructions.test.mjs`

Expected: PASS.

**Step 4: Commit**

```bash
git add skills tests/library-skill-instructions.test.mjs
git commit -m "feat: add Kira long-term memory skills"
```

### Task 9: Session Context Regression and Documentation

**Files:**
- Modify: `tests/session-context.test.mjs`
- Modify: `README.md`
- Create: `docs/verification/kira-long-term-memory.md`

**Step 1: Write the failing regression and documentation tests**

Add a session-context test that fills all five library directories with recognizable secret markers and proves none are included in SessionStart output. Add README assertions for the five concepts and storage path.

**Step 2: Run tests to verify RED**

Run: `npx vitest run tests/session-context.test.mjs tests/readme.test.mjs`

Expected: the new README test fails until documentation is updated; the context test documents the no-load guarantee.

**Step 3: Update documentation**

Explain the five memory types in plain language, give one natural-language example for each skill, show the directory layout, and state that these records are loaded only on demand.

Record automated acceptance commands and expected evidence in the verification document.

**Step 4: Run tests to verify GREEN**

Run: `npx vitest run tests/session-context.test.mjs tests/readme.test.mjs`

Expected: PASS.

**Step 5: Commit**

```bash
git add README.md docs/verification/kira-long-term-memory.md tests/session-context.test.mjs tests/readme.test.mjs
git commit -m "docs: explain Kira long-term memory"
```

### Task 10: Full Validation and Local Plugin Refresh

**Files:**
- Modify: `.codex-plugin/plugin.json` via the plugin cachebuster helper
- Modify: `docs/verification/kira-long-term-memory.md` only if evidence needs correction

**Step 1: Run the complete automated suite**

Run:

```bash
npm test
git diff --check
```

Expected: all tests pass and `git diff --check` prints nothing.

**Step 2: Validate every skill and the plugin**

Run `quick_validate.py` for all seven plugin skills, then:

```bash
python3 /Users/suye/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py .
```

Expected: every skill and the plugin validate successfully.

**Step 3: Update the local plugin cachebuster**

Run:

```bash
python3 /Users/suye/.codex/skills/.system/plugin-creator/scripts/update_plugin_cachebuster.py .
```

Read the marketplace name with the plugin helper and reinstall `kira@<marketplace-name>` using `codex plugin add`.

**Step 4: Perform isolated state acceptance**

Set `KIRA_STATE_HOME` to a temporary directory and exercise:

- create/list/show/update for each type;
- Story append and status change;
- Capability practiced and proven transitions with evidence;
- Knowledge source attachment;
- a rejected invalid relation;
- a SessionStart output check proving no library body is injected.

Delete only the temporary acceptance directory afterward.

**Step 5: Commit**

```bash
git add .codex-plugin/plugin.json docs/verification/kira-long-term-memory.md
git commit -m "test: verify Kira long-term memory framework"
```
