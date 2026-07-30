import { enableCurrentProject } from "../../../lib/actions.mjs";
import { resolveStateRoot } from "../../../lib/state.mjs";

try {
  const result = await enableCurrentProject({
    stateRoot: resolveStateRoot(),
  });
  process.stdout.write(`${result.message}\n`);
} catch (error) {
  process.stderr.write(`Kira could not enable project memory: ${error.message}\n`);
  process.exitCode = 1;
}
