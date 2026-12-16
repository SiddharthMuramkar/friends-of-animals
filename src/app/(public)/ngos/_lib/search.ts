import "server-only";

import { PUBLIC_READER } from "@/app/(public)/competitions/_lib/public-reader";
import { as } from "@/server/app";
import type {
  SearchListingsInput,
  SearchListingsResult,
} from "@/server/modules/directory";

/**
 * The directory search's read, as the public: per request, never
 * cached, because the query string is the visitor's own (text, filters,
 * a pin code or a rough location) and listings change on verification or
 * erasure.
 */
export function searchDirectory(
  input: SearchListingsInput = {}
): Promise<SearchListingsResult> {
  return as(PUBLIC_READER).searchListings(input);
}
