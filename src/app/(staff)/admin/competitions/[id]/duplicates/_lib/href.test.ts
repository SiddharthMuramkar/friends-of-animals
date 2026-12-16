import { describe, expect, it } from "vitest";

import { duplicatesHref } from "./href";

const COMPETITION = "01938a00-0000-7000-8000-000000002101";

describe("duplicate registration links", () => {
  it("builds the competition duplicate report URL", () => {
    expect(duplicatesHref(COMPETITION)).toBe(
      `/admin/competitions/${COMPETITION}/duplicates`
    );
  });

  it("encodes reserved characters in the competition id segment", () => {
    expect(duplicatesHref("a/b?c=1")).toBe(
      "/admin/competitions/a%2Fb%3Fc%3D1/duplicates"
    );
  });
});
