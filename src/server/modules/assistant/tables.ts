// The helper's and the account suspension's tables arrive with one
// migration, and the site deploys before it runs. Their own switches keep
// everything else away from them until then; an export or an erasure has no
// switch, so it asks.
//
// Loads under plain Node: relative imports only.

import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import type { AppDb } from "../../db/app-db";
import {
  accountSuspension,
  assistantChat,
  assistantUsage,
} from "../../db/schema";

/** The tables of that migration that hold something about a person. */
export const NEW_PERSONAL_TABLES: ReadonlySet<PgTable> = new Set<PgTable>([
  accountSuspension,
  assistantChat,
  assistantUsage,
]);

/** Whether the migration has run. */
export async function hasAssistantTables(
  db: Pick<AppDb, "select">
): Promise<boolean> {
  const [row] = await db
    .select({
      found: sql<boolean>`to_regclass('public.assistant_topic_day') is not null`,
    })
    .from(sql`(select 1) as one`);
  return row?.found === true;
}
