import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { fieldCryptoFor } from "@/server/crypto/keys";
import { createTestDb } from "@/test/db";

import { wakeResponse } from "./_lib/wake-response";

// POST /api/wake: a flow page asks for it once when a
// Visitor opens it, so a sleeping database starts waking while the Visitor
// fills the form. The route answers with `wakeResponse` for the app's
// database; these tests hand it theirs.

afterEach(() => {
  vi.restoreAllMocks();
});

async function openDatabase() {
  const db = await createTestDb();
  onTestFinished(() => db.$client.close());
  return db;
}

describe("POST /api/wake", () => {
  it("runs one query on the database and answers 204, never cached", async () => {
    const db = await openDatabase();
    const execute = vi.spyOn(db, "execute");

    const response = await wakeResponse({ db });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("");
  });

  it("answers 204 when the query fails, and logs only the error's class", async () => {
    const db = await openDatabase();
    vi.spyOn(db, "execute").mockRejectedValue(
      new Error("password authentication failed for user foa_app")
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await wakeResponse({ db });

    // The page never waits for or reads this answer: a failed wake costs
    // the Visitor nothing, and the submit reports its own error.
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(logged.mock.calls).toEqual([
      ["Database wake: the query failed: Error"],
    ]);
  });

  it("returns 429 after the per-IP limit without waking the database again", async () => {
    const db = await openDatabase();
    const execute = vi.spyOn(db, "execute");
    const hash = fieldCryptoFor({ APP_ENV: "local" }).blindIndex;
    const now = () => new Date("2026-12-16T10:00:00Z");
    const postFrom = (ip: string) =>
      new Request("https://friendsofanimals.dev/api/wake", {
        method: "POST",
        headers: { "x-forwarded-for": ip },
      });
    const rateLimit = { hash, now, max: 2, windowMs: 60_000 };

    for (let i = 0; i < 2; i += 1) {
      const ok = await wakeResponse({
        db,
        request: postFrom("198.51.100.5"),
        rateLimit,
      });
      expect(ok.status).toBe(204);
    }
    expect(execute).toHaveBeenCalledTimes(2);

    const blocked = await wakeResponse({
      db,
      request: postFrom("198.51.100.5"),
      rateLimit,
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("cache-control")).toBe("no-store");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(execute).toHaveBeenCalledTimes(2);

    const otherIp = await wakeResponse({
      db,
      request: postFrom("198.51.100.6"),
      rateLimit,
    });
    expect(otherIp.status).toBe(204);
  });
});
