import { AsyncLocalStorage } from "node:async_hooks";
import { tracingChannel } from "node:diagnostics_channel";

import { describe, expect, it, vi } from "vitest";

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

describe("logInstanceReady", () => {
  it("says nothing when the trace is off", async () => {
    vi.resetModules();
    const fresh = await import("./latency-trace");
    const lines: string[] = [];
    fresh.installLatencyTrace({ APP_ENV: "ci" }, (line) => lines.push(line));
    fresh.logInstanceReady(12.34, (line) => lines.push(line));
    expect(lines).toEqual([]);
  });

  it("logs how long the error reporter took to start, and the uptime", async () => {
    vi.resetModules();
    const fresh = await import("./latency-trace");
    const lines: string[] = [];
    fresh.installLatencyTrace(
      { FOA_LATENCY_TRACE: "1", APP_ENV: "ci" },
      () => {}
    );
    fresh.logInstanceReady(12.34, (line) => lines.push(line));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      e: "trace.ready",
      errorReporterMs: 12.3,
      uptimeMs: expect.any(Number),
    });
  });
});

describe("installLatencyTrace's request timing", () => {
  it("logs each request's method, duration and CPU time, never its URL", async () => {
    vi.resetModules();
    const fresh = await import("./latency-trace");
    const { channel } = await import("node:diagnostics_channel");
    const { EventEmitter } = await import("node:events");
    const lines: string[] = [];
    fresh.installLatencyTrace(
      { FOA_LATENCY_TRACE: "1", APP_ENV: "ci" },
      (line) => lines.push(line)
    );
    const response = new EventEmitter();
    channel("http.server.request.start").publish({
      request: { method: "POST", url: "/donate/checkout/secret?t=token" },
      response,
    });
    response.emit("finish");
    const http = lines
      .map((l) => JSON.parse(l))
      .filter((l) => l.e === "trace.http");
    expect(http).toEqual([
      {
        e: "trace.http",
        method: "POST",
        start: expect.any(Number),
        end: expect.any(Number),
        durationMs: expect.any(Number),
        cpuMs: expect.any(Number),
        loopBusy: expect.any(Number),
      },
    ]);
    expect(lines.join("\n")).not.toContain("secret");
  });
});
