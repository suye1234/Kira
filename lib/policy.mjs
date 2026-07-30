const DIRECT_PR_MERGE = /^(?:command\s+)?gh\s+pr\s+merge(?:\s|$)/;

function splitShellSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;
  let escaped = false;

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];

    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      current += character;
      escaped = true;
      continue;
    }
    if (quote) {
      current += character;
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"') {
      current += character;
      quote = character;
      continue;
    }
    if (
      character === ";" ||
      character === "|" ||
      character === "&" ||
      character === "\n" ||
      character === "\r"
    ) {
      segments.push(current);
      current = "";
      if (command[index + 1] === character) index += 1;
      continue;
    }
    current += character;
  }

  segments.push(current);
  return segments;
}

export function checkShellCommand(command) {
  if (typeof command !== "string") return { allowed: true };

  const blocked = splitShellSegments(command).some((segment) =>
    DIRECT_PR_MERGE.test(segment.trim()),
  );

  return blocked
    ? {
        allowed: false,
        rule: "no-direct-pr-merge",
        reason:
          "Kira blocked `gh pr merge`: pull requests must not be merged directly.",
      }
    : { allowed: true };
}
