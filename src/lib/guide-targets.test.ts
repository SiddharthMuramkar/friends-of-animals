import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import { GUIDE_TARGET_IDS } from "./guide-targets";

const words = (id: string) =>
  id
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages.helper.targets
    );

describe("the controls the helper can point at", () => {
  it.each(GUIDE_TARGET_IDS)("has words for %s", (id) => {
    expect(words(id)).toEqual(expect.stringMatching(/\S/));
  });

  it.each(GUIDE_TARGET_IDS)("never points at a final step: %s", (id) => {
    expect(id).not.toMatch(/pay|consent|delete|withdraw|submit|confirm/);
  });
});
