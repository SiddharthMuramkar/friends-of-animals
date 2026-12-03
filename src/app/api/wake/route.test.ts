import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createTestDb } from "@/test/db";

import { wakeResponse } from "./_lib/wake-response";

// POST /api/wake (#324 round 3): a flow page asks for it once when a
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
});
