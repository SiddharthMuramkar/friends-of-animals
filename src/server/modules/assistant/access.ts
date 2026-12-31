// Who can use the helper. Loads under plain Node (the settings catalogue
// and the seed script read it): no imports.

export const ASSISTANT_ACCESS_KEY = "assistant.access" as const;
export const ASSISTANT_ACCESS = ["off", "staff", "everyone"] as const;
export type AssistantAccess = (typeof ASSISTANT_ACCESS)[number];

/** Cache tag for the site's read of `assistant.access`. */
export const ASSISTANT_ACCESS_TAG = "assistant:access";

/** The cached reads to refresh when the setting `key` changes. */
export function assistantTagsForSetting(key: string): string[] {
  return key === ASSISTANT_ACCESS_KEY ? [ASSISTANT_ACCESS_TAG] : [];
}
