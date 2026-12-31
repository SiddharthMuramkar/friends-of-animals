import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { START_VIEW } from "../_lib/code-form-state";
import { CodeForm, type CodeFormLabels } from "./code-form";

const emailLabels: CodeFormLabels = {
  name: { label: "Your name", hint: "The name your account shows." },
  contact: { label: "Email address", hint: "We'll email a 6-digit code." },
  code: { label: "6-digit code" },
  progress: {
    contact: "Step 1 of 2 · Your details",
    code: "Step 2 of 2 · Verification code",
  },
  sendCode: "Email me a code",
  sending: "Sending…",
  verify: "Create account",
  checking: "Checking…",
  resend: "Send a new code",
  changeContact: "Use a different email",
  signUpInstead: "Create account",
  contactUs: "Write to us",
  problem: "Important",
  done: "Done",
};

const noop = async () => START_VIEW;

describe("<CodeForm> by email", () => {
  it("asks a sign-up for a name and an email address first", () => {
    const html = renderToStaticMarkup(
      <CodeForm
        action={noop}
        intent="sign-up"
        labels={emailLabels}
        signUpPath="/sign-up"
      />
    );

    expect(html).toMatch(/<input[^>]* id="name"[^>]* name="name"/);
    expect(html).toMatch(/<input[^>]* id="email"[^>]* name="email"/);
    expect(html).toMatch(/<input[^>]* type="email"/);
    expect(html).toMatch(/<input[^>]* autoComplete="username"/i);
    expect(html).toContain("Email address");
    expect(html).toContain("Email me a code");
    expect(html).not.toContain('id="code"');
  });

  it("asks only for the address to sign in", () => {
    const html = renderToStaticMarkup(
      <CodeForm
        action={noop}
        intent="sign-in"
        labels={{ ...emailLabels, verify: "Sign in" }}
        signUpPath="/sign-up"
      />
    );

    expect(html).not.toContain('id="name"');
    expect(html).toMatch(/<input[^>]* id="email"/);
  });
});

describe("<CodeForm> with the messages consent box", () => {
  const box = (
    <input
      type="checkbox"
      name="messagesConsent"
      value="01938a00-0000-7000-8000-000000000c01"
    />
  );

  it("shows the box on a sign-up's first step", () => {
    const html = renderToStaticMarkup(
      <CodeForm
        action={noop}
        intent="sign-up"
        labels={emailLabels}
        signUpPath="/sign-up"
        consentField={box}
      />
    );

    expect(html).toMatch(
      /<input type="checkbox" name="messagesConsent" value="01938a00-0000-7000-8000-000000000c01"\/>/
    );
  });

  it("never shows it to sign in", () => {
    const html = renderToStaticMarkup(
      <CodeForm
        action={noop}
        intent="sign-in"
        labels={{ ...emailLabels, verify: "Sign in" }}
        signUpPath="/sign-up"
        consentField={box}
      />
    );

    expect(html).not.toContain('name="messagesConsent"');
  });
});
