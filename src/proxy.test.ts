import { getScriptNonceFromHeader } from "next/dist/server/app-render/get-script-nonce-from-header";
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN_HOME,
  APP_ROUTES,
  individualRegisterPath,
  SIGNED_IN_PREFIXES,
} from "@/lib/app-routes";
import { publicCsp } from "@/lib/csp";
import { PATH_HEADER } from "@/lib/second-factor-routes";
import { cspContext } from "@/lib/csp-sources";
import { createProxy } from "@/request-proxy";

import { config } from "./proxy";

// Competition and post slugs are checked against the database (,
// here no competition is published and one story is.
// src/proxy.competitions.test.ts and src/proxy.blog.test.ts cover them.
const proxy = createProxy({
  isPublishedCompetitionSlug: async () => false,
  isPublicPostSlug: async (slug) => slug === "kinder-skies-in-kite-season",
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const SESSION = { cookie: "foa_workos_session=sealed-test-session" };
const PRODUCTION_SESSION = {
  cookie: "__Host-foa_workos_session=sealed-test-session",
};

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`https://foa.example.test${path}`, { headers });
}

/**
 * The request headers the page renders with, as the proxy forwards them
 * (next/dist/server/web/spec-extension/response.js), or undefined if it
 * forwards the request unchanged.
 */
function forwarded(response: NextResponse): Headers | undefined {
  const keys = response.headers.get("x-middleware-override-headers");
  if (keys === null) return undefined;
  const headers = new Headers();
  for (const key of keys.split(",")) {
    headers.set(key, response.headers.get(`x-middleware-request-${key}`)!);
  }
  return headers;
}

/** The forwarded request headers of a response that must forward some. */
function pageHeaders(response: NextResponse): Headers {
  const headers = forwarded(response);
  expect(headers, "request headers forwarded to the page").toBeDefined();
  return headers!;
}

const POLICY_KEYS = [
  "content-security-policy",
  "content-security-policy-report-only",
];

describe("WorkOS session refresh", () => {
  it("refreshes signed-in pages but does not call the provider for public verification", async () => {
    vi.stubEnv("APP_ENV", "production");
    const refreshSignInSession = vi.fn(async () => ({
      status: "refreshed" as const,
      sealedSession: "refreshed-session",
      expiresAt: new Date("2027-01-15T16:30:00Z"),
    }));
    const handler = createProxy({
      isPublishedCompetitionSlug: async () => false,
      isPublicPostSlug: async () => false,
      refreshSignInSession,
    });
    expect((await handler(request("/verify", PRODUCTION_SESSION))).status).toBe(
      200
    );
    expect(refreshSignInSession).not.toHaveBeenCalled();
    const response = await handler(
      request("/account/sessions", PRODUCTION_SESSION)
    );
    expect(refreshSignInSession).toHaveBeenCalledExactlyOnceWith(
      "sealed-test-session"
    );
    expect(pageHeaders(response).get("cookie")).toContain(
      "__Host-foa_workos_session=refreshed-session"
    );
    expect(response.cookies.get("__Host-foa_workos_session")).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("expires the cookie and explains a failed refresh on sign-in", async () => {
    vi.stubEnv("APP_ENV", "production");
    const handler = createProxy({
      isPublishedCompetitionSlug: async () => false,
      isPublicPostSlug: async () => false,
      refreshSignInSession: async () => ({ status: "expired" }),
    });
    const response = await handler(
      request("/dashboard/invitations", PRODUCTION_SESSION)
    );
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-in?next=%2Fdashboard%2Finvitations&expired=1"
    );
    expect(response.cookies.get("__Host-foa_workos_session")).toMatchObject({
      maxAge: 0,
      secure: true,
    });
  });

  it("matches session-authenticated /api/* routes and excludes webhooks, queues, health, wake, monitoring and auth callbacks", () => {
    for (const path of [
      "/api/files/presign",
      "/api/files/01938a00-0000-7000-8000-000000000001",
      "/api/files/01938a00-0000-7000-8000-000000000001/complete",
      "/api/certificates/01938a00-0000-7000-8000-000000000001/pdf",
      "/api/certificates/01938a00-0000-7000-8000-000000000001/share",
      "/api/certificates/archives/01938a00-0000-7000-8000-000000000001",
      "/api/admin/gallery/01938a00-0000-7000-8000-000000000001/image",
      "/api/admin/social-export/01938a00-0000-7000-8000-000000000001/image",
      "/api/assistant",
      "/api/assistant/stop",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({
          config,
          url: `https://foa.example.test${path}`,
        }),
        path
      ).toBe(true);
    }

    for (const path of [
      "/api/webhooks/razorpay",
      "/api/queues/outbox",
      "/api/queues/scan",
      "/api/queues/media",
      "/api/queues/nightly",
      "/api/health",
      "/api/wake",
      "/api/csp-report",
      "/api/capture-mailbox",
      "/api/local-storage/bucket/key",
      "/api/preview/drain",
      "/monitoring",
      "/sign-in/google",
      "/sign-in/google/callback",
      "/sign-up/invitation",
    ]) {
      expect(
        unstable_doesMiddlewareMatch({
          config,
          url: `https://foa.example.test${path}`,
        }),
        path
      ).toBe(false);
    }
  });

  it("refreshes expired sessions on /api/* without redirecting or adding HTML CSP, and preserves Origin/Content-Type", async () => {
    vi.stubEnv("APP_ENV", "production");
    const refreshSignInSession = vi.fn(async () => ({
      status: "refreshed" as const,
      sealedSession: "refreshed-api-session",
      expiresAt: new Date("2027-01-15T16:30:00Z"),
    }));
    const handler = createProxy({
      isPublishedCompetitionSlug: async () => false,
      isPublicPostSlug: async () => false,
      refreshSignInSession,
    });

    const response = await handler(
      new NextRequest("https://foa.example.test/api/files/presign", {
        method: "POST",
        headers: {
          ...PRODUCTION_SESSION,
          origin: "https://foa.example.test",
          "content-type": "application/json",
        },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(getRewrittenUrl(response)).toBeNull();
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(
      response.headers.get("content-security-policy-report-only")
    ).toBeNull();
    expect(refreshSignInSession).toHaveBeenCalledExactlyOnceWith(
      "sealed-test-session"
    );
    const nextHeaders = pageHeaders(response);
    expect(nextHeaders.get("cookie")).toContain(
      "__Host-foa_workos_session=refreshed-api-session"
    );
    expect(nextHeaders.get("origin")).toBe("https://foa.example.test");
    expect(nextHeaders.get("content-type")).toBe("application/json");
    expect(response.cookies.get("__Host-foa_workos_session")).toMatchObject({
      value: "refreshed-api-session",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  });

  it("passes /api/* without a session straight through without setting cookies, and clears unrefreshable cookies without redirecting", async () => {
    vi.stubEnv("APP_ENV", "production");
    const refreshSignInSession = vi.fn(async () => ({
      status: "expired" as const,
    }));
    const handler = createProxy({
      isPublishedCompetitionSlug: async () => false,
      isPublicPostSlug: async () => false,
      refreshSignInSession,
    });

    const anon = await handler(request("/api/files/presign"));
    expect(anon.status).toBe(200);
    expect(anon.headers.get("location")).toBeNull();
    expect(anon.headers.get("set-cookie")).toBeNull();
    expect(refreshSignInSession).not.toHaveBeenCalled();

    const expired = await handler(
      request("/api/certificates/abc/pdf", PRODUCTION_SESSION)
    );
    expect(expired.status).toBe(200);
    expect(expired.headers.get("location")).toBeNull();
    expect(expired.headers.get("cache-control")).toBe("private, no-store");
    expect(expired.cookies.get("__Host-foa_workos_session")).toMatchObject({
      maxAge: 0,
      secure: true,
    });
    expect(pageHeaders(expired).get("cookie") ?? "").not.toContain(
      "sealed-test-session"
    );
  });
});

describe("proxy: the signed-in nonce policy", () => {
  it("preserves the exact invitation continuation while discarding incoming query parameters", async () => {
    const response = await proxy(
      request("/dashboard/invitations?next=//untrusted.example")
    );
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-in?next=%2Fdashboard%2Finvitations"
    );
    expect(
      (await proxy(request("/dashboard/invitations/fake"))).headers.get(
        "location"
      )
    ).toBe("https://foa.example.test/sign-in");
  });

  it("asks a newcomer to make an account, and to come back to the form", async () => {
    const response = await proxy(request("/institutions/register"));
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-up?next=%2Finstitutions%2Fregister"
    );
  });

  it("leaves a form sent after signing out to its own action, which says where to go", async () => {
    const sent = (headers: Record<string, string>) =>
      proxy(
        new NextRequest("https://foa.example.test/institutions/register", {
          method: "POST",
          headers,
        })
      );
    const action = await sent({ "next-action": "abc" });
    expect(action.headers.get("location")).toBeNull();
    expect(action.status).toBe(200);
    expect((await sent({})).headers.get("location")).toContain("/sign-up");
  });

  it("sends a signed-in page the nonce policy, and renders it with the same nonce", async () => {
    vi.stubEnv("APP_ENV", "local");
    const response = await proxy(request("/account/sessions", SESSION));

    const policy = response.headers.get("content-security-policy");
    expect(policy, "the response's policy").toEqual(expect.any(String));
    expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    const nonce = getScriptNonceFromHeader(policy!);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);

    const page = pageHeaders(response);
    expect(page.get("content-security-policy")).toBe(policy);
    expect(page.get("x-nonce")).toBe(nonce);
    // The session cookie still reaches the page.
    expect(page.get("cookie")).toBe(SESSION.cookie);
  });

  it("adds a nonce to a public bearer page without forwarding a return path", async () => {
    vi.stubEnv("APP_ENV", "local");
    const path = "/consent/synthetic-token";
    expect(
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })
    ).toBe(true);
    const response = await proxy(request(path, { [PATH_HEADER]: path }));
    const policy = response.headers.get("content-security-policy");
    expect(response.headers.has("location")).toBe(false);
    expect(getScriptNonceFromHeader(policy ?? "")).toBe(
      pageHeaders(response).get("x-nonce")
    );
    expect(policy).toContain("'strict-dynamic'");
    expect(pageHeaders(response).has(PATH_HEADER)).toBe(false);
  });

  it("renders public certificate verification with request nonces but no session", async () => {
    vi.stubEnv("APP_ENV", "local");
    for (const path of ["/verify", "/verify/FOA-C-27-9XQ4M2T7KD"]) {
      expect(
        unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })
      ).toBe(true);
      const response = await proxy(request(path));
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      const nonce = pageHeaders(response).get("x-nonce");
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(response.headers.get("content-security-policy")).toContain(
        `nonce-${nonce}`
      );
      expect(pageHeaders(response).has(PATH_HEADER)).toBe(false);
    }
  });

  it("makes a fresh nonce for every request", async () => {
    const nonces = new Set(
      await Promise.all(
        Array.from({ length: 5 }, async () => {
          const response = await proxy(request("/account/sessions", SESSION));
          return pageHeaders(response).get("x-nonce");
        })
      )
    );
    expect(nonces.size).toBe(5);
  });

  it("only reports on ci and production, and Next still reads the nonce", async () => {
    for (const appEnv of ["ci", "production"]) {
      vi.stubEnv("APP_ENV", appEnv);
      const cookie = appEnv === "production" ? PRODUCTION_SESSION : SESSION;
      const response = await proxy(request("/account/sessions", cookie));

      expect(response.headers.get("content-security-policy")).toBeNull();
      const policy = response.headers.get(
        "content-security-policy-report-only"
      );
      const page = pageHeaders(response);
      expect(page.get("content-security-policy-report-only")).toBe(policy);
      expect(getScriptNonceFromHeader(policy!)).toBe(page.get("x-nonce"));
    }
  });

  it("replaces any policy or nonce the client sent", async () => {
    vi.stubEnv("APP_ENV", "ci");
    const response = await proxy(
      request("/account/sessions", {
        ...SESSION,
        "content-security-policy": "script-src 'nonce-chosenbyclient'",
        "x-nonce": "chosenbyclient",
      })
    );

    const page = pageHeaders(response);
    expect(page.get("content-security-policy")).toBeNull();
    expect(page.get("content-security-policy-report-only")).not.toContain(
      "chosenbyclient"
    );
    expect(page.get("x-nonce")).not.toBe("chosenbyclient");
  });

  it("lets each contact message's page through under the nonce policy", async () => {
    vi.stubEnv("APP_ENV", "local");
    const response = await proxy(
      request("/admin/inbox/01938a00-0000-7000-8113-000000000001", SESSION)
    );

    expect(getRewrittenUrl(response)).toBeNull();
    expect(pageHeaders(response).get("x-nonce")).toEqual(expect.any(String));
  });

  it("answers any other signed-in path with the static 404 under the public policy", async () => {
    vi.stubEnv("APP_ENV", "local");
    // A request-time notFound() under the signed-in layout could only stream
    // a 200; the prerendered 404 has no nonce on its scripts.
    for (const path of [
      "/account",
      "/account/nope",
      "/account/sessions/x",
      "/admin/competitions/x",
      "/admin/competitions/x/delete",
      "/admin/competitions/x/edit/more",
      "/admin/competitions//edit",
    ]) {
      const response = await proxy(request(path, SESSION));

      expect(getRewrittenUrl(response), path).toBe(
        "https://foa.example.test/__not-found"
      );
      expect(response.headers.get("content-security-policy"), path).toBe(
        publicCsp(cspContext()).value
      );
      expect(forwarded(response), path).toBeUndefined();
    }
  });

  it("serves a template's editor, a page with a dynamic segment, but no deeper path", async () => {
    vi.stubEnv("APP_ENV", "local");
    const editor = await proxy(
      request("/admin/templates/identity.welcome", SESSION)
    );

    expect(pageHeaders(editor).get("x-nonce")).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    for (const path of [
      "/admin/templates/identity.welcome/x",
      "/admin/templates/",
    ]) {
      expect(getRewrittenUrl(await proxy(request(path, SESSION))), path).toBe(
        "https://foa.example.test/__not-found"
      );
    }
  });

  it("sends a competition's edit and preview pages the nonce policy too", async () => {
    vi.stubEnv("APP_ENV", "local");
    for (const page of ["edit"]) {
      const path = `/admin/competitions/01938a00-0000-7000-8000-000000002001/${page}`;
      const response = await proxy(request(path, SESSION));

      expect(getRewrittenUrl(response), path).toBeNull();
      const policy = response.headers.get("content-security-policy");
      expect(policy, path).toMatch(/script-src 'self' 'nonce-[^']+'/);
      expect(pageHeaders(response).get("x-nonce"), path).toBe(
        getScriptNonceFromHeader(policy!)
      );
    }
  });

  it("serves an institution review page with the signed-in nonce", async () => {
    vi.stubEnv("APP_ENV", "local");
    const path = "/admin/institutions/01938a00-0000-7000-8000-000000001001";

    expect(
      pageHeaders(await proxy(request(path, SESSION))).get("x-nonce")
    ).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(
      getRewrittenUrl(await proxy(request(`${path}/extra`, SESSION)))
    ).toBe("https://foa.example.test/__not-found");
  });

  it("still sends a visitor with no session cookie to sign in", async () => {
    const response = await proxy(request("/account/sessions"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-in"
    );
  });

  describe("on the staff admin pages", () => {
    it("sends a page the nonce policy, and renders it with the same nonce", async () => {
      vi.stubEnv("APP_ENV", "local");
      const response = await proxy(
        request(APP_ROUTES.adminConsentDocuments, SESSION)
      );

      const policy = response.headers.get("content-security-policy");
      expect(policy).toMatch(
        /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/
      );
      expect(policy).not.toMatch(/script-src [^;]*'unsafe-inline'/);
      const page = pageHeaders(response);
      expect(page.get("content-security-policy")).toBe(policy);
      expect(page.get("x-nonce")).toBe(getScriptNonceFromHeader(policy!));
    });

    it("sends a visitor with no session cookie to sign in", async () => {
      const response = await proxy(request(APP_ROUTES.adminConsentDocuments));

      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "https://foa.example.test/sign-in"
      );
    });

    it("serves the new admin home with the staff nonce and requires a session", async () => {
      vi.stubEnv("APP_ENV", "local");
      const response = await proxy(request(ADMIN_HOME, SESSION));
      expect(getRewrittenUrl(response)).toBeNull();
      const policy = response.headers.get("content-security-policy");
      expect(policy).toMatch(/script-src 'self' 'nonce-[^']+'/);
      expect(pageHeaders(response).get("x-nonce")).toBe(
        getScriptNonceFromHeader(policy!)
      );
      const guest = await proxy(request(ADMIN_HOME));
      expect(guest.status).toBe(307);
      expect(guest.headers.get("location")).toBe(
        "https://foa.example.test/sign-in"
      );
    });

    it("answers a path with no page with the static 404", async () => {
      vi.stubEnv("APP_ENV", "local");
      for (const path of ["/admin/nope", "/admin/home/nope"]) {
        const response = await proxy(request(path, SESSION));

        expect(getRewrittenUrl(response), path).toBe(
          "https://foa.example.test/__not-found"
        );
        expect(response.headers.get("content-security-policy"), path).toBe(
          publicCsp(cspContext()).value
        );
      }
    });
  });

  it("adds Razorpay Checkout's origins to the pay page's policy alone, once keys are set", async () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_1DP5mmOlF5G5ag");

    const pay = await proxy(
      request("/institution/registrations/NEIGH27-I-5EED1/pay", SESSION)
    );
    const students = await proxy(
      request("/institution/registrations/NEIGH27-I-5EED1", SESSION)
    );

    expect(pay.headers.get("content-security-policy")).toMatch(
      /frame-src https:\/\/api\.razorpay\.com/
    );
    expect(pageHeaders(pay).get("content-security-policy")).toBe(
      pay.headers.get("content-security-policy")
    );
    expect(students.headers.get("content-security-policy")).not.toContain(
      "razorpay"
    );
  });

  it("serves a donation's checkout to a visitor under the nonce policy, with Razorpay's origins", async () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_1DP5mmOlF5G5ag");
    const path = "/donate/checkout/0193a8f0-0000-7000-8000-000000000001";
    expect(
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })
    ).toBe(true);
    expect(
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: "/donate" })
    ).toBe(false);

    const checkout = await proxy(request(path));

    expect(checkout.headers.has("location")).toBe(false);
    const policy = checkout.headers.get("content-security-policy");
    expect(policy).toMatch(/frame-src https:\/\/api\.razorpay\.com/);
    expect(getScriptNonceFromHeader(policy ?? "")).toBe(
      pageHeaders(checkout).get("x-nonce")
    );
    const deeper = await proxy(request(`${path}/more`));
    expect(getRewrittenUrl(deeper)).toBe(
      "https://foa.example.test/__not-found"
    );
  });

  it("never runs on the payment gateway's webhook, so nothing sends it to sign in", () => {
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: "https://foa.example.test/api/webhooks/razorpay",
      })
    ).toBe(false);
  });

  it("leaves public pages to next.config.ts headers()", async () => {
    for (const path of [
      "/blog/kinder-skies-in-kite-season",
      "/blog/no-such-story",
      "/competitions/no-such-competition",
    ]) {
      const response = await proxy(request(path, SESSION));
      for (const key of POLICY_KEYS) {
        expect(response.headers.get(key), path).toBeNull();
        expect(forwarded(response)?.get(key) ?? null, path).toBeNull();
      }
    }
  });

  it("runs on every page in APP_ROUTES", () => {
    for (const path of Object.values(APP_ROUTES)) {
      const url = `https://foa.example.test${path}`;
      expect(unstable_doesMiddlewareMatch({ config, url }), path).toBe(true);
    }
  });

  it("runs on every path under SIGNED_IN_PREFIXES", () => {
    for (const prefix of SIGNED_IN_PREFIXES) {
      for (const path of [prefix, `${prefix}/sessions`, `${prefix}/a/b`]) {
        const url = `https://foa.example.test${path}`;
        expect(unstable_doesMiddlewareMatch({ config, url }), path).toBe(true);
      }
    }
  });
});

describe("proxy: the individual register form", () => {
  // The form takes a signed-in adult's date of birth, phone and address,
  // so it renders per request under the nonce policy, like the school
  // form; and an unknown or draft competition gets a real 404 before
  // anything streams (a notFound() inside the page could only send a 200).
  const proxy = createProxy({
    isPublishedCompetitionSlug: async (slug) =>
      slug === "neighbours-on-my-street",
    isPublicPostSlug: async () => false,
  });
  /** Where the "Register as an individual" button leads. */
  const form = (slug: string) => individualRegisterPath(slug);
  const MISSING = "https://foa.example.test/__not-found";

  it("runs on the form of any competition", () => {
    for (const slug of ["neighbours-on-my-street", "no-such-competition"]) {
      const url = `https://foa.example.test${form(slug)}`;
      expect(unstable_doesMiddlewareMatch({ config, url }), slug).toBe(true);
    }
  });

  it("sends a published competition's form the nonce policy, and renders it with the same nonce", async () => {
    vi.stubEnv("APP_ENV", "local");
    const response = await proxy(
      request(form("neighbours-on-my-street"), SESSION)
    );

    expect(getRewrittenUrl(response)).toBeNull();
    const policy = response.headers.get("content-security-policy");
    expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(policy).not.toMatch(/script-src [^;]*'unsafe-inline'/);
    expect(pageHeaders(response).get("x-nonce")).toBe(
      getScriptNonceFromHeader(policy!)
    );
  });

  it("answers the form of an unknown, draft or malformed competition with the static 404", async () => {
    vi.stubEnv("APP_ENV", "local");
    for (const slug of ["no-such-competition", "a-draft", "%E0%A4%A"]) {
      const path = form("no-such-competition").replace(
        "no-such-competition",
        slug
      );
      const response = await proxy(request(path, SESSION));

      expect(getRewrittenUrl(response), path).toBe(MISSING);
      expect(response.headers.get("content-security-policy"), path).toBe(
        publicCsp(cspContext()).value
      );
      expect(forwarded(response), path).toBeUndefined();
    }
  });

  it("sends a visitor with no session cookie to make an account", async () => {
    const response = await proxy(request(form("neighbours-on-my-street")));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-up?next=%2Fparticipant%2Fregister%2Fneighbours-on-my-street"
    );
  });
});

describe("proxy: the file upload demo", () => {
  it("is the 404, under the public policy, in production, signed in or not", async () => {
    vi.stubEnv("APP_ENV", "production");

    for (const headers of [{}, SESSION]) {
      const response = await proxy(request("/account/files", headers));

      expect(getRewrittenUrl(response)).toBe(
        "https://foa.example.test/__not-found"
      );
      // Production only reports, so the policy's own key names the header.
      const policy = publicCsp(cspContext());
      expect(response.headers.get(policy.key)).toBe(policy.value);
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it.each(["ci", "local"])(
    "is a signed-in page under APP_ENV=%s",
    async (name) => {
      vi.stubEnv("APP_ENV", name);

      expect(
        (await proxy(request("/account/files"))).headers.get("location")
      ).toBe("https://foa.example.test/sign-in");
      const page = pageHeaders(await proxy(request("/account/files", SESSION)));
      expect(page.get("x-nonce")).toEqual(expect.any(String));
    }
  );

  it("leaves the other account pages to the sign-in check in production", async () => {
    vi.stubEnv("APP_ENV", "production");

    expect(
      (await proxy(request("/account/sessions"))).headers.get("location")
    ).toBe("https://foa.example.test/sign-in");
  });
});

describe("proxy: the page's path, for the staff gate", () => {
  it.each([
    APP_ROUTES.accountSecurity,
    APP_ROUTES.secondFactor,
    APP_ROUTES.stepUp,
  ])(
    "sends a visitor without a session cookie from %s to sign in",
    async (path) => {
      const response = await proxy(request(path));
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe(
        "/sign-in"
      );
    }
  );

  it("renders a signed-in page knowing its path and query, to come back to", async () => {
    vi.stubEnv("APP_ENV", "local");
    const path = `${APP_ROUTES.stepUp}?next=%2Fadmin%2Froles`;

    expect(
      pageHeaders(await proxy(request(path, SESSION))).get(PATH_HEADER)
    ).toBe(path);
  });

  it("never passes on a path header the browser sent itself", async () => {
    vi.stubEnv("APP_ENV", "local");
    const response = await proxy(
      request(APP_ROUTES.accountSecurity, {
        ...SESSION,
        [PATH_HEADER]: "https://example.com",
      })
    );

    expect(pageHeaders(response).get(PATH_HEADER)).toBe(
      APP_ROUTES.accountSecurity
    );
  });
});

describe("private auction checkout link", () => {
  it("carries only the exact local auction return through sign-in", async () => {
    const response = await proxy(request("/account/auctions/LOT-27-5EED5"));
    expect(response.headers.get("location")).toBe(
      "https://foa.example.test/sign-in?next=%2Faccount%2Fauctions%2FLOT-27-5EED5"
    );
    expect(
      (await proxy(request("/account/auctions/not-an-offer"))).headers.get(
        "location"
      )
    ).toBe("https://foa.example.test/sign-in");
    expect(
      pageHeaders(
        await proxy(request("/account/auctions/LOT-27-5EED5", SESSION))
      ).get("x-nonce")
    ).toEqual(expect.any(String));
  });
});

it("preloads only a freshly visible gallery stamp, with no cache or original URL", async () => {
  const id = "01938a00-0000-7000-8000-000000103001";
  let visible = true;
  const gallery = createProxy({
    isPublishedCompetitionSlug: async () => false,
    isPublicPostSlug: async () => false,
    isPublicGalleryItem: async (itemId) => visible && itemId === id,
  });
  const path = `/gallery/${id}`;
  expect(
    unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: path })
  ).toBe(true);
  const response = await gallery(request(path));
  expect(response.headers.get("Link")).toBe(
    `</media/gallery/${id}?size=thumb>; rel=preload; as=image; media="(max-width: 639px)"; fetchpriority=high, </media/gallery/${id}>; rel=preload; as=image; media="(min-width: 640px)"; fetchpriority=high`
  );
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  const list = await gallery(request("/gallery"));
  expect(list.headers.get("Link")).toBeNull();
  visible = false;
  const withdrawn = await gallery(request(path));
  expect(getRewrittenUrl(withdrawn)).toBe(
    "https://foa.example.test/__not-found"
  );
  expect(withdrawn.headers.get("Link")).toBeNull();
});
