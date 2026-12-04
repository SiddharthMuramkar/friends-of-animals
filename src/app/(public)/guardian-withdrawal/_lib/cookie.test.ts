import { NextResponse } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import { SESSION_COOKIE, sessionCookieOptions } from "./cookie";

afterEach(() => {
  vi.unstubAllEnvs();
});

function setCookie(appEnv: string) {
  vi.stubEnv("APP_ENV", appEnv);
  const response = NextResponse.next();
  response.cookies.set(SESSION_COOKIE, "synthetic-session", {
    ...sessionCookieOptions(),
    expires: new Date("2027-01-15T05:15:00Z"),
  });
  return response.headers.get("set-cookie") ?? "";
}

it("keeps the verified session from scripts and other pages, until it ends", () => {
  const cookie = setCookie("ci");
  expect(cookie).toContain("Path=/guardian-withdrawal");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=strict");
  expect(cookie).toContain("; Secure");
  expect(cookie).toContain("Expires=Fri, 15 Jan 2027 05:15:00 GMT");
});

it("leaves out Secure only on a local run over plain HTTP", () => {
  expect(setCookie("local")).not.toContain("Secure");
});
