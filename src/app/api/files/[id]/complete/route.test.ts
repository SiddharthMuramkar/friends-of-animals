import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

const FILE_ID = "01938a00-0000-7000-8000-000000000001";
const SITE_ORIGIN = "https://foa.example.test";
const COMPLETE_URL = `${SITE_ORIGIN}/api/files/${FILE_ID}/complete`;

function routeContext(id = FILE_ID) {
  return { params: Promise.resolve({ id }) };
}

function makeRequest(headers: Record<string, string>) {
  return new NextRequest(COMPLETE_URL, {
    method: "POST",
    headers,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/files/[id]/complete", () => {
  it.each([
    [
      "cross-origin Origin",
      { origin: "https://evil.example", "content-type": "application/json" },
    ],
    [
      "opaque null Origin",
      { origin: "null", "content-type": "application/json" },
    ],
    ["missing Origin", { "content-type": "application/json" }],
    [
      "scheme-downgraded Origin",
      { origin: "http://foa.example.test", "content-type": "application/json" },
    ],
    [
      "prefix-spoofed Origin",
      {
        origin: "https://foa.example.test.evil.example",
        "content-type": "application/json",
      },
    ],
    [
      "Origin with path",
      { origin: `${SITE_ORIGIN}/`, "content-type": "application/json" },
    ],
    [
      "cross-site Sec-Fetch-Site",
      {
        origin: SITE_ORIGIN,
        "sec-fetch-site": "cross-site",
        "content-type": "application/json",
      },
    ],
  ])(
    "rejects %s with 403 before resolving the session",
    async (_label, headers) => {
      vi.stubEnv("APP_URL", SITE_ORIGIN);

      const response = await POST(makeRequest(headers), routeContext());

      expect(response.status).toBe(403);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      await expect(response.json()).resolves.toEqual({
        error: "invalid_origin",
      });
    }
  );

  it.each([
    ["text/plain", { origin: SITE_ORIGIN, "content-type": "text/plain" }],
    [
      "application/x-www-form-urlencoded",
      {
        origin: SITE_ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
    ],
    [
      "multipart/form-data",
      {
        origin: SITE_ORIGIN,
        "content-type": "multipart/form-data; boundary=---",
      },
    ],
    ["missing Content-Type", { origin: SITE_ORIGIN }],
  ])(
    "rejects %s with 415 before resolving the session",
    async (_label, headers) => {
      vi.stubEnv("APP_URL", SITE_ORIGIN);

      const response = await POST(makeRequest(headers), routeContext());

      expect(response.status).toBe(415);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      await expect(response.json()).resolves.toEqual({
        error: "json_required",
      });
    }
  );

  it("passes a valid same-origin JSON request through to authorization instead of rejecting Origin or Content-Type", async () => {
    vi.stubEnv("APP_URL", SITE_ORIGIN);
    vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/foa");

    const response = await POST(
      makeRequest({
        origin: SITE_ORIGIN,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json; charset=utf-8",
      }),
      routeContext()
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    await expect(response.json()).resolves.toEqual({ error: "forbidden" });
  });
});
