import { describe, expect, it } from "vitest";

import { FakeErrorReporter } from "@/test/fakes/errors";

import { deferredErrorReporter } from "./errors-deferred";
import { errorReporterContract } from "./errors.contract";
import type { ErrorReporter } from "./errors";

function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("deferredErrorReporter", () => {
  errorReporterContract("deferredErrorReporter, once started", async () => {
    const fake = new FakeErrorReporter();
    const reporter = deferredErrorReporter(Promise.resolve(fake));
    await reporter.flush(100);
    return {
      reporter,
      sent: () => fake.reported.map(({ error: _error, ...event }) => event),
    };
  });

  it("keeps what was reported before the reporter started, and sends it once it has", async () => {
    const start = later<ErrorReporter>();
    const reporter = deferredErrorReporter(start.promise);
    reporter.report(new Error("first"), { where: "a" });
    reporter.report(new Error("second"));
    const fake = new FakeErrorReporter();
    start.resolve(fake);
    await reporter.flush(100);
    expect(fake.reported.map((r) => r.message)).toEqual(["first", "second"]);
  });

  it("reports straight through once started", async () => {
    const fake = new FakeErrorReporter();
    const reporter = deferredErrorReporter(Promise.resolve(fake));
    await reporter.flush(100);
    reporter.report(new Error("now"));
    expect(fake.reported.map((r) => r.message)).toEqual(["now"]);
  });

  it("flush waits for the start, then flushes the started reporter", async () => {
    const start = later<ErrorReporter>();
    const reporter = deferredErrorReporter(start.promise);
    let flushedWith: number | undefined;
    const flushing = reporter.flush(500);
    start.resolve({
      report: () => {},
      flush: async (timeoutMs) => {
        flushedWith = timeoutMs;
        return true;
      },
    });
    await expect(flushing).resolves.toBe(true);
    expect(flushedWith).toBeGreaterThan(0);
    expect(flushedWith).toBeLessThanOrEqual(500);
  });

  it("flush gives up after its timeout when the reporter never starts", async () => {
    const reporter = deferredErrorReporter(
      new Promise<ErrorReporter>(() => {})
    );
    reporter.report(new Error("lost"));
    await expect(reporter.flush(20)).resolves.toBe(false);
  });

  it("keeps at most `maxQueued` reports while starting", async () => {
    const start = later<ErrorReporter>();
    const reporter = deferredErrorReporter(start.promise, { maxQueued: 2 });
    for (const n of [1, 2, 3]) reporter.report(new Error(`e${n}`));
    const fake = new FakeErrorReporter();
    start.resolve(fake);
    await reporter.flush(100);
    expect(fake.reported.map((r) => r.message)).toEqual(["e1", "e2"]);
  });
});
