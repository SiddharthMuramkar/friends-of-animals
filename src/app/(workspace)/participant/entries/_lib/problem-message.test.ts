import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { FILE_PROCESSING_ERROR_CODES } from "@/server/ports/media";

import { formatEntryProblem } from "./problem-message";

const t = createTranslator({
  locale: "en-IN",
  messages,
  namespace: "entries",
});

describe("formatEntryProblem", () => {
  it.each(FILE_PROCESSING_ERROR_CODES)(
    "resolves a non-empty en-IN problem message for %s",
    (code) => {
      const text = formatEntryProblem(t, code, 0);
      expect(text.trim()).not.toBe("");
      expect(text).not.toContain(`problem.${code}`);
    }
  );

  it("includes the configured minimum pixel size for resolution_too_low", () => {
    const text = formatEntryProblem(t, "resolution_too_low", 600);
    expect(text).toContain("600");
    expect(text.toLowerCase()).toContain("pixel");
  });

  it("falls back cleanly without mentioning 0 pixels when the floor is disabled", () => {
    const text = formatEntryProblem(t, "resolution_too_low", 0);
    expect(text.toLowerCase()).toContain("resolution");
    expect(text).not.toContain("0 pixel");
  });
});
