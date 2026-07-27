#!/usr/bin/env node

import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const args = process.argv.slice(2);
let stdin = "";
for await (const chunk of process.stdin) stdin += chunk;

if (process.env.FAKE_CODEX_LOG !== undefined) {
  await appendFile(
    process.env.FAKE_CODEX_LOG,
    `${JSON.stringify({ args, stdin })}\n`,
    "utf8",
  );
}

const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const respond = (threadId, payload) => {
  if (threadId !== undefined) emit({ type: "thread.started", thread_id: threadId });
  emit({ type: "turn.started" });
  emit({
    type: "item.completed",
    item: { id: "response", type: "agent_message", text: JSON.stringify(payload) },
  });
  emit({ type: "turn.completed", usage: { input_tokens: 12, output_tokens: 8 } });
};

if (args.includes("workspace-write")) {
  await mkdir(join(process.cwd(), "src"), { recursive: true });
  await writeFile(
    join(process.cwd(), "src", "status-command.ts"),
    "export const statusCommand = '/status';\n",
    "utf8",
  );
  respond("worker-thread", {
    result: {
      status: "completed",
      summary: "Added the /status command module.",
      changedFiles: ["src/status-command.ts"],
      verification: [{ command: "git diff --check", passed: true, output: "fake verification" }],
      risks: [],
    },
  });
} else if (stdin.includes("Current facts after an approved coding task:")) {
  // A resumed Codex turn legitimately omits thread.started.
  respond(undefined, {
    decision: {
      action: "respond",
      response: "I added /status and verified the workspace diff.",
    },
  });
} else {
  respond("reasoner-thread", {
    decision: {
      action: "delegate",
      response: "I will add the smallest useful /status command.",
      taskBrief: {
        title: "Add /status command",
        goal: "Add a /status command to Kira.",
        context: ["This is Kira's self-hosting MVP."],
        constraints: ["Do not commit changes."],
        acceptanceCriteria: ["/status is available as a command module."],
        verificationCommands: ["git diff --check"],
        riskLevel: "low",
      },
    },
  });
}
