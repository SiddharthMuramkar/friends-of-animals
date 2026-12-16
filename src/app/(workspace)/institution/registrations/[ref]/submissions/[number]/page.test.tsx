import { describe, expect, it, vi } from "vitest";

import { generateMetadata } from "./page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

describe("student submission page", () => {
  it("keeps student entry pages non-indexed with their localized title", async () => {
    await expect(generateMetadata()).resolves.toEqual({
      title: "A student’s entry",
      robots: { index: false, follow: false },
    });
  });
});
