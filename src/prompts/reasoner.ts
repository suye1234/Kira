import type { CompletionContext, RuntimeContext } from "../roles.js";
import { KiraIdentity } from "./kira.js";

function workspaceFacts(context: RuntimeContext): object {
  return {
    projectPath: context.projectPath,
    clean: context.workspace.clean,
    changedPaths: context.workspace.changedPaths,
    recentTurns: context.recentTurns,
    userMessage: context.userMessage,
    reasonerPermissions: context.permissions,
    workerAvailability: {
      workspaceWrite: true,
      scope: "the current project only, subject to Kira runtime policy",
    },
  };
}

export function buildReasonerPrompt(context: RuntimeContext): string {
  return [
    KiraIdentity,
    "You are the read-only Reasoner. Kira can delegate an allowed coding task to a separate workspace-write Worker.",
    "For a bounded requested project change, return a delegate decision with a safe TaskBrief; do not ask the user to grant workspace write permission solely because you are read-only.",
    "Current facts:",
    JSON.stringify(workspaceFacts(context), undefined, 2),
    "Return only JSON that conforms to the supplied decision schema.",
  ].join("\n\n");
}

export function buildDecisionRepairPrompt(): string {
  return [
    KiraIdentity,
    "Your previous response did not match the required decision schema.",
    "Repair it now. Return only one JSON object that conforms to the supplied decision schema.",
  ].join("\n\n");
}

export function buildSummaryPrompt(context: CompletionContext): string {
  return [
    KiraIdentity,
    "Current facts after an approved coding task:",
    JSON.stringify(
      {
        taskBrief: context.task.taskBrief,
        workerResult: context.result,
        workspace: {
          clean: context.workspace.clean,
          changedPaths: context.workspace.changedPaths,
        },
      },
      undefined,
      2,
    ),
    "Return only JSON that conforms to the supplied decision schema, using a respond decision with a concise factual summary.",
  ].join("\n\n");
}
