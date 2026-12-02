import { AsyncLocalStorage } from "node:async_hooks";
import { tracingChannel } from "node:diagnostics_channel";

import { describe, expect, it } from "vitest";

import { installLatencyTrace, latencyTraceEnabled } from "./latency-trace";

describe("latencyTraceEnabled", () => {
  it("runs only when asked for, and never in production", () => {
    expect(
      latencyTraceEnabled({ FOA_LATENCY_TRACE: "1", APP_ENV: "staging" })
    ).toBe(true);
    expect(latencyTraceEnabled({ FOA_LATENCY_TRACE: "1" })).toBe(true);
    expect(latencyTraceEnabled({ APP_ENV: "staging" })).toBe(false);
    expect(
      latencyTraceEnabled({ FOA_LATENCY_TRACE: "true", APP_ENV: "local" })
    ).toBe(false);
    expect(
      latencyTraceEnabled({ FOA_LATENCY_TRACE: "1", APP_ENV: "production" })
    ).toBe(false);
  });
});

describe("installLatencyTrace", () => {
  it("does nothing in production", () => {
    const lines: string[] = [];
    expect(
      installLatencyTrace(
        { FOA_LATENCY_TRACE: "1", APP_ENV: "production" },
        (line) => lines.push(line)
      )
    ).toBe(false);
    expect(lines).toEqual([]);
  });

  it("logs a query's timings and SQL shape, never its parameters", () => {
    const lines: string[] = [];
    const request = new AsyncLocalStorage<string>();
    const owners: (string | undefined)[] = [];
    expect(
      installLatencyTrace(
        { FOA_LATENCY_TRACE: "1", APP_ENV: "staging" },
        (line) => {
          lines.push(line);
          owners.push(request.getStore());
        }
      )
    ).toBe(true);
    const context = {
      query: 'select "email" from "user"\n  where "id" = $1',
      parameters: ["asha@example.test"],
      connection: 3,
      command: "SELECT",
      queued: 10,
      sent: 10.5,
      firstByte: 12.25,
      complete: 13,
    };
    const query = tracingChannel("postgres:query");
    // Started by one request, completed in another context (the socket's).
    request.run("request-a", () => query.start.publish(context));
    request.run("socket-owner", () => query.asyncEnd.publish(context));

    const events = lines.map((line) => JSON.parse(line) as { e: string });
    expect(events[0]?.e).toBe("trace.instance");
    expect(events.at(-1)).toEqual({
      e: "trace.query",
      conn: 3,
      cmd: "SELECT",
      q: 'select "email" from "user" where "id" = $1',
      queued: 10,
      sent: 10.5,
      firstByte: 12.3,
      complete: 13,
    });
    expect(lines.join("\n")).not.toContain("asha@example.test");
    // Filed under the request that ran the query.
    expect(owners.at(-1)).toBe("request-a");
  });
});
