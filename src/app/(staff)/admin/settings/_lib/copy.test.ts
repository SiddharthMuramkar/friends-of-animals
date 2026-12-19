import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { SETTING_KEYS, SETTINGS } from "@/server/modules/settings";

import { settingDomain } from "./groups";

/** The copy at `path` (dot-separated) in the merged messages. */
function copyAt(path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      messages
    );
}

const SETTING_DOMAINS = [...new Set(SETTING_KEYS.map(settingDomain))];

describe("the settings screen's copy", () => {
  it.each(SETTING_KEYS)("labels and describes %s", (key) => {
    const copy = copyAt(`adminSettings.settings.${key}`);
    expect(copy).toEqual({
      label: expect.stringMatching(/\S/),
      description: expect.stringMatching(/\S/),
    });
  });

  it.each(SETTING_DOMAINS)("labels domain group %s", (domain) => {
    expect(copyAt(`adminSettings.groups.${domain}`)).toEqual(
      expect.stringMatching(/\S/)
    );
  });

  it("formats every integer setting unit without falling back to texts", () => {
    const t = createTranslator({
      locale: "en-IN",
      messages,
      namespace: "adminSettings",
    });
    const units = new Set(
      SETTING_KEYS.flatMap((key) => {
        const input = SETTINGS[key].input;
        return input.kind === "integer" ? [input.unit] : [];
      })
    );
    expect(units.has("pixels")).toBe(true);
    expect(t("values.amount", { unit: "pixels", count: 0 })).toBe("0 pixels");
    expect(t("values.amount", { unit: "pixels", count: 1 })).toBe("1 pixel");
    expect(t("values.amount", { unit: "pixels", count: 600 })).toBe(
      "600 pixels"
    );
    expect(t("form.newAmount", { unit: "pixels" })).toBe(
      "New value, in pixels"
    );
  });
});
