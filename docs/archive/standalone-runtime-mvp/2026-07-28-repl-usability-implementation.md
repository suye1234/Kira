# Kira REPL Usability Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make Kira's terminal REPL visibly ready, reliably editable, and clear about commands and outcomes.

**Architecture:** Keep Node `readline` as the interactive input owner. Add a small presentation layer inside `KiraRepl` that prints a startup banner, uses `Interface.setPrompt()` / `prompt()`, normalizes local commands, and restores the prompt after asynchronous work. No runtime or worker behavior changes are required.

**Tech Stack:** TypeScript, Node.js `readline`, Vitest.

---

### Task 1: Establish the interactive REPL contract

**Files:**
- Modify: `tests/repl.test.ts`
- Modify: `src/repl.ts`

**Step 1: Write the failing tests**

Add tests that start a REPL and assert that it writes a startup banner containing
`Kira`, `/help`, `/status`, and `/exit`, and calls the input prompt with the
literal `Kira > `. Use a small `Interface` seam or observable prompt behavior;
do not test ANSI cursor internals.

**Step 2: Run test to verify it fails**

Run: `npm test -- --run tests/repl.test.ts`

Expected: FAIL because no banner or prompt exists.

**Step 3: Write minimal implementation**

Configure `readline` with `prompt: "Kira > "`, print a concise banner after
startup, and call `prompt()` once the REPL is ready. Ensure the non-TTY test
stream remains supported.

**Step 4: Run test to verify it passes**

Run: `npm test -- --run tests/repl.test.ts`

Expected: PASS.

**Step 5: Commit**

```bash
git add src/repl.ts tests/repl.test.ts
git commit -m "feat: add visible Kira REPL prompt"
```

### Task 2: Make local commands discoverable and forgiving

**Files:**
- Modify: `tests/repl.test.ts`
- Modify: `src/repl.ts`

**Step 1: Write the failing tests**

Add tests proving `/STATUS` renders status without calling Runtime, `/help`
renders command help, and `/unknown` renders local guidance without calling
Runtime.

**Step 2: Run test to verify it fails**

Run: `npm test -- --run tests/repl.test.ts`

Expected: FAIL because command matching is case-sensitive and unsupported
commands reach Runtime.

**Step 3: Write minimal implementation**

Normalize trimmed slash commands to lowercase before dispatch. Implement a
short local help renderer and unknown-command message. Do not normalize normal
conversation text.

**Step 4: Run test to verify it passes**

Run: `npm test -- --run tests/repl.test.ts`

Expected: PASS.

**Step 5: Commit**

```bash
git add src/repl.ts tests/repl.test.ts
git commit -m "feat: add Kira REPL command help"
```

### Task 3: Render work and outcomes with prompt restoration

**Files:**
- Modify: `tests/repl.test.ts`
- Modify: `src/repl.ts`

**Step 1: Write the failing tests**

Add tests for a normal Runtime response showing `Kira · thinking…` before the
response and restoring `Kira > ` afterwards. Add focused cases for
`needs_input` and `failed` outcomes using their distinct prefixes.

**Step 2: Run test to verify it fails**

Run: `npm test -- --run tests/repl.test.ts`

Expected: FAIL because the current REPL only prints `Kira:` and never restores
the prompt.

**Step 3: Write minimal implementation**

Wrap line handling so every non-exit completed path re-prompts. Render the
three `RuntimeResponse` outcome forms with concise distinct labels. Preserve
the existing Ctrl+C and `/exit` behavior.

**Step 4: Run tests to verify it passes**

Run: `npm test -- --run tests/repl.test.ts`

Expected: PASS.

**Step 5: Commit**

```bash
git add src/repl.ts tests/repl.test.ts
git commit -m "feat: show Kira REPL work state"
```

### Task 4: Verify and document the interactive entry point

**Files:**
- Modify: `README.md`
- Test: `tests/repl.test.ts`

**Step 1: Update documentation**

Add a short interactive example showing the startup prompt and the three local
commands. State that `/status` is case-insensitive.

**Step 2: Run full verification**

Run: `npm test && npm run typecheck && npm run build && git diff --check`

Expected: all tests pass, typecheck/build succeed, and diff check is clean.

**Step 3: Manual TTY smoke test**

Run from a clean verification worktree:

```bash
npx kira
```

Verify that typed characters are visible, backspace edits the line, `/STATUS`
renders status, `/help` renders commands, and `/exit` returns to the shell.

**Step 4: Commit**

```bash
git add README.md
git commit -m "docs: explain Kira REPL commands"
```
