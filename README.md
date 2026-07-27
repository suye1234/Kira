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

For development:

```bash
npm run dev
npm test
```

## Worker boundary and safety

Kira keeps the Reasoner and Coding Worker in separate Codex threads. The Reasoner always runs with `read-only`; the Worker receives only an approved Task Brief and runs with `workspace-write`. Kira checks the resulting Git workspace evidence before it accepts a worker completion.

The CLI invocation uses explicit `--sandbox read-only` or `--sandbox workspace-write` flags. It does not use dangerous approval-bypass flags. This MVP's automated flow uses a fake Codex executable; it does not claim that a live model run has been accepted.
