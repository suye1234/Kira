import { readJsonStdin, writeJsonStdout } from "../../lib/json-stdio.mjs";
import { checkShellCommand } from "../../lib/policy.mjs";

async function main() {
  const event = await readJsonStdin();
  if (
    event?.hook_event_name !== "PreToolUse" ||
    event.tool_name !== "Bash"
  ) {
    return;
  }

  const result = checkShellCommand(event.tool_input?.command);
  if (result.allowed) return;

  writeJsonStdout({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: result.reason,
    },
  });
}

await main();
