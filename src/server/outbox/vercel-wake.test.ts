import { expect, it, vi } from "vitest";

import { readFileSync } from "node:fs";

import {
  isOutboxSignal,
  NIGHTLY_SCHEDULE,
  NIGHTLY_TOPIC,
  OUTBOX_TOPIC,
  SCAN_TOPIC,
  MEDIA_TOPIC,
  nightlyOccurrence,
  queuesEnabled,
  vercelWakeup,
} from "./vercel-wake";

it("uses delayed signals for short waits and UTC-minute schedules for long waits", async () => {
  const send = vi.fn(async () => {});
  const schedule = vi.fn(async () => {});
  const now = new Date("2026-12-02T12:00:00Z");
  const wake = vercelWakeup({ now: () => now }, { send, schedule });
  await wake(new Date("2026-12-02T11:59:59Z"), "default");
  await wake(new Date("2026-12-02T12:00:30.123Z"), "default");
  await wake(new Date("2027-01-02T00:00:12Z"), "default");
  await wake(new Date("2027-01-02T00:00:42Z"), "default");
  expect(send.mock.calls).toEqual([
    [{ kind: "wake", dueAt: "2026-12-02T11:59:59.000Z" }, 0, "default"],
    [{ kind: "wake", dueAt: "2026-12-02T12:00:30.123Z" }, 31, "default"],
  ]);
  expect(schedule).toHaveBeenNthCalledWith(1, "2027-01-02T00:00", "default");
  expect(schedule).toHaveBeenNthCalledWith(2, "2027-01-02T00:00", "default");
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

it("names the same topics and nightly schedule as vercel.json", () => {
  // vercel.json can't import constants; this keeps the two in step.
  const config = JSON.parse(
    readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")
  ) as {
    functions: Record<string, { experimentalTriggers: { topic: string }[] }>;
    schedules: Record<string, { topic: string }>;
  };
  const topic = (route: string) =>
    config.functions[`src/app/api/queues/${route}/route.ts`]
      ?.experimentalTriggers[0]?.topic;
  expect(topic("outbox")).toBe(OUTBOX_TOPIC);
  expect(topic("nightly")).toBe(NIGHTLY_TOPIC);
  expect(topic("scan")).toBe(SCAN_TOPIC);
  expect(topic("media")).toBe(MEDIA_TOPIC);
  expect(config.schedules[NIGHTLY_SCHEDULE]?.topic).toBe(NIGHTLY_TOPIC);
});

it("uses separate topics/namespaces for scans and media, sending only a time", async () => {
  const send = vi.fn(async () => {});
  const schedule = vi.fn(async () => {});
  const now = new Date("2026-12-02T12:00:00Z");
  const wake = vercelWakeup({ now: () => now }, { send, schedule });
  await wake(now, "scan");
  const later = new Date("2027-01-02T00:00:42Z");
  await wake(later, "media");
  expect(send).toHaveBeenCalledWith(
    { kind: "wake", dueAt: now.toISOString() },
    0,
    "scan"
  );
  expect(schedule).toHaveBeenCalledWith("2027-01-02T00:00", "media");
  const signal = {
    namespace: MEDIA_TOPIC,
    source: "dynamic",
    payload: { kind: "wake", dueAt: later.toISOString() },
  };
  expect(isOutboxSignal(signal, "media")).toBe(true);
  expect(isOutboxSignal(signal, "scan")).toBe(false);
});
