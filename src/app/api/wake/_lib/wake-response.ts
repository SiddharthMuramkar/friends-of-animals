import { sql } from "drizzle-orm";

import type { AppDb } from "@/server/db/app-db";
import { errorSummaryForLogs } from "@/server/errors";

/**
 * Runs `select 1` on `db`, which wakes a sleeping Neon compute, and
 * answers 204 whatever happens: the page that asked never waits for or
 * reads the answer (#324 round 3). The route passes the app's database;
 * tests pass a PGlite one.
 */
export async function wakeResponse({ db }: { db: AppDb }): Promise<Response> {
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    // Never the message, which can name a role or host (#320).
    console.error(
      `Database wake: the query failed: ${errorSummaryForLogs(error)}`
    );
  }
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}
