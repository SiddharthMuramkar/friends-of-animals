import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createProxy } from "@/request-proxy";

const proxy = createProxy({
  isPublishedCompetitionSlug: async () => false,
  isPublicPostSlug: async () => false,
});

const LOCAL_SESSION = { cookie: "foa_workos_session=sealed-test-session" };
const PRODUCTION_SESSION = {
  cookie: "__Host-foa_workos_session=sealed-test-session",
};

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`https://foa.example.test${path}`, { headers });
}

function forwarded(response: NextResponse): Headers | undefined {
  const keys = response.headers.get("x-middleware-override-headers");
  if (keys === null) return undefined;
  const headers = new Headers();
  for (const key of keys.split(",")) {
    headers.set(key, response.headers.get(`x-middleware-request-${key}`)!);
  }
  return headers;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("request-proxy CSP_MODE", () => {
  it("defaults to Report-Only in production with frame-ancestors 'none' and without upgrade-insecure-requests", async () => {
    vi.stubEnv("APP_ENV", "production");

    const signedIn = await proxy(
      request("/account/sessions", PRODUCTION_SESSION)
    );
    expect(signedIn.headers.get("content-security-policy")).toBeNull();
    const reportOnly = signedIn.headers.get(
      "content-security-policy-report-only"
    );
    expect(reportOnly).toEqual(expect.any(String));
    expect(reportOnly).toContain("frame-ancestors 'none'");
    expect(reportOnly).not.toContain("upgrade-insecure-requests");

    const page = forwarded(signedIn)!;
    expect(page.get("content-security-policy")).toBeNull();
    expect(page.get("content-security-policy-report-only")).toBe(reportOnly);
    expect(getScriptNonceFromHeader(reportOnly!)).toBe(page.get("x-nonce"));

    // Non-production path 404 uses publicCsp in production too.
    const missing = await proxy(request("/account/files"));
    expect(missing.headers.get("content-security-policy")).toBeNull();
    const missingPolicy = missing.headers.get(
      "content-security-policy-report-only"
    );
    expect(missingPolicy).toContain("frame-ancestors 'none'");
    expect(missingPolicy).not.toContain("upgrade-insecure-requests");
  });

  it("keeps Report-Only when CSP_MODE=report-only in production", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("CSP_MODE", "report-only");

    const response = await proxy(
      request("/account/sessions", PRODUCTION_SESSION)
    );
    expect(response.headers.get("content-security-policy")).toBeNull();
    const reportOnly = response.headers.get(
      "content-security-policy-report-only"
    );
    expect(reportOnly).toContain("frame-ancestors 'none'");
    expect(reportOnly).not.toContain("upgrade-insecure-requests");
  });

  it("sends enforced Content-Security-Policy (no Report-Only) with frame-ancestors and upgrade-insecure-requests when CSP_MODE=enforce", async () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("CSP_MODE", "enforce");

    const signedIn = await proxy(
      request("/account/sessions", PRODUCTION_SESSION)
    );
    expect(
      signedIn.headers.get("content-security-policy-report-only")
    ).toBeNull();
    const enforced = signedIn.headers.get("content-security-policy");
    expect(enforced).toEqual(expect.any(String));
    expect(enforced).toContain("frame-ancestors 'none'");
    expect(enforced).toContain("upgrade-insecure-requests");

    const page = forwarded(signedIn)!;
    expect(page.get("content-security-policy-report-only")).toBeNull();
    expect(page.get("content-security-policy")).toBe(enforced);
    expect(getScriptNonceFromHeader(enforced!)).toBe(page.get("x-nonce"));

    // Bearer page and missing signed-in 404 also enforce when CSP_MODE=enforce.
    const verify = await proxy(request("/verify"));
    expect(
      verify.headers.get("content-security-policy-report-only")
    ).toBeNull();
    expect(verify.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'"
    );
    expect(verify.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests"
    );

    const missing = await proxy(request("/account/files"));
    expect(
      missing.headers.get("content-security-policy-report-only")
    ).toBeNull();
    expect(missing.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'"
    );
    expect(missing.headers.get("content-security-policy")).toContain(
      "upgrade-insecure-requests"
    );
  });

  it("preserves local enforcement without upgrade-insecure-requests when CSP_MODE is unset", async () => {
    vi.stubEnv("APP_ENV", "local");

    const response = await proxy(request("/account/sessions", LOCAL_SESSION));
    expect(
      response.headers.get("content-security-policy-report-only")
    ).toBeNull();
    const policy = response.headers.get("content-security-policy");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("upgrade-insecure-requests");
  });
});
