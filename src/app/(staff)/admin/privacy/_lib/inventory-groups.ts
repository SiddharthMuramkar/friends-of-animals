import { ADMIN_PRIVACY } from "@/lib/app-routes";

/**
 * Display groups for the data inventory on `/admin/privacy`. Purely a
 * presentation grouping: every schema table maps to one group (falling back
 * to "other" for new tables) so staff can scan a dozen areas instead of
 * scrolling past a hundred table rows.
 */
export const INVENTORY_GROUP_KEYS = [
  "accounts",
  "participants",
  "institutions",
  "competitions",
  "judging",
  "consent",
  "payments",
  "contact",
  "community",
  "adoption",
  "content",
  "privacy",
  "other",
] as const;

export type InventoryGroupKey = (typeof INVENTORY_GROUP_KEYS)[number];

const TABLE_PREFIX_GROUPS: readonly (readonly [string, InventoryGroupKey])[] = [
  // Accounts and sign-in
  ["user", "accounts"],
  ["session", "accounts"],
  ["verification", "accounts"],
  ["second_factor", "accounts"],
  ["otp", "accounts"],
  ["signup_allowlist", "accounts"],
  ["workos", "accounts"],
  ["account_suspension", "accounts"],

  // Participants and guardians
  ["participant", "participants"],
  ["guardian", "participants"],
  ["registration", "participants"],

  // Institutions and school rounds
  ["institution", "institutions"],
  ["school_round", "institutions"],

  // Competitions, entries and certificates
  ["competition", "competitions"],
  ["announcement", "competitions"],
  ["entry", "competitions"],
  ["certificate", "competitions"],
  ["result", "competitions"],
  ["survey", "competitions"],

  // Judging and physical artwork
  ["judging", "judging"],
  ["judge", "judging"],
  ["round", "judging"],
  ["score", "judging"],
  ["criterion", "judging"],
  ["rubric", "judging"],
  ["physical_artwork", "judging"],
  ["artwork", "judging"],

  // Consent
  ["consent", "consent"],

  // Payments, donations and ledger
  ["payment", "payments"],
  ["offline_payment", "payments"],
  ["gateway", "payments"],
  ["refund", "payments"],
  ["donor", "payments"],
  ["donation", "payments"],
  ["recurring_donation", "payments"],
  ["receipt", "payments"],
  ["ledger", "payments"],
  ["finance", "payments"],
  ["auction", "payments"],

  // Contact and messages
  ["contact", "contact"],
  ["campaign", "contact"],
  ["captured_message", "contact"],
  ["inbox", "contact"],
  ["message", "contact"],
  ["notification", "contact"],
  ["outbox", "contact"],
  ["form_rate_limit", "contact"],
  ["assistant", "contact"],

  // Clubs, events and volunteering
  ["club", "community"],
  ["community", "community"],
  ["engagement", "community"],
  ["timeline", "community"],
  ["ambassador", "community"],
  ["event", "community"],
  ["volunteer", "community"],
  ["conduct", "community"],

  // Adoption and directory
  ["adoption", "adoption"],
  ["directory", "adoption"],

  // Content, gallery and files
  ["cms", "content"],
  ["gallery", "content"],
  ["file", "content"],
  ["social_export", "content"],
  ["legal_review", "content"],

  // Privacy, breaches and safeguarding
  ["privacy", "privacy"],
  ["erasure", "privacy"],
  ["legal_hold", "privacy"],
  ["breach", "privacy"],
  ["safeguarding", "privacy"],
  ["audit", "privacy"],
  ["setting", "privacy"],
];

function matchesPrefix(table: string, prefix: string): boolean {
  return table === prefix || table.startsWith(`${prefix}_`);
}

export function inventoryGroupForTable(table: string): InventoryGroupKey {
  for (const [prefix, group] of TABLE_PREFIX_GROUPS) {
    if (matchesPrefix(table, prefix)) return group;
  }
  return "other";
}

export type InventoryTable<T extends { table: string; column: string }> = {
  table: string;
  entries: T[];
};

export type InventoryTableGroup<T extends { table: string; column: string }> = {
  key: InventoryGroupKey;
  tables: InventoryTable<T>[];
};

export function groupInventoryTables<
  T extends { table: string; column: string },
>(
  entries: readonly T[],
  options?: {
    query?: string;
    describeEntry?: (entry: T) => string;
    describeGroup?: (key: InventoryGroupKey) => string;
  }
): {
  groups: InventoryTableGroup<T>[];
  totalTables: number;
  matchedTables: number;
} {
  const byTable = Map.groupBy(entries, (entry) => entry.table);
  const needle = options?.query?.trim().toLowerCase() ?? "";
  const buckets = new Map<InventoryGroupKey, InventoryTable<T>[]>();
  let matchedTables = 0;

  for (const [table, tableEntries] of byTable) {
    const groupKey = inventoryGroupForTable(table);
    if (needle.length > 0) {
      const matches =
        table.toLowerCase().includes(needle) ||
        (options?.describeGroup?.(groupKey).toLowerCase().includes(needle) ??
          false) ||
        tableEntries.some(
          (entry) =>
            entry.column.toLowerCase().includes(needle) ||
            (options?.describeEntry?.(entry).toLowerCase().includes(needle) ??
              false)
        );
      if (!matches) continue;
    }
    const existing = buckets.get(groupKey);
    if (existing) {
      existing.push({ table, entries: tableEntries });
    } else {
      buckets.set(groupKey, [{ table, entries: tableEntries }]);
    }
    matchedTables += 1;
  }

  const groups: InventoryTableGroup<T>[] = [];
  for (const key of INVENTORY_GROUP_KEYS) {
    const tables = buckets.get(key);
    if (tables && tables.length > 0) {
      groups.push({ key, tables });
    }
  }

  return { groups, totalTables: byTable.size, matchedTables };
}

export function privacyHref({
  holds,
  q,
  hash,
}: {
  holds?: string;
  q?: string;
  hash?: "privacy-holds" | "privacy-inventory";
}): string {
  const params = new URLSearchParams();
  if (holds) params.set("holds", holds);
  if (q) params.set("q", q);
  const query = params.toString();
  const fragment = hash ? `#${hash}` : "";
  return `${ADMIN_PRIVACY}${query ? `?${query}` : ""}${fragment}`;
}
