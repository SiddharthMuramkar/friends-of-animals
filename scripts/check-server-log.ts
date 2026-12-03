// Fails when a server the Playwright journeys ran against logged an error
// (./server-log.ts). CI runs it after the journeys, pass or fail:
// `pnpm check:server-log <log>...`. Lines of a known Next.js bug that the
// installed version still has are shown as warnings instead.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { serverLogProblems, upstreamNextBugs } from "./server-log";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: pnpm check:server-log <server log>...");
  process.exit(2);
}

const { version: nextVersion } = createRequire(import.meta.url)(
  "next/package.json"
) as { version: string };

let failed = false;
for (const file of files) {
  const { faults, upstream } = upstreamNextBugs(
    serverLogProblems(readFileSync(file, "utf8")),
    nextVersion
  );
  for (const line of upstream) console.log(`::warning::${line}`);
  if (faults.length === 0) {
    console.log(`${file}: no server errors.`);
    continue;
  }
  failed = true;
  console.error(`${file}: ${faults.length} server error(s):`);
  for (const fault of faults) console.error(`::error::${fault}`);
}
if (failed) {
  console.error(
    "The server logged these errors behind the journeys; its full log is printed above."
  );
  process.exit(1);
}
