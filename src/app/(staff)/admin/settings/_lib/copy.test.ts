import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { SETTING_KEYS } from "@/server/modules/settings";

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
});
