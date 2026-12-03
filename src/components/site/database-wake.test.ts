import { describe, expect, it, vi } from "vitest";

import { startDatabaseWake } from "./database-wake";

// <DatabaseWake /> calls startDatabaseWake once when its page mounts in a
// Visitor's browser (#324 round 3). A link prefetch never mounts a page,
// so it never wakes the database.

describe("startDatabaseWake", () => {
  it("posts once to /api/wake, uncached and surviving a navigation", () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));

    startDatabaseWake(send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("/api/wake", {
      method: "POST",
      cache: "no-store",
      keepalive: true,
    });
  });

  it("returns at once, before the answer", () => {
    let answered = false;
    const send = vi.fn(
      () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => {
            answered = true;
            resolve(new Response(null, { status: 204 }));
          }, 50)
        )
    );

    startDatabaseWake(send);

    expect(answered).toBe(false);
  });

  it("swallows a failed request: the form works without it", async () => {
    const failure = Promise.reject(new TypeError("Failed to fetch"));
    const send = vi.fn(() => failure);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      startDatabaseWake(send);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
