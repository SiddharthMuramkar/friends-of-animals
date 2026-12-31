import { describe, expect, it } from "vitest";

import { isAllowedOrigin, isAllowedRead } from "./request-checks";

const SITE = "https://foa.example.test";
const from = (headers: Record<string, string>) =>
  new Request(`${SITE}/api/x`, { headers });

describe("requests from this site's own pages", () => {
  it.each([
    ["our page", { origin: SITE }, true, true],
    [
      "our page, said twice",
      { origin: SITE, "sec-fetch-site": "same-origin" },
      true,
      true,
    ],
    ["no Origin", {}, false, true],
    ["no Origin, our page", { "sec-fetch-site": "same-origin" }, false, true],
    [
      "no Origin, another site",
      { "sec-fetch-site": "cross-site" },
      false,
      false,
    ],
    ["another site", { origin: "https://evil.example" }, false, false],
    ["a hidden origin", { origin: "null" }, false, false],
    [
      "a sister site",
      { origin: SITE, "sec-fetch-site": "same-site" },
      false,
      false,
    ],
  ])("%s", (_, headers, mayChange, mayRead) => {
    const request = from(headers as Record<string, string>);
    expect(isAllowedOrigin(request, SITE)).toBe(mayChange);
    expect(isAllowedRead(request, SITE)).toBe(mayRead);
  });
});
