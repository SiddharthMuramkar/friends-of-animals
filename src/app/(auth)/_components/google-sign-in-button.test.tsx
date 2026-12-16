import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GoogleSignInButton } from "./google-sign-in-button";

describe("<GoogleSignInButton>", () => {
  it("renders a plain anchor pointing at /sign-in/google with the Google mark", () => {
    const html = renderToStaticMarkup(
      <GoogleSignInButton
        label="Continue with Google"
        pendingLabel="Opening Google…"
      />
    );

    expect(html).toContain('href="/sign-in/google"');
    expect(html).not.toContain("<form");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("<svg");
    expect(html).toContain('aria-hidden="true"');
  });

  it("encodes a safe return path in the anchor href", () => {
    const html = renderToStaticMarkup(
      <GoogleSignInButton
        label="Continue with Google"
        pendingLabel="Opening Google…"
        next="/events/compassion-workshop"
      />
    );

    expect(html).toContain(
      'href="/sign-in/google?next=%2Fevents%2Fcompassion-workshop"'
    );
  });

  it("encodes sign-up intent with and without a return path", () => {
    const plain = renderToStaticMarkup(
      <GoogleSignInButton
        intent="sign-up"
        label="Continue with Google"
        pendingLabel="Opening Google…"
      />
    );
    expect(plain).toContain('href="/sign-in/google?intent=sign-up"');

    const withNext = renderToStaticMarkup(
      <GoogleSignInButton
        intent="sign-up"
        label="Continue with Google"
        pendingLabel="Opening Google…"
        next="/events/compassion-workshop"
      />
    );
    expect(withNext).toContain(
      'href="/sign-in/google?intent=sign-up&amp;next=%2Fevents%2Fcompassion-workshop"'
    );
  });
});
