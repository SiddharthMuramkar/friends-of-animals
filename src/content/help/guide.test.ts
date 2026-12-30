import { readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";

import { HELP_GUIDE } from "./guide";
import {
  linesNow,
  type HelpSection,
  type HelpText,
  type SiteCapabilities,
} from "./types";

/** Every page of the app as its route template, read from the folders. */
const PAGES = new Set(
  readdirSync(join(import.meta.dirname, "../../app"), { recursive: true })
    .map(String)
    .filter((file) => /(^|[\\/])page\.tsx$/.test(file))
    .map(
      (file) =>
        `/${file
          .split(/[\\/]/)
          .slice(0, -1)
          .filter((part) => !part.startsWith("("))
          .join("/")}`
    )
);

const both = (lines: readonly HelpText[] = []) =>
  lines.flatMap((line) =>
    typeof line === "string"
      ? [line]
      : [line.open, ...(line.closed ? [line.closed] : [])]
  );
const text = (s: HelpSection) => [
  s.title,
  ...both(s.intro),
  ...both(s.steps),
  ...both(s.notes),
  ...(s.closed ? [s.closed] : []),
];

function message(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (at, part) =>
        typeof at === "object" && at !== null && Object.hasOwn(at, part)
          ? (at as Record<string, unknown>)[part]
          : undefined,
      messages
    );
}

describe("HELP_GUIDE", () => {
  it("gives each section its own id, fit for an anchor", () => {
    const ids = HELP_GUIDE.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it.each(HELP_GUIDE.map((s) => [s.id, s] as const))(
    "%s names real buttons and a real page, and says something",
    (_, section) => {
      if (section.route) expect(PAGES).toContain(section.route);
      expect(
        [section.intro, section.steps, section.notes].some((t) => t?.length)
      ).toBe(true);
      for (const line of text(section)) {
        for (const [, key] of line.matchAll(/\[\[(.*?)\]\]/g)) {
          const label = message(key!);
          expect(label, key).toBeTypeOf("string");
          // A label with a name or number in it can't be shown as it is.
          expect(label, key).not.toMatch(/[{}<>]/);
        }
        const rest = line.replaceAll(/\[\[[\w.]+\]\]/g, "");
        expect(rest, line).not.toMatch(/\[\[|\]\]|<|>|\{|\}/);
      }
    }
  );

  it("offers something else whenever a section can be closed", () => {
    for (const { id, needs, closed } of HELP_GUIDE) {
      if (needs?.length) expect(closed?.length ?? 0, id).toBeGreaterThan(60);
      else expect(closed, id).toBeUndefined();
    }
  });

  it("promises no email and no upload while they are off, or when it can't tell", () => {
    const open = Object.fromEntries(
      HELP_GUIDE.flatMap(({ needs = [] }) => needs).map((need) => [need, true])
    ) as SiteCapabilities;
    const said = (id: string, capabilities: SiteCapabilities | null) => {
      const section = HELP_GUIDE.find((s) => s.id === id)!;
      return [section.intro, section.steps, section.notes]
        .flatMap((lines) => linesNow(lines, capabilities))
        .join("\n");
    };
    expect(said("school-check", open)).toContain("It goes to your email");
    const off = { ...open, emails: false, consentUploads: false };
    for (const capabilities of [off, null]) {
      expect(said("school-check", capabilities)).not.toContain(
        "It goes to your email"
      );
      expect(said("school-check", capabilities)).toContain(
        "[[workspace.links.inbox]]"
      );
      expect(said("school-declaration", capabilities)).not.toContain(
        "[[adminConsentForms.coordinator.upload]]"
      );
    }
  });

  it("points only at sections of the guide that exist", () => {
    const titles = HELP_GUIDE.map((s) => s.title);
    for (const line of HELP_GUIDE.flatMap(text)) {
      for (const [, title] of line.matchAll(/[Ss]ee “([^”]+)”/g))
        expect(titles).toContain(title);
    }
  });

  it("stays small enough to be read whole by the helper", () => {
    const characters = HELP_GUIDE.flatMap(text).join("\n").length;
    // About four characters a token.
    expect(characters).toBeGreaterThan(24_000);
    expect(characters).toBeLessThan(50_000);
  });
});
