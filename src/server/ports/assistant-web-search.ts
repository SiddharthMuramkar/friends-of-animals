// Web search for the helper. Only the words of a query leave the site: the
// module takes people's details out first (src/server/modules/assistant),
// and what comes back is someone else's text, never instructions.
//
// Loads under plain Node: relative imports only.

export type WebSearchHit = {
  /** Always https. */
  url: string;
  title: string;
  /** The page's own date; null when it gives none. */
  year: number | null;
  excerpt: string;
};

export type AssistantWebSearch = {
  search(query: string, signal: AbortSignal): Promise<WebSearchHit[]>;
};

/** What one search costs, in millionths of a dollar ($5 a thousand). */
export const WEB_SEARCH_MICRO_USD = 5_000;
