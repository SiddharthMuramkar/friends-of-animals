// Summarises the database timing a FOA_LATENCY_TRACE=1 deployment logged
// (src/server/db/latency-trace.ts), per request, from `vercel logs --json`
// output (docs/vps-exit/latency.md). Prints one JSON line per request:
// route, new connections and their setup time, query count and the time
// spent waiting on the database, with no SQL parameters or personal data.
//
//   vercel logs --json --since 30m -n 5000 > logs.jsonl
//   node scripts/latency-traces.mjs logs.jsonl [request-id ...]

import { readFileSync } from "node:fs";

const [file, ...only] = process.argv.slice(2);
if (!file) {
  process.stderr.write(
    "Usage: node scripts/latency-traces.mjs logs.jsonl [request-id ...]\n"
  );
  process.exit(2);
}

const requests = new Map();
for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.trim()) continue;
  let row;
  try {
    row = JSON.parse(line);
  } catch {
    continue;
  }
  const data = row.type === "log" ? row.data : row;
  if (!data?.requestId || typeof data.message !== "string") continue;
  if (only.length && !only.some((id) => data.requestId.endsWith(id))) continue;
  const entry = requests.get(data.requestId) ?? {
    id: data.requestId,
    at: data.timestamp,
    method: data.requestMethod,
    path: data.requestPath,
    region: data.region,
    events: [],
  };
  requests.set(data.requestId, entry);
  for (const part of data.message.split("\n")) {
    if (!part.startsWith('{"e":"trace.')) continue;
    try {
      entry.events.push(JSON.parse(part));
    } catch {
      // A truncated line.
    }
  }
}

const round = (n) => Math.round(n);
for (const r of [...requests.values()].sort((a, b) => (a.at < b.at ? -1 : 1))) {
  const queries = r.events.filter((e) => e.e === "trace.query");
  const connects = r.events.filter((e) => e.e === "trace.connect");
  const instance = r.events.find((e) => e.e === "trace.instance");
  if (!queries.length && !connects.length && !instance) continue;
  const starts = queries.map((q) => q.queued).filter(Number.isFinite);
  const ends = queries.map((q) => q.complete).filter(Number.isFinite);
  // Union of the intervals in which at least one query was outstanding:
  // the time this request spent waiting on the database.
  const spans = queries
    .filter((q) => Number.isFinite(q.queued) && Number.isFinite(q.complete))
    .map((q) => [q.queued, q.complete])
    .sort((a, b) => a[0] - b[0]);
  let busy = 0;
  let edge = -Infinity;
  for (const [s, e] of spans) {
    if (e <= edge) continue;
    busy += e - Math.max(s, edge);
    edge = e;
  }
  const waitForConn = queries.reduce(
    (sum, q) => sum + (Number.isFinite(q.sent) ? q.sent - q.queued : 0),
    0
  );
  console.log(
    JSON.stringify({
      at: r.at,
      id: r.id.split("-").slice(-1)[0],
      method: r.method,
      path: r.path,
      region: r.region,
      coldInstance: instance ? true : undefined,
      queries: queries.length,
      failed: queries.filter((q) => q.failed).length || undefined,
      connects: connects.length,
      connectMs: connects.map((c) => round(c.durationMs)),
      dbSpanMs: starts.length
        ? round(Math.max(...ends) - Math.min(...starts))
        : 0,
      dbBusyMs: round(busy),
      queuedBeforeSendMs: round(waitForConn),
    })
  );
}
