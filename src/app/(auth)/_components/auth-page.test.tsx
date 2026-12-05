import { describe, expect, it, vi } from "vitest";
import { renderHtml, visibleText } from "@/test/render";
import { AuthMethodView } from "./auth-page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("passwordless authentication", () => {
  it.each(["sign-in", "sign-up"] as const)(
    "shows email only on %s",
    async (intent) => {
      const html = await renderHtml(
        <AuthMethodView
          intent={intent}
          methods={{ email: true, google: false }}
        />
      );
      expect(visibleText(html)).toContain("Email me a code");
      expect(visibleText(html)).not.toContain("Continue with Google");
      expect(html).not.toContain("/phone");
      expect(html).not.toContain('type="tel"');
    }
  );
  it("preserves an approved return path through intent switches", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: true, google: false }}
        next="/events/compassion-workshop"
      />
    );
    expect(html).toContain(
      'href="/sign-up?next=%2Fevents%2Fcompassion-workshop"'
    );
    expect(html).toContain('name="next" value="/events/compassion-workshop"');
  });
  it("offers no code form when email is disabled", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: false, google: false }}
      />
    );
    expect(visibleText(html)).toContain("Sign-in opens soon.");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("/phone");
  });

  it("offers Google independently of email on sign-in", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: false, google: true }}
        next="/events/compassion-workshop"
      />
    );
    expect(visibleText(html)).toContain("Continue with Google");
    expect(html).toContain(
      'href="/sign-in/google?next=%2Fevents%2Fcompassion-workshop"'
    );
    expect(visibleText(html)).not.toContain("Sign-in opens soon.");
    expect(html).not.toContain("<form");
  });

  it("keeps Google off sign-up when it is enabled for sign-in", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: true }}
      />
    );
    expect(visibleText(html)).toContain("Email me a code");
    expect(visibleText(html)).not.toContain("Continue with Google");
  });

  it("shows that signup is by invitation only and keeps the code form available", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: false }}
        signupMode="listed"
      />
    );
    expect(visibleText(html)).toContain("Sign-up is by invitation only.");
    expect(visibleText(html)).toContain("Email me a code");
  });

  it("offers sign-in without a signup form when account creation is closed", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: true }}
        signupMode="closed"
      />
    );
    expect(visibleText(html)).toContain(
      "Account creation is currently closed."
    );
    expect(html).toContain('href="/sign-in"');
    expect(html).not.toContain("<form");
  });
});
