import {
  readJsonStdin,
  writeJsonStdout,
} from "../lib/json-stdio.mjs";
import { dispatchLibraryAction } from "../lib/library-actions.mjs";
import { resolveStateRoot } from "../lib/state.mjs";

try {
  const request = await readJsonStdin();
  const result = await dispatchLibraryAction(request, {
    stateRoot: resolveStateRoot(),
  });
  writeJsonStdout({ ok: true, result });
} catch (error) {
  writeJsonStdout(
    {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    },
    process.stderr,
  );
  process.exitCode = 1;
}
