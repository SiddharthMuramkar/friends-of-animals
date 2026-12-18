import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/messages";
import { INVENTORY_VIEW_ENTRIES } from "@/server/modules/privacy/inventory";

import {
  groupInventoryTables,
  INVENTORY_GROUP_KEYS,
  inventoryGroupForTable,
  privacyHref,
} from "./inventory-groups";

describe("inventory table grouping and search", () => {
  it("has a non-empty staff label for every group key", () => {
    const groupLabels = messages.adminPrivacy.inventory.groups;
    expect(new Set(Object.keys(groupLabels))).toEqual(
      new Set(INVENTORY_GROUP_KEYS)
    );
    for (const key of INVENTORY_GROUP_KEYS) {
      expect(groupLabels[key].trim(), key).not.toBe("");
    }
  });

  it("groups every inventory table without losing any column or table", () => {
    const { groups, totalTables, matchedTables } = groupInventoryTables(
      INVENTORY_VIEW_ENTRIES
    );
    const groupedTables = groups.flatMap((group) => group.tables);
    const groupedEntries = groupedTables.flatMap((table) => table.entries);

    expect(matchedTables).toBe(totalTables);
    expect(groupedTables.length).toBe(totalTables);
    expect(groupedEntries.length).toBe(INVENTORY_VIEW_ENTRIES.length);
    expect(groups.some((group) => group.key === "other")).toBe(false);
    expect(groups.length).toBeLessThanOrEqual(13);
  });

  it("maps core tables to their module groups and falls back cleanly on unknown names", () => {
    expect(inventoryGroupForTable("contact_note")).toBe("contact");
    expect(inventoryGroupForTable("consent_document")).toBe("consent");
    expect(inventoryGroupForTable("cms_post")).toBe("content");
    expect(inventoryGroupForTable("participant_profile")).toBe("participants");
    expect(inventoryGroupForTable("user_role")).toBe("accounts");
    expect(inventoryGroupForTable("entry_file")).toBe("competitions");
    // Token boundary check: prefix must not match unrelated stems.
    expect(inventoryGroupForTable("eventual_log")).toBe("other");
    expect(inventoryGroupForTable("entryway")).toBe("other");
    expect(inventoryGroupForTable("future_module_table")).toBe("other");
  });

  it("filters matching tables by table name, column name, purpose and group label", () => {
    const entries = [
      { table: "contact_note", column: "body" },
      { table: "contact_note", column: "author_id" },
      { table: "cms_post", column: "easy_read" },
      { table: "participant_profile", column: "guardian_email_ciphertext" },
      { table: "participant_profile", column: "full_name" },
    ];
    const purposes: Record<string, string> = {
      "contact_note.body": "What staff noted while handling the message",
      "contact_note.author_id": "Staff member who wrote the note",
      "cms_post.easy_read": "The easy-read summary",
      "participant_profile.guardian_email_ciphertext": "Guardian email address",
      "participant_profile.full_name": "Participant name",
    };
    const describeEntry = (entry: { table: string; column: string }) =>
      purposes[`${entry.table}.${entry.column}`] ?? "";
    const describeGroup = (key: (typeof INVENTORY_GROUP_KEYS)[number]) =>
      messages.adminPrivacy.inventory.groups[key];

    // Match by column name keeps the full table intact so column counts stay accurate.
    const byColumn = groupInventoryTables(entries, {
      query: "  GUARDIAN_EMAIL_CIPHERTEXT ",
      describeEntry,
      describeGroup,
    });
    expect(byColumn.totalTables).toBe(3);
    expect(byColumn.matchedTables).toBe(1);
    expect(byColumn.groups).toEqual([
      {
        key: "participants",
        tables: [
          {
            table: "participant_profile",
            entries: [
              {
                table: "participant_profile",
                column: "guardian_email_ciphertext",
              },
              { table: "participant_profile", column: "full_name" },
            ],
          },
        ],
      },
    ]);

    // Match by purpose text.
    const byPurpose = groupInventoryTables(entries, {
      query: "easy-read summary",
      describeEntry,
      describeGroup,
    });
    expect(byPurpose.matchedTables).toBe(1);
    expect(byPurpose.groups.map((g) => g.key)).toEqual(["content"]);

    // Match by group label.
    const byGroup = groupInventoryTables(entries, {
      query: "Contact and messages",
      describeEntry,
      describeGroup,
    });
    expect(byGroup.matchedTables).toBe(1);
    expect(byGroup.groups[0]?.tables.map((t) => t.table)).toEqual([
      "contact_note",
    ]);

    // Unmatched search returns empty groups.
    const none = groupInventoryTables(entries, {
      query: "no-such-table-xyz",
      describeEntry,
      describeGroup,
    });
    expect(none.matchedTables).toBe(0);
    expect(none.groups).toEqual([]);
  });

  it("builds /admin/privacy links while preserving holds and search query", () => {
    expect(privacyHref({ hash: "privacy-holds" })).toBe(
      "/admin/privacy#privacy-holds"
    );
    expect(privacyHref({ holds: "abc:123", hash: "privacy-holds" })).toBe(
      "/admin/privacy?holds=abc%3A123#privacy-holds"
    );
    expect(
      privacyHref({ holds: "abc:123", q: "contact", hash: "privacy-holds" })
    ).toBe("/admin/privacy?holds=abc%3A123&q=contact#privacy-holds");
    expect(privacyHref({ hash: "privacy-inventory" })).toBe(
      "/admin/privacy#privacy-inventory"
    );
  });
});
