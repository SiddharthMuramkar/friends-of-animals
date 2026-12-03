// Fails when a server the Playwright journeys ran against logged an error
// (./server-log.ts). CI runs it after the journeys, pass or fail:
// `pnpm check:server-log <log>...`.

import { readFileSync } from "node:fs";

import { serverLogProblems } from "./server-log";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: pnpm check:server-log <server log>...");
  process.exit(2);
}

let failed = false;
for (const file of files) {
  const problems = serverLogProblems(readFileSync(file, "utf8"));
  if (problems.length === 0) {
    console.log(`${file}: no server errors.`);
    continue;
  }
  failed = true;
  console.error(`${file}: ${problems.length} server error(s):`);
  for (const problem of problems) console.error(`::error::${problem}`);
}
if (failed) {
  console.error(
    "The journeys passed or failed with these errors behind them; the full log is printed above."
  );
  process.exit(1);
}
