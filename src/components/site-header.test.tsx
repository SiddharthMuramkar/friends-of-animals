import { headers } from "next/headers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { workosSessionCookieName } from "@/server/identity/workos-session-cookie";
import { renderHtml } from "@/test/render";

import { SiteHeader } from "./site-header";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/image", () => import("@/test/next-image"));
vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

function cookie(value?: string) {
  vi.mocked(headers).mockResolvedValue(
    new Headers(value ? { cookie: value } : {}) as never
  );
}

const SIGN_IN = 'href="/sign-in"';
const DASHBOARD = 'href="/dashboard"';

describe("the header's account link", () => {
  beforeEach(() => cookie());

  it("asks a visitor to sign in", async () => {
    const html = await renderHtml(<SiteHeader />);
    expect(html).toContain(SIGN_IN);
    expect(html).not.toContain(DASHBOARD);
  });

  // An access token lasts minutes and a public page never refreshes it, so
  // the cookie alone decides; the dashboard finds out if it still counts.
  it("leads anyone with a session cookie to their dashboard", async () => {
    cookie(`${workosSessionCookieName("local")}=sealed-and-out-of-date`);
    const html = await renderHtml(<SiteHeader />);
    expect(html).toContain(DASHBOARD);
  });

  it("stays the same for everyone on an anonymous page", async () => {
    cookie(`${workosSessionCookieName("local")}=sealed`);
    const html = await renderHtml(<SiteHeader anonymous />);
    expect(html).not.toContain(DASHBOARD);
  });
});
