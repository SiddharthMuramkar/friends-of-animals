import { describe, expect, it, vi } from "vitest";

import { renderHtml, visibleText } from "@/test/render";

import { AuthMethodView } from "./auth-page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("passwordless authentication methods", () => {
  it.each(["sign-in", "sign-up"] as const)(
    "shows only available methods on %s",
    async (intent) => {
      const noEmail = await renderHtml(
        <AuthMethodView
          intent={intent}
          channel="phone"
          methods={{ email: false, phone: true }}
        />
      );
      expect(visibleText(noEmail)).toContain("Text me a code");
      expect(noEmail).not.toContain(`href="/${intent}"`);

      const noPhone = await renderHtml(
        <AuthMethodView
          intent={intent}
          channel="email"
          methods={{ email: true, phone: false }}
        />
      );
      expect(visibleText(noPhone)).toContain("Email me a code");
      expect(noPhone).not.toContain(`href="/${intent}/phone"`);
    }
  );

  it("shows selected method and preserves an approved return path through switches", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        channel="phone"
        methods={{ email: true, phone: true }}
        next="/events/compassion-workshop"
      />
    );
    const next = "next=%2Fevents%2Fcompassion-workshop";
    expect(html).toContain(`href="/sign-in?${next}"`);
    expect(html).toContain(`href="/sign-in/phone?${next}"`);
    expect(html).toContain(`href="/sign-up/phone?${next}"`);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('name="next" value="/events/compassion-workshop"');
  });

  it("shows an actionable fallback on a disabled channel", async () => {
    const next = "/events/compassion-workshop";
    const query = "next=%2Fevents%2Fcompassion-workshop";
    const noPhone = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        channel="phone"
        methods={{ email: true, phone: false }}
        next={next}
      />
    );
    expect(visibleText(noPhone)).toContain("We can't text sign-in codes yet");
    expect(noPhone).toContain(`href="/sign-in?${query}"`);
    expect(noPhone).not.toContain("<form");

    const noEmail = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        channel="email"
        methods={{ email: false, phone: true }}
        next={next}
      />
    );
    expect(visibleText(noEmail)).toContain("Email codes aren't available");
    expect(noEmail).toContain(`href="/sign-up/phone?${query}"`);
    expect(noEmail).not.toContain("<form");
  });

  it("offers no code form when neither method is enabled", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        channel="email"
        methods={{ email: false, phone: false }}
      />
    );
    expect(visibleText(html)).toContain("Sign-in opens soon.");
    expect(html).not.toContain("<form");
  });
});
