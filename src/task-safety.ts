import type { TaskBrief } from "./protocol.js";

export interface ParsedVerificationCommand {
  command: string;
  args: string[];
}

const ShellSyntax = /(?:[|&;><`]|\$\(|\r|\n)/;
const SensitiveData = /\b(?:api[_-]?key|token|secret|password|credential|private[_-]?key)\b/i;
const ProhibitedAction = /\b(?:git\s+(?:commit|push|tag|reset)|(?:npm|pnpm|yarn|bun)\s+publish|deploy|release|publish|upload|curl|wget|ssh|scp|rsync)\b/i;
const BroadDeletion = /\brm\s+-[a-z]*r[a-z]*\s+(?:\/|\.|\*|~)/i;
const CommitIntent = /\b(?:commit|check\s*in)\b/i;
const CommitProhibition = /\b(?:do not|don't|never|without)\b[^.\n]*\b(?:commit|check\s*in)\b/i;
const DestructiveProjectTarget = /\b(?:delete|remove|wipe|erase)\b[^.\n]*\b(?:project|repository|repo|workspace)\b/i;
const BroadFileDeletionIntent = /\b(?:delete|remove|wipe|erase)\b[^.\n]*\b(?:all|entire|whole|every)\b[^.\n]*\b(?:files?|directories|tree)\b/i;
const OutsideWorkspaceWrite = /\b(?:write|save|create|modify|move|copy|generate)\b[^\n.]*(?:~\/|\.\.\/|\/(?:tmp|etc|var|users|home|opt|usr)\b)/i;

function containsUnsafeText(value: string): boolean {
  return SensitiveData.test(value) || ProhibitedAction.test(value) || BroadDeletion.test(value) || (CommitIntent.test(value) && !CommitProhibition.test(value)) || DestructiveProjectTarget.test(value) || BroadFileDeletionIntent.test(value) || OutsideWorkspaceWrite.test(value);
}

/**
 * Accept only direct, argv-style project verification commands. Shell syntax,
 * paths that escape the project, and external/network executables are refused.
 */
export function parseSafeVerificationCommand(
  input: string,
): ParsedVerificationCommand | undefined {
  if (input.trim() !== input || input.length === 0 || ShellSyntax.test(input) || containsUnsafeText(input)) {
    return undefined;
  }
  const parts = input.split(/\s+/);
  const [command, ...args] = parts;
  if (command === undefined || command.startsWith("/") || command.includes("..")) return undefined;
  if (args.some((arg) => arg.startsWith("/") || arg.split("/").includes(".."))) return undefined;

  const allowed = new Set(["npm", "pnpm", "yarn", "bun", "git", "tsc", "vitest"]);
  if (!allowed.has(command)) return undefined;
  if (command === "git" && !(args[0] === "diff" || args[0] === "status")) return undefined;
  if (["npm", "pnpm", "yarn", "bun"].includes(command) && !["test", "run"].includes(args[0] ?? "")) return undefined;
  return { command, args };
}

export function taskRequiresUserApproval(taskBrief: TaskBrief): string | undefined {
  if (taskBrief.riskLevel === "high") return "The proposed task is high risk.";

  const descriptiveText = [
    taskBrief.title,
    taskBrief.goal,
    ...taskBrief.context,
    ...taskBrief.constraints,
    ...taskBrief.acceptanceCriteria,
  ];
  if (descriptiveText.some(containsUnsafeText)) {
    return "The proposed task may perform a restricted external or sensitive action.";
  }
  if (taskBrief.verificationCommands.some((command) => parseSafeVerificationCommand(command) === undefined)) {
    return "The proposed verification command is not safe to execute automatically.";
  }
  return undefined;
}
