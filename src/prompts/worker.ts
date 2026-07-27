import type { TaskBrief } from "../protocol.js";

export function buildWorkerPrompt(taskBrief: TaskBrief): string {
  return [
    "Implement only the approved task brief below in the current workspace.",
    "Do not widen scope or commit changes.",
    "Approved TaskBrief:",
    JSON.stringify(taskBrief, undefined, 2),
    "Return only JSON that conforms to the supplied worker result schema.",
  ].join("\n\n");
}
