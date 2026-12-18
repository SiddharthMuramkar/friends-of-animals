import { nameOr, type NameTree } from "./labels";

export type TemplateSummaryItem = {
  key: string;
  events: string[];
};

export type TemplateGroup<T extends TemplateSummaryItem> = {
  id: string;
  label: string;
  templates: T[];
};

/**
 * Keys that belong to an existing domain group despite a singular prefix
 * or missing dot separator.
 */
const PREFIX_ALIASES: Record<string, string> = {
  certificate: "certificates",
  consent_form_reviewed: "consent",
  guardian_consent_link: "consent",
};

/** Trims and caps the `?q=` search parameter from the URL. */
export function readTemplateQuery(
  searchParams: Record<string, string | string[] | undefined>
): string {
  const raw = searchParams.q;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim().slice(0, 100) : "";
}

/** Domain prefix before the first `.`, normalized for known aliases. */
export function templateGroupId(key: string): string {
  const dot = key.indexOf(".");
  const raw = dot === -1 ? key : key.slice(0, dot);
  return Object.hasOwn(PREFIX_ALIASES, raw) ? PREFIX_ALIASES[raw]! : raw;
}

/** Staff-facing label for a domain prefix, falling back to plain words. */
export function groupLabel(
  groupNames: Record<string, string>,
  groupId: string
): string {
  if (Object.hasOwn(groupNames, groupId)) return groupNames[groupId]!;
  const words = groupId.replaceAll("_", " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : groupId;
}

/**
 * Filters templates by readable name, key, event type, readable event name,
 * or group heading, then groups them by domain prefix sorted by label.
 */
export function groupTemplates<T extends TemplateSummaryItem>(
  templates: readonly T[],
  options: {
    query: string;
    keyNames: NameTree;
    eventNames: NameTree;
    groupNames: Record<string, string>;
  }
): { groups: TemplateGroup<T>[]; matchedCount: number } {
  const tokens = options.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const byId = new Map<string, TemplateGroup<T>>();
  let matchedCount = 0;

  for (const template of templates) {
    const id = templateGroupId(template.key);
    const label = groupLabel(options.groupNames, id);

    if (tokens.length > 0) {
      const name = nameOr(options.keyNames, template.key);
      const haystack = [
        name,
        template.key,
        label,
        ...template.events,
        ...template.events.map((eventType) =>
          nameOr(options.eventNames, eventType)
        ),
      ]
        .join(" ")
        .toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) continue;
    }

    matchedCount += 1;
    const existing = byId.get(id);
    if (existing) {
      existing.templates.push(template);
    } else {
      byId.set(id, { id, label, templates: [template] });
    }
  }

  const groups = [...byId.values()].toSorted((a, b) =>
    a.label.localeCompare(b.label, "en-IN")
  );
  return { groups, matchedCount };
}
