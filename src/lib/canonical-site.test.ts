import { describe, expect, it } from "vitest";
import { productionSiteOrigin } from "./canonical-site";

describe("productionSiteOrigin", () => {
  it.each([
    undefined,
    "not a URL",
    "http://friendsofanimals.dev",
    "https://friends-of-animals.vercel.app",
    "https://candidate-friends-of-animals.vercel.app",
    "https://localhost",
    "https://127.0.0.1",
    "https://friendsofanimals.dev/some-page",
    "https://friendsofanimals.dev?parameter=value",
    "https://owner:secret@friendsofanimals.dev",
  ])("refuses %s as a production origin", (baseUrl) => {
    expect(productionSiteOrigin(baseUrl)).toBeNull();
  });

  it("uses the configured HTTPS origin, which can change with the owner’s domain", () => {
    expect(productionSiteOrigin("https://friendsofanimals.dev/")).toBe(
      "https://friendsofanimals.dev"
    );
    expect(productionSiteOrigin("https://pilot.example.org")).toBe(
      "https://pilot.example.org"
    );
  });
});
