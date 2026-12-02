import { expect, it, vi } from "vitest";

import {
  isOutboxSignal,
  nightlyOccurrence,
  queuesEnabled,
  vercelWakeup,
} from "./vercel-wake";

it("uses delayed signals for short waits and UTC-minute schedules for long waits", async () => {
  const send = vi.fn(async () => {});
  const schedule = vi.fn(async () => {});
  const now = new Date("2026-12-02T12:00:00Z");
  const wake = vercelWakeup({ now: () => now }, { send, schedule });
  await wake(new Date("2026-12-02T11:59:59Z"));
  await wake(new Date("2026-12-02T12:00:30.123Z"));
  await wake(new Date("2027-01-02T00:00:12Z"));
  await wake(new Date("2027-01-02T00:00:42Z"));
  expect(send.mock.calls).toEqual([
    [{ kind: "wake", dueAt: "2026-12-02T11:59:59.000Z" }, 0],
    [{ kind: "wake", dueAt: "2026-12-02T12:00:30.123Z" }, 31],
  ]);
  expect(schedule).toHaveBeenNthCalledWith(1, "2027-01-02T00:00");
  expect(schedule).toHaveBeenNthCalledWith(2, "2027-01-02T00:00");
});

it("enables Queues only on a hosted APP_ENV=production deployment", () => {
  expect(queuesEnabled({ APP_ENV: "production" })).toBe(false);
  expect(queuesEnabled({ APP_ENV: "ci" })).toBe(false);
  expect(queuesEnabled({ APP_ENV: "local", VERCEL: "1" })).toBe(false);
  expect(queuesEnabled({ APP_ENV: "production", VERCEL: "1" })).toBe(true);
});

it("reads APP_ENV, never VERCEL_ENV", () => {
  // A candidate deployed with --prod --skip-domain consumes only the Queue
  // messages it publishes itself, and Schedules fire on the current
  // deployment only (README "Worker jobs and schedules").
  const hosted = { APP_ENV: "production", VERCEL: "1" } as const;
  expect(
    queuesEnabled({ ...hosted, VERCEL_ENV: "preview" } as typeof hosted)
  ).toBe(true);
  expect(
    queuesEnabled({ APP_ENV: "ci", VERCEL: "1", VERCEL_ENV: "production" } as {
      APP_ENV: "ci";
      VERCEL: string;
    })
  ).toBe(false);
});

it("recognises a direct wake and a one-time schedule's wake as Outbox signals", () => {
  const wake = { kind: "wake", dueAt: "2027-01-02T00:00:00.000Z" };
  expect(isOutboxSignal(wake)).toBe(true);
  expect(
    isOutboxSignal({
      namespace: "foa-outbox",
      source: "dynamic",
      payload: wake,
    })
  ).toBe(true);
  for (const other of [
    undefined,
    "wake",
    { kind: "wake" },
    { kind: "wake", dueAt: "not a date" },
    { kind: "drain", dueAt: wake.dueAt },
    { namespace: "other", source: "dynamic", payload: wake },
    { namespace: "foa-outbox", source: "static", payload: wake },
    { namespace: "foa-outbox", source: "dynamic", payload: { kind: "wake" } },
  ])
    expect(isOutboxSignal(other)).toBe(false);
});

it("reads the nightly static schedule's nominal occurrence, nothing else", () => {
  const run = {
    name: "nightly-repair",
    source: "static",
    scheduledAt: "2026-12-01T22:00:00Z",
  };
  expect(nightlyOccurrence(run)).toBe("2026-12-01T22:00:00.000Z");
  for (const other of [
    undefined,
    { ...run, name: "other" },
    { ...run, source: "dynamic" },
    { ...run, scheduledAt: "soon" },
    { ...run, scheduledAt: 1 },
  ])
    expect(nightlyOccurrence(other)).toBeUndefined();
});
