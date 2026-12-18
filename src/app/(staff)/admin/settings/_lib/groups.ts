/**
 * Pure grouping and search filtering for `/admin/settings`.
 *
 * Settings share `<domain>.<name>` keys in catalogue order. Grouping by the
 * dot-prefix keeps every setting reachable inside a compact list of native
 * disclosures, and `?q=` filters across key, label, description and domain
 * label so matching groups open at once.
 */

/** The segment before the first `.` in a setting key (e.g. `"auth"`). */
export function settingDomain(key: string): string {
  const dot = key.indexOf(".");
  return dot === -1 ? key : key.slice(0, dot);
}

export type SettingGroup<T> = {
  domain: string;
  label: string;
  items: T[];
  changedCount: number;
};

/**
 * Filters `settings` by `query` (case-insensitive, matching every whitespace-
 * separated term against key, label, description and domain label) and groups
 * the matches by dot-prefix domain in the order each domain first appears.
 */
export function groupSettings<
  T extends { key: string; value: unknown; defaultValue: unknown },
>(
  settings: readonly T[],
  {
    query,
    labelOf,
    descriptionOf,
    domainLabelOf,
  }: {
    query: string;
    labelOf: (key: T["key"]) => string;
    descriptionOf: (key: T["key"]) => string;
    domainLabelOf: (domain: string) => string;
  }
): SettingGroup<T>[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const byDomain = new Map<string, SettingGroup<T>>();

  for (const setting of settings) {
    const domain = settingDomain(setting.key);
    const domainLabel = domainLabelOf(domain);

    if (tokens.length > 0) {
      const haystack = [
        setting.key,
        labelOf(setting.key),
        descriptionOf(setting.key),
        domainLabel,
      ]
        .join(" ")
        .toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) continue;
    }

    let group = byDomain.get(domain);
    if (!group) {
      group = {
        domain,
        label: domainLabel,
        items: [],
        changedCount: 0,
      };
      byDomain.set(domain, group);
    }
    group.items.push(setting);
    if (setting.value !== setting.defaultValue) {
      group.changedCount += 1;
    }
  }

  return [...byDomain.values()];
}
