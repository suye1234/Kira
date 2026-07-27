#!/usr/bin/env node

const scenario = process.env.FAKE_CODEX_SCENARIO ?? "success";
let stdin = "";

for await (const chunk of process.stdin) {
  stdin += chunk;
}

const emit = (event) => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};

switch (scenario) {
  case "success":
    emit({ type: "thread.started", thread_id: "thread-new" });
    emit({ type: "turn.started" });
    emit({
      type: "item.completed",
      item: {
        id: "message-1",
        type: "agent_message",
        text: JSON.stringify({ argv: process.argv.slice(2), stdin }),
      },
    });
    emit({
      type: "turn.completed",
      usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 4 },
    });
    break;
  case "resume":
    emit({ type: "turn.started" });
    emit({
      type: "item.completed",
      item: {
        id: "message-resume",
        type: "agent_message",
        text: JSON.stringify({ argv: process.argv.slice(2), stdin }),
      },
    });
    emit({ type: "turn.completed", usage: { input_tokens: 3, output_tokens: 2 } });
    break;
  case "process-failure":
    process.stderr.write("bounded process failure\n");
    process.exitCode = 7;
    break;
  case "timeout":
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    break;
  case "malformed":
    process.stdout.write('{"type":"thread.started","thread_id":"broken"\n');
    break;
  case "failed-turn":
    emit({ type: "thread.started", thread_id: "thread-failed" });
    emit({ type: "turn.failed", error: { message: "turn could not finish" } });
    break;
  case "error":
    emit({ type: "thread.started", thread_id: "thread-error" });
    emit({ type: "error", message: "stream error" });
    break;
  case "missing-thread":
    emit({
      type: "item.completed",
      item: { id: "message-2", type: "agent_message", text: "response" },
    });
    emit({ type: "turn.completed" });
    break;
  case "missing-final":
    emit({ type: "thread.started", thread_id: "thread-no-final" });
    emit({ type: "turn.completed" });
    break;
  case "large-output":
    emit({ type: "thread.started", thread_id: "thread-large" });
    emit({
      type: "item.completed",
      item: { id: "message-large", type: "agent_message", text: "x".repeat(8192) },
    });
    emit({ type: "turn.completed" });
    break;
  default:
    process.stderr.write(`unknown fake scenario: ${scenario}\n`);
    process.exitCode = 64;
}
