// Opt-in database timing for the latency gate (#324, docs/vps-exit/latency.md).
// With FOA_LATENCY_TRACE=1 outside production, every new connection and every
// query the app's postgres.js client runs is logged as one JSON line: when it
// was queued, sent, answered and completed, on which connection, and the
// statement's SQL text without its parameters. Nothing personal: values are
// sent as bind parameters and never reach these lines. Off by default; a
// production deployment never turns it on.

import { AsyncResource } from "node:async_hooks";
import { channel, tracingChannel } from "node:diagnostics_channel";
import { performance as nodePerformance } from "node:perf_hooks";

// A query completes in its socket's async context, which belongs to whichever
// request opened the connection. Each event is logged through a function
// bound when the query or connection started, so the platform files the
// line under the request that ran it.
type Bound = { traceLog?: (line: string) => void };

type QueryTrace = Bound & {
  query: string | null;
  connection: number | null;
  command: string | null;
  queued: number | null;
  sent: number | null;
  firstByte: number | null;
  complete: number | null;
  error?: unknown;
};

type ConnectTrace = Bound & {
  host: string | null;
  sslnegotiation: string;
  start?: number;
  error?: unknown;
};

export type LatencyTraceEnv = {
  FOA_LATENCY_TRACE?: string | undefined;
  APP_ENV?: string | undefined;
};

/** Whether the trace may run: asked for, and not production. */
export function latencyTraceEnabled(env: LatencyTraceEnv): boolean {
  return env.FOA_LATENCY_TRACE === "1" && env.APP_ENV !== "production";
}

const ms = (value: number | null) =>
  value === null ? null : Math.round(value * 10) / 10;

/** The statement's first words: enough to tell queries apart. */
function shape(sql: string | null): string | null {
  if (sql === null) return null;
  return sql.replace(/\s+/g, " ").slice(0, 120);
}

let installed = false;

/** Subscribes once per instance; `log` receives one object per event. */
export function installLatencyTrace(
  env: LatencyTraceEnv,
  log: (line: string) => void = (line) => console.info(line)
): boolean {
  if (installed || !latencyTraceEnabled(env)) return installed;
  installed = true;
  const instanceStart = performance.now();
  log(
    JSON.stringify({
      e: "trace.instance",
      at: ms(instanceStart),
      uptimeMs: Math.round(process.uptime() * 1000),
    })
  );

  const bind = (message: object) => {
    (message as Bound).traceLog = AsyncResource.bind(log);
  };
  const emit = (message: Bound, line: object) =>
    (message.traceLog ?? log)(JSON.stringify(line));

  tracingChannel<object, QueryTrace>("postgres:query").subscribe({
    start: bind,
    end() {},
    asyncStart() {},
    asyncEnd(message) {
      const context = message as QueryTrace;
      emit(context, {
        e: "trace.query",
        conn: context.connection,
        cmd: context.command,
        q: shape(context.query),
        queued: ms(context.queued),
        sent: ms(context.sent),
        firstByte: ms(context.firstByte),
        complete: ms(context.complete),
        failed: context.error === undefined ? undefined : true,
      });
    },
    error() {},
  });

  tracingChannel<object, ConnectTrace>("postgres:connect").subscribe({
    start(message) {
      bind(message);
      (message as ConnectTrace).start = performance.now();
    },
    end() {},
    asyncStart() {},
    asyncEnd(message) {
      const context = message as ConnectTrace;
      const end = performance.now();
      emit(context, {
        e: "trace.connect",
        neg: context.sslnegotiation,
        start: ms(context.start ?? null),
        end: ms(end),
        durationMs: ms(end - (context.start ?? end)),
        failed: context.error === undefined ? undefined : true,
      });
    },
    error() {},
  });

  // Each HTTP request the instance serves: when it arrived and finished, by
  // the same clock as the queries, with how busy the event loop was in
  // between (1 = CPU-bound the whole time), to split a slow response into
  // waiting and computing. No URL: only the method.
  channel("http.server.request.start").subscribe((message) => {
    const { request, response } = message as {
      request: { method?: string };
      response: { once(event: "finish", listener: () => void): unknown };
    };
    const start = performance.now();
    const loop = nodePerformance.eventLoopUtilization();
    const cpu = process.cpuUsage();
    response.once("finish", () => {
      const end = performance.now();
      const used = process.cpuUsage(cpu);
      log(
        JSON.stringify({
          e: "trace.http",
          method: request.method ?? null,
          start: ms(start),
          end: ms(end),
          durationMs: ms(end - start),
          cpuMs: ms((used.user + used.system) / 1000),
          loopBusy:
            Math.round(
              nodePerformance.eventLoopUtilization(loop).utilization * 100
            ) / 100,
        })
      );
    });
  });

  channel("postgres:pool").subscribe((message) => {
    const event = message as { event?: string; connection?: number | null };
    if (event.event === "wait" || event.event === "open")
      log(
        JSON.stringify({
          e: "trace.pool",
          ev: event.event,
          conn: event.connection ?? null,
          at: ms(performance.now()),
        })
      );
  });
  return true;
}

/**
 * With the trace on, logs that this instance has finished `register`:
 * how long starting the error reporter took, and the process uptime, which
 * splits a cold start into the platform's part and the app's.
 */
export function logInstanceReady(
  errorReporterMs: number,
  log: (line: string) => void = (line) => console.info(line)
): void {
  if (!installed) return;
  log(
    JSON.stringify({
      e: "trace.ready",
      errorReporterMs: ms(errorReporterMs),
      uptimeMs: Math.round(process.uptime() * 1000),
    })
  );
}
