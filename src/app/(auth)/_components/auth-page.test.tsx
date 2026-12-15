import { describe, expect, it, vi } from "vitest";
import { renderHtml, visibleText } from "@/test/render";
import { AuthMethodView, GoogleSignInError } from "./auth-page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));
vi.mock("next/image", () => import("@/test/next-image"));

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

  it("separates Google and email with a divider when both are enabled", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: true, google: true }}
      />
    );
    const text = visibleText(html);
    expect(text).toContain("Continue with Google");
    expect(text).toContain("or use email");
    expect(text).toContain("Email me a code");
    expect(text).not.toContain("Step 1 of 2");
    expect(text.indexOf("Continue with Google")).toBeLessThan(
      text.indexOf("or use email")
    );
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

  it("renders human-readable callback errors without swallowing unknown codes", async () => {
    const cancelled = await renderHtml(
      <GoogleSignInError error="access_denied" />
    );
    expect(cancelled).toContain('role="alert"');
    expect(visibleText(cancelled)).toContain("Google sign-in was cancelled.");

    const unknown = await renderHtml(
      <GoogleSignInError error="unexpected_oauth_code" />
    );
    expect(unknown).toContain('role="alert"');
    expect(visibleText(unknown)).toContain("We couldn't complete sign-in.");
    expect(visibleText(unknown)).not.toContain("unexpected_oauth_code");

    const noAccount = await renderHtml(
      <GoogleSignInError
        error="no_account"
        next="/events/compassion-workshop"
      />
    );
    expect(visibleText(noAccount)).toContain(
      "There's no account with this email address yet."
    );
    expect(noAccount).toContain(
      'href="/sign-up?next=%2Fevents%2Fcompassion-workshop"'
    );
  });
});
