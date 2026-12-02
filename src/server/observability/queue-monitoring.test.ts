import { createTransport, makeNodeTransport } from "@sentry/node";
import { describe, expect, it } from "vitest";

import { queueMonitoring } from "./queue-monitoring";

const dsn = "https://workerkey123@o1.ingest.eu.sentry.io/123456";
const runId = "01a31636-ff00-7c6e-a904-cf7804157bf3";

describe("on-demand Worker reporting", () => {
  it("uses the worker project, scrubs reports and pairs real check-ins", async () => {
    const envelopes: string[] = [];
    const urls: string[] = [];
    const transport: typeof makeNodeTransport = (options) => {
      urls.push(options.url);
      return createTransport(options, async (request) => {
        envelopes.push(
          typeof request.body === "string"
            ? request.body
            : new TextDecoder().decode(request.body)
        );
        return { statusCode: 200 };
      });
    };
    const monitoring = queueMonitoring(
      dsn,
      "production",
      "fake-release",
      transport
    );
    monitoring.monitor?.(runId, "in_progress");
    monitoring.errors.report(new Error("error for test@example.test"), {
      tags: { handler: "nightly.reminders_sync" },
      extra: { phone: "+91 98765 43210" },
    });
    monitoring.monitor?.(runId, "ok");
    expect(await monitoring.errors.flush()).toBe(true);
    expect(urls).toEqual([
      expect.stringContaining("o1.ingest.eu.sentry.io/api/123456/envelope/"),
    ]);
    expect(envelopes).toHaveLength(3);
    const sent = envelopes.join("\n");
    expect(sent).toContain("nightly.reminders_sync");
    expect(sent).toContain("[email]");
    expect(sent).not.toContain("test@example.test");
    expect(sent).not.toContain("98765");
    const checkIns = envelopes.flatMap((e) =>
      e
        .split("\n")
        .filter((line) => line.startsWith('{"check_in_id"'))
        .map((line) => JSON.parse(line))
    );
    expect(checkIns).toMatchObject([
      {
        check_in_id: runId.replaceAll("-", ""),
        monitor_slug: "foa-nightly",
        status: "in_progress",
      },
      {
        check_in_id: runId.replaceAll("-", ""),
        monitor_slug: "foa-nightly",
        status: "ok",
      },
    ]);
  });

  it("does not fail work when the collector rejects delivery", async () => {
    const transport: typeof makeNodeTransport = (options) =>
      createTransport(options, async () => {
        throw new Error("collector offline");
      });
    const monitoring = queueMonitoring(dsn, "production", undefined, transport);
    expect(() => monitoring.monitor?.(runId, "in_progress")).not.toThrow();
    expect(() => monitoring.errors.report(new Error("test"))).not.toThrow();
    await expect(monitoring.errors.flush(10)).resolves.toEqual(
      expect.any(Boolean)
    );
  });
});
