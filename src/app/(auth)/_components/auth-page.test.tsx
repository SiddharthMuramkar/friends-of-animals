import { describe, expect, it, vi } from "vitest";
import { renderHtml, visibleText } from "@/test/render";
import { AuthMethodView } from "./auth-page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("passwordless email authentication", () => {
  it.each(["sign-in", "sign-up"] as const)(
    "shows email only on %s",
    async (intent) => {
      const html = await renderHtml(
        <AuthMethodView intent={intent} methods={{ email: true }} />
      );
      expect(visibleText(html)).toContain("Email me a code");
      expect(html).not.toContain("/phone");
      expect(html).not.toContain('type="tel"');
    }
  );
  it("preserves an approved return path through intent switches", async () => {
    const html = await renderHtml(
      <AuthMethodView
        intent="sign-in"
        methods={{ email: true }}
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
      <AuthMethodView intent="sign-in" methods={{ email: false }} />
    );
    expect(visibleText(html)).toContain("Sign-in opens soon.");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("/phone");
  });
});
