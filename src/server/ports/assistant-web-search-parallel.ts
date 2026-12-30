// Web search through Parallel's EU endpoint. The SDK loads with the first
// search, not with the app.
//
// Loads under plain Node: relative imports only.

import type { AssistantWebSearch, WebSearchHit } from "./assistant-web-search";

export const PARALLEL_EU_URL = "https://eu.parallel.ai";
const RESULTS = 5;
const EXCERPT_CHARS = 700;

function yearOf(date: string | null | undefined): number | null {
  const year = Number(/^(\d{4})/.exec(date ?? "")?.[1]);
  return year >= 1990 && year <= 2100 ? year : null;
}

export function parallelWebSearch({
  apiKey,
  fetch,
}: {
  apiKey: string;
  /** For tests. */
  fetch?: typeof globalThis.fetch;
}): AssistantWebSearch {
  return {
    async search(query, signal) {
      const { default: Parallel } = await import("parallel-web");
      const client = new Parallel({
        apiKey,
        baseURL: PARALLEL_EU_URL,
        maxRetries: 0,
        timeout: 12_000,
        // It would log the words of a query.
        logLevel: "off",
        ...(fetch ? { fetch } : {}),
      });
      const { results } = await client.search(
        {
          search_queries: [query],
          mode: "basic",
          max_chars_total: RESULTS * EXCERPT_CHARS,
          advanced_settings: { max_results: RESULTS, location: "in" },
        },
        { signal }
      );
      return results
        .flatMap(({ url, title, publish_date, excerpts }): WebSearchHit[] => {
          const parsed = URL.parse(url);
          if (parsed?.protocol !== "https:") return [];
          return [
            {
              url: parsed.href,
              title: title?.trim() || parsed.hostname,
              year: yearOf(publish_date),
              excerpt: excerpts.join(" ").slice(0, EXCERPT_CHARS),
            },
          ];
        })
        .slice(0, RESULTS);
    },
  };
}
