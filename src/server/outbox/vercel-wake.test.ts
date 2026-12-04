import { expect, it, vi } from "vitest";

import { readFileSync } from "node:fs";

import {
  isOutboxSignal,
  MEDIA_TOPIC,
  queueSignal,
  SCAN_TOPIC,
  topicOf,
  NIGHTLY_SCHEDULE,
  NIGHTLY_TOPIC,
  OUTBOX_TOPIC,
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
  expect(config.schedules[NIGHTLY_SCHEDULE]?.topic).toBe(NIGHTLY_TOPIC);
});

it("names the queue in Scan and media wake-ups and in their per-topic schedules", async () => {
  const send = vi.fn(async () => {});
  const schedule = vi.fn(async () => {});
  const now = new Date("2026-12-02T12:00:00Z");
  const wake = vercelWakeup({ now: () => now }, { send, schedule });
  await wake(new Date("2026-12-02T12:00:10Z"), "scan");
  await wake(new Date("2026-12-02T12:00:00Z"), "media");
  await wake(new Date("2027-01-02T00:00:12Z"), "media");
  expect(send.mock.calls).toEqual([
    [{ kind: "wake", queue: "scan", dueAt: "2026-12-02T12:00:10.000Z" }, 10],
    [{ kind: "wake", queue: "media", dueAt: "2026-12-02T12:00:00.000Z" }, 0],
  ]);
  expect(schedule.mock.calls).toEqual([["2027-01-02T00:00", "media"]]);
  expect(topicOf("default")).toBe(OUTBOX_TOPIC);
  expect(topicOf("scan")).toBe(SCAN_TOPIC);
  expect(topicOf("media")).toBe(MEDIA_TOPIC);
});

it("reads a Scan or media signal only from its own topic, with its own queue named", () => {
  const scan = {
    kind: "wake",
    queue: "scan",
    dueAt: "2027-01-02T00:00:00.000Z",
  };
  const media = { ...scan, queue: "media" };
  expect(queueSignal(SCAN_TOPIC, scan)).toBe("scan");
  expect(queueSignal(MEDIA_TOPIC, media)).toBe("media");
  expect(
    queueSignal(MEDIA_TOPIC, {
      namespace: "foa-media",
      source: "dynamic",
      payload: media,
    })
  ).toBe("media");
  for (const [topic, message] of [
    [MEDIA_TOPIC, scan],
    [SCAN_TOPIC, media],
    [OUTBOX_TOPIC, scan],
    [NIGHTLY_TOPIC, media],
    ["foa-other", media],
    [MEDIA_TOPIC, { kind: "wake", dueAt: scan.dueAt }],
    [MEDIA_TOPIC, { ...media, dueAt: "soon" }],
    [MEDIA_TOPIC, { namespace: "foa-scan", source: "dynamic", payload: media }],
    [MEDIA_TOPIC, { namespace: "foa-media", source: "static", payload: media }],
  ] as const)
    expect(queueSignal(topic, message)).toBeUndefined();
});

it("registers one queue trigger per Vercel consumer route", () => {
  const config = JSON.parse(
    readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")
  ) as {
    functions: Record<
      string,
      { experimentalTriggers: { type: string; topic: string }[] }
    >;
  };
  const topicsByRoute = Object.fromEntries(
    Object.entries(config.functions).map(([route, fn]) => [
      route,
      fn.experimentalTriggers
        .filter((trigger) => trigger.type === "queue/v2beta")
        .map((trigger) => trigger.topic),
    ])
  );
  expect(topicsByRoute).toEqual({
    "src/app/api/queues/outbox/route.ts": [OUTBOX_TOPIC],
    "src/app/api/queues/scan/route.ts": [SCAN_TOPIC],
    "src/app/api/queues/media/route.ts": [MEDIA_TOPIC],
    "src/app/api/queues/nightly/route.ts": [NIGHTLY_TOPIC],
  });
});
