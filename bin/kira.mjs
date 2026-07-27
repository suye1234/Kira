#!/usr/bin/env node
import { main } from "../dist/cli.js";

main().catch((error) => {
  const message = error instanceof Error ? error.message : "Unknown startup failure";
  process.stderr.write(`Kira could not start: ${message}\n`);
  process.exitCode = 1;
});
