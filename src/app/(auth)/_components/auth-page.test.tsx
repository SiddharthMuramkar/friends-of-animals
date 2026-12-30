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

  it("offers Google on sign-up when open or listed, with sign-up intent", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: true }}
        signupMode="open"
        next="/events/compassion-workshop"
      />
    );
    const text = visibleText(html);
    expect(text).toContain("Continue with Google");
    expect(text).toContain("or use email");
    expect(text).toContain("Email me a code");
    expect(html).toContain(
      'href="/sign-in/google?intent=sign-up&amp;next=%2Fevents%2Fcompassion-workshop"'
    );
    expect(html).toContain(
      'href="/sign-in?next=%2Fevents%2Fcompassion-workshop"'
    );
    expect(html).toContain('aria-current="page"');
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

  it("offers sign-in without a signup form or Google button when account creation is closed", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: true }}
        signupMode="closed"
      />
    );
    const text = visibleText(html);
    expect(text).toContain("We aren't opening new accounts right now.");
    expect(text).toContain("If you already have an account");
    expect(text).not.toContain("Continue with Google");
    // Nothing here makes an account, so nothing asks to agree or explains how.
    expect(text).not.toContain("By creating an account");
    expect(text).not.toContain("How it works");
    expect(html).toContain('href="/sign-in"');
    expect(html).toContain('href="/contact"');
    expect(html).not.toContain("<form");
  });

  it("says what creating an account agrees to before any way to do it, and only there", async () => {
    const signUp = await renderHtml(
      <AuthMethodView
        intent="sign-up"
        methods={{ email: true, google: true }}
        signupMode="open"
      />
    );
    expect(signUp).toContain('href="/terms"');
    expect(signUp).toContain('href="/privacy"');
    const text = visibleText(signUp);
    expect(text).toMatch(
      /By creating an account you agree to the Terms\s*and the Privacy policy\s*\./
    );
    expect(text.indexOf("By creating an account")).toBeLessThan(
      text.indexOf("Continue with Google")
    );

    const signIn = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: true, google: true }}
      />
    );
    expect(visibleText(signIn)).not.toContain("By creating an account");
  });

  it("explains only the ways to sign up that are switched on", async () => {
    const guide = async (
      methods: { email: boolean; google: boolean },
      next?: string
    ) =>
      visibleText(
        await renderHtml(
          <AuthMethodView
            intent="sign-up"
            methods={methods}
            signupMode="open"
            next={next ?? null}
          />
        )
      );
    const email = await guide({ email: true, google: false });
    expect(email).toContain("We email you a 6-digit code.");
    expect(email).not.toContain("Google");
    expect(email).toContain("You can register your school or NGO");

    const google = await guide({ email: false, google: true }, "/help");
    expect(google).toContain("Google asks which account to use");
    expect(google).not.toContain("6-digit");
    expect(google).toContain("the page you came from");

    // Someone who came to register a school hears why an account comes first.
    const why = "To register your school you first need a free account.";
    expect(
      await guide({ email: true, google: true }, "/institutions/register")
    ).toContain(why);
    expect(google).not.toContain("you first need a free account");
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
    // One tap, not made by signing in, and it says what it agrees to.
    expect(visibleText(noAccount)).toContain("Create account");
    expect(noAccount).toContain(
      'href="/sign-in/google?intent=sign-up&amp;next=%2Fevents%2Fcompassion-workshop"'
    );
    expect(visibleText(noAccount)).toContain("By creating an account");

    for (const [error, words] of [
      ["account_suspended", "This account has been suspended"],
      ["blocked", "We couldn't let you in from this device or network."],
      ["email_challenge", "We need one more check by email"],
      ["sms_challenge", "We need one more check by text message"],
    ] as const) {
      const html = await renderHtml(<GoogleSignInError error={error} />);
      expect(visibleText(html)).toContain(words);
      expect(html).toContain('href="/contact"');
    }

    const signupClosed = await renderHtml(
      <GoogleSignInError error="signup_closed" />
    );
    expect(visibleText(signupClosed)).toContain(
      "We aren't opening new accounts right now."
    );

    const signupNotAllowed = await renderHtml(
      <GoogleSignInError error="signup_not_allowed" />
    );
    expect(visibleText(signupNotAllowed)).toContain(
      "We couldn't create an account with this Google address right now."
    );
  });

  it("uses scalable relative text sizes in the auth mode switch", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: true, google: true }}
      />
    );
    expect(html).not.toMatch(/\btext-\[\d+px\]/);
    expect(html).toContain("text-xs");
    expect(html).toContain("wrap-anywhere");
  });
});
