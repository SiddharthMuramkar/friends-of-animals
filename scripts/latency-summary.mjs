// Summarises scripts/latency-bench.mjs results as the #324 gate's table
// (docs/vps-exit/latency.md): per journey, step and mode, the sample count,
// failures, verified-idle count, median, p90 and max in ms, and for cold
// modes the median added over the same step warm. Failed samples are
// counted, never turned into timings.
//
//   node scripts/latency-summary.mjs results/*.jsonl

import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
if (!files.length) {
  process.stderr.write(
    "Usage: node scripts/latency-summary.mjs results.jsonl ...\n",
  );
  process.exit(2);
}
const rows = files.flatMap((file) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line)),
);

// "cold-open+3s" and the like: cold-open with think time (round 3).
const MODES = [
  "warm",
  "cold",
  "cold-open",
  ...new Set(
    rows
      .map((r) => r.mode)
      .filter((m) => typeof m === "string" && m.startsWith("cold-open+"))
      .toSorted((a, b) => parseFloat(a.slice(10)) - parseFloat(b.slice(10))),
  ),
];
const groups = new Map();
const keyOf = (scenario, step, mode) => [scenario, step, mode].join("|");
function group(scenario, step, mode) {
  const key = keyOf(scenario, step, mode);
  if (!groups.has(key))
    groups.set(key, { scenario, step, mode, values: [], failed: 0, idle: 0 });
  return groups.get(key);
}

const samples = rows.filter((r) => r.event === "sample");
// A confirm step's first POST is the fallback's test checkout, standing in
// for the gateway's own checkout (third-party time); the app's part starts
// with its second POST, the confirmation (scripts/latency-bench.mjs).
const APP_PART = " (app part, after the test gateway)";
for (const row of rows.filter((r) => r.event === "step")) {
  const g = group(row.scenario, row.step, row.mode);
  const split =
    row.step === "confirm_test_payment" && row.postStarts?.length >= 2
      ? group(row.scenario, row.step + APP_PART, row.mode)
      : null;
  if (row.status !== "passed") {
    g.failed++;
    if (split) split.failed++;
  } else {
    g.values.push(row.elapsedMs);
    if (row.idleVerified === "control_plane_idle") g.idle++;
    if (split) {
      split.values.push(row.elapsedMs - row.postStarts[1]);
      if (row.idleVerified === "control_plane_idle") split.idle++;
    }
  }
}
for (const row of samples) {
  const g = group(row.scenario, "whole journey (actions)", row.mode);
  if (row.status !== "passed") g.failed++;
  else {
    g.values.push(row.actionWaitMs);
    if (row.idleVerified === "control_plane_idle") g.idle++;
  }
}

function stats(values) {
  const s = values.toSorted((a, b) => a - b);
  const n = s.length;
  if (!n) return { n, median: null, p90: null, max: null };
  return {
    n,
    median: (s[Math.floor((n - 1) / 2)] + s[Math.floor(n / 2)]) / 2,
    p90: s[Math.ceil(n * 0.9) - 1],
    max: s[n - 1],
  };
}

const failedSamples = samples.filter((s) => s.status !== "passed");
console.log(
  `Samples: ${samples.length}, failed: ${failedSamples.length}` +
    (failedSamples.length
      ? ` (${failedSamples.map((s) => `${s.scenario}/${s.mode}#${s.sample} at ${s.failedAt}: ${s.error}`).join("; ")})`
      : ""),
);
console.log("");
console.log(
  "| Journey | Step | Mode | n | Failed | Idle verified | Median ms | p90 ms | Max ms | Cold added (median) |",
);
console.log("|---|---|---|---:|---:|---:|---:|---:|---:|---:|");
const ordered = [...groups.values()].sort(
  (a, b) =>
    a.scenario.localeCompare(b.scenario) ||
    (a.step.startsWith("whole") ? 1 : 0) -
      (b.step.startsWith("whole") ? 1 : 0) ||
    MODES.indexOf(a.mode) - MODES.indexOf(b.mode),
);
const seenSteps = [];
for (const g of ordered)
  if (!seenSteps.some((s) => s.scenario === g.scenario && s.step === g.step))
    seenSteps.push(g);
for (const { scenario, step } of seenSteps)
  for (const mode of MODES) {
    const g = groups.get(keyOf(scenario, step, mode));
    if (!g) continue;
    const s = stats(g.values);
    const warm = stats(groups.get(keyOf(scenario, step, "warm"))?.values ?? []);
    const added =
      mode !== "warm" && s.median !== null && warm.median !== null
        ? Math.round(s.median - warm.median)
        : "";
    console.log(
      `| ${scenario} | ${step} | ${mode} | ${s.n} | ${g.failed} | ${mode === "warm" ? "" : g.idle} | ${s.median ?? "—"} | ${s.p90 ?? "—"} | ${s.max ?? "—"} | ${added} |`,
    );
  }
