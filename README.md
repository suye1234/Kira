# Kira

Kira is a local terminal MVP for a long-lived work partner that delegates bounded coding tasks to a separate Coding Worker.

## Requirements

- Node.js 20.19+ (or Node.js 22.12+)
- Git
- Codex CLI available on `PATH` for an interactive run

## Run locally

```bash
npm install
npm run build
npx kira
```

Run Kira from the repository it should inspect. Its local session state is stored under `.kira/` in that repository.

## MVP validation status

The core delegation loop has been validated once with a live Codex CLI run:

1. A read-only Reasoner turned a user request into a bounded task decision.
2. An isolated `workspace-write` Worker created the requested file without committing it.
3. Kira persisted task evidence, attributed the actual changed path, and independently ran `git diff --check`.
4. A final Reasoner response reported the verified result.

This is an MVP validation result, not a production-readiness claim. It does not include a Devin adapter, long-term personal memory, a GUI/full-screen TUI, or production hardening.

## Interactive use

Kira is a line-oriented terminal REPL, not a full-screen TUI. After it starts, it prints a short banner and presents a `Kira > ` prompt. Your terminal handles normal input editing, cursor movement, and command history.

Enter a request at the prompt to ask Kira to reason about the work and, when appropriate, delegate a bounded coding task to Codex. For example:

```text
Kira > Please add docs/mvp-check.md with a short note for this verification. Do not commit the change.
```

While Kira is working, it prints a concise activity message. It restores the `Kira > ` prompt after every response, status report, or error.

### Local commands

These commands are handled locally and do not call Codex. Command names are case-insensitive.

| Command | What it does |
| --- | --- |
| `/help` | Show the available commands. |
| `/status` | Show the project path, Git cleanliness, Codex role availability, and current session state. |
| `/exit` | Leave Kira. |

Press `Ctrl+C` while a worker task is active to request cancellation; press it again to leave Kira. When no task is active, `Ctrl+C` leaves Kira.

If a request cannot be completed, Kira reports that it was unable to continue and suggests `/status` so you can inspect its local state before retrying.

For development:

```bash
npm run dev
npm test
```

## Worker boundary and safety

Kira keeps the Reasoner and Coding Worker in separate Codex threads. The Reasoner always runs with `read-only`; the Worker receives only an approved Task Brief and runs with `workspace-write`. Kira checks the resulting Git workspace evidence before it accepts a worker completion.

The CLI invocation uses explicit `--sandbox read-only` or `--sandbox workspace-write` flags. It does not use dangerous approval-bypass flags. This MVP's automated flow uses a fake Codex executable; it does not claim that a live model run has been accepted.
