import { sql } from "drizzle-orm";

import type { AppDb } from "@/server/db/app-db";
import { errorSummaryForLogs } from "@/server/errors";
import {
  checkEndpointIpAllowance,
  tooManyRequestsResponse,
  type EndpointRateLimit,
} from "@/server/modules/public-forms/endpoint-rate-limit";

/** Tighter per-IP limit for visitor database wake pings. */
export const WAKE_RATE_LIMIT = {
  form: "api_wake",
  max: 10,
  windowMs: 60_000,
} as const;

/**
 * Runs `select 1` on `db`, which wakes a sleeping Neon compute, and
 * answers 204 whatever happens: the page that asked never waits for or
 * reads the answer. The route passes the app's database;
 * tests pass a PGlite one.
 */
export async function wakeResponse({
  db,
  request,
  rateLimit,
}: {
  db: AppDb;
  request?: Request;
  rateLimit?: EndpointRateLimit;
}): Promise<Response> {
  if (request && rateLimit) {
    const allowance = await checkEndpointIpAllowance(request, {
      db,
      hash: rateLimit.hash,
      form: WAKE_RATE_LIMIT.form,
      max: rateLimit.max ?? WAKE_RATE_LIMIT.max,
      windowMs: rateLimit.windowMs ?? WAKE_RATE_LIMIT.windowMs,
      now: rateLimit.now,
    });
    if (!allowance.ok) {
      return tooManyRequestsResponse(allowance.retryAfterSeconds);
    }
  }
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    // Never the message, which can name a role or host.
    console.error(
      `Database wake: the query failed: ${errorSummaryForLogs(error)}`
    );
  }
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}
