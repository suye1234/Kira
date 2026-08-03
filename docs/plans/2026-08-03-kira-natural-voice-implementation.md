# Kira Natural Voice Defaults Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace Kira's generic default identity with a concise Chinese template that reduces common AI writing habits without changing facts, technical text, or formal-document tone.

**Architecture:** Keep the behavior entirely in `templates/identity.md`, which SessionStart already loads for new Kira state. Add tests for the positive style contract, protected technical content, the 800-character budget, and untruncated SessionStart output.

**Tech Stack:** Markdown templates, Node.js ESM, Vitest.

---

### Task 1: Natural Voice Template Contract

**Files:**
- Modify: `tests/state.test.mjs`
- Modify: `tests/session-context.test.mjs`
- Modify: `templates/identity.md`

**Step 1: Write the failing tests**

Add a state test that reads `templates/identity.md` and checks:

```js
expect(identity.length).toBeLessThanOrEqual(CONTEXT_BUDGETS.identity);
expect(identity).toContain("直接回答当前问题");
expect(identity).toContain("不主动追加");
expect(identity).toContain("命令、路径、参数");
expect(identity).toContain("正式文档");
```

Also update the initialization assertion from the retired English phrase to the Chinese long-term-partner wording.

Add a SessionStart test that initializes the default identity, builds context, and confirms the last natural-voice rule is present without `Content truncated by Kira context budget`.

**Step 2: Run tests to verify RED**

Run:

```bash
npx vitest run tests/state.test.mjs tests/session-context.test.mjs
```

Expected: FAIL because the existing English template does not contain the new contract.

**Step 3: Rewrite the default identity**

Use `shuorenhua` in `chat`, `standard`, `structural` mode. Preserve Kira's working-partner role and fact-first judgment. Add concise rules covering:

- direct answers without praise, restatement, or meta-introductions;
- no empty summaries, forced lists, binary-insight framing, or unsolicited next steps;
- no fake colloquialism, internet slang, or invented emotional understanding;
- natural sentence rhythm;
- protected commands, paths, parameters, fields, logs, errors, versions, numbers, actors, and states;
- professional tone for formal documents and technical explanations.

Keep the complete file at or below 800 JavaScript characters.

**Step 4: Run targeted and full verification**

Run:

```bash
npx vitest run tests/state.test.mjs tests/session-context.test.mjs
npm test
git diff --check
```

Expected: targeted tests and the full suite pass; `git diff --check` prints nothing.

**Step 5: Commit**

```bash
git add templates/identity.md tests/state.test.mjs tests/session-context.test.mjs
git commit -m "feat: make Kira default voice more natural"
```
