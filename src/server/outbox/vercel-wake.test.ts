import { expect, it, vi } from "vitest";

import { queuesEnabled, vercelWakeup } from "./vercel-wake";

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

it("never enables production publication in local/CI/preview environments", () => {
  expect(queuesEnabled({ APP_ENV: "production" })).toBe(false);
  expect(queuesEnabled({ APP_ENV: "staging" })).toBe(false);
  expect(
    queuesEnabled({ APP_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" })
  ).toBe(false);
  expect(
    queuesEnabled({ APP_ENV: "preview", VERCEL: "1", VERCEL_ENV: "preview" })
  ).toBe(false);
  expect(
    queuesEnabled({
      APP_ENV: "production",
      VERCEL: "1",
      VERCEL_ENV: "production",
    })
  ).toBe(true);
});
