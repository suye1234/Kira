import { rememberForCurrentProject } from "../../../lib/actions.mjs";
import { resolveStateRoot } from "../../../lib/state.mjs";

try {
  const fact = process.argv.slice(2).join(" ");
  const result = await rememberForCurrentProject({
    stateRoot: resolveStateRoot(),
    fact,
  });
  process.stdout.write(`${result.message}\n`);
} catch (error) {
  process.stderr.write(
    `Kira could not remember this project fact: ${error.message}\n`,
  );
  process.exitCode = 1;
}
