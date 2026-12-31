// The site guide (src/content/help) as the helper reads it: the same words
// people see on the help page, with each button's live name in place, and
// anything that isn't open written as closed with what to do instead.

import {
  linesNow,
  type HelpSection,
  type SiteCapabilities,
} from "../../../content/help/types";
import { messages } from "../../../i18n/messages";

function copyAt(key: string): string {
  const copy = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null
          ? (node as Record<string, unknown>)[part]
          : undefined,
      messages
    );
  if (typeof copy !== "string") throw new Error(`No copy at ${key}`);
  return copy;
}

/** `text` with every [[message.key]] as the words on the button. */
export function withLiveCopy(text: string): string {
  return text.replace(/\[\[([\w.-]+)\]\]/g, (_, key: string) => copyAt(key));
}

export function isSectionOpen(
  section: HelpSection,
  open: SiteCapabilities
): boolean {
  return (section.needs ?? []).every((need) => open[need]);
}

function renderSection(section: HelpSection, open: SiteCapabilities): string {
  const place = section.route ? ` (page: ${section.route})` : "";
  const heading = `## ${section.title}${place}`;
  const lines = isSectionOpen(section, open)
    ? [
        heading,
        ...linesNow(section.intro, open),
        ...linesNow(section.steps, open).map(
          (step, index) => `${index + 1}. ${step}`
        ),
        ...linesNow(section.notes, open).map((note) => `- ${note}`),
      ]
    : [`${heading}: NOT OPEN NOW`, section.closed ?? ""];
  return withLiveCopy(lines.filter(Boolean).join("\n"));
}

export function renderGuide(
  guide: readonly HelpSection[],
  open: SiteCapabilities
): string {
  return guide.map((section) => renderSection(section, open)).join("\n\n");
}
