# Kira REPL Usability Design

**Date:** 2026-07-28  
**Status:** Approved

## Goal

Make Kira's terminal entry point immediately understandable and reliably
interactive without introducing a full-screen TUI framework.

## Decision

Kira will keep Node's `readline`-based REPL and adopt the interaction
principles that make OpenCode's terminal UI discoverable: an explicit ready
state, a persistent input affordance, clear local commands, and visible work
state. It will not adopt OpenCode's OpenTUI renderer, panes, dialogs, or
keybinding system in the MVP.

## Interaction Contract

On startup Kira prints a compact banner containing the project path, role
availability, and the local commands `/help`, `/status`, and `/exit`. It then
displays the standard `Kira > ` readline prompt. The prompt is displayed again
after every response, local command, cancellation, or recoverable error.

Commands are trimmed and case-insensitive. Unknown slash commands are handled
locally with a short help message; they must not invoke the Reasoner.

While a normal message is waiting for Kira, the REPL prints a single
`Kira · thinking…` line before calling the runtime. A completed response is
rendered with `Kira:`, a needs-input outcome with `Kira · input needed:`, and a
failure with `Kira · unable to continue:`. The failure message remains concise
and explains that `/status` can inspect local state and the request can be
retried.

## Boundaries

This change only improves the terminal presentation layer. It does not change
Reasoner/Worker permissions, task policy, session storage, the worker protocol,
or add terminal dependencies. Existing Ctrl+C semantics remain intact.

## Verification

REPL tests cover startup banner and prompt invocation, prompt restoration after
normal and local commands, case-insensitive command dispatch, unknown command
handling without a Runtime call, and outcome-specific presentation. A manual
TTY smoke test verifies that typed characters are visible and editable.
