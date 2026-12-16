import { errorSummaryForLogs } from "@/server/errors";
import { sql } from "drizzle-orm";

import { appEnv } from "@/lib/site";
import type { AppDb } from "@/server/db/app-db";
import {
  missingOrgFacts,
  type OrgFacts,
} from "@/server/modules/cms/domain/org-facts";
import {
  checkEndpointIpAllowance,
  tooManyRequestsResponse,
  type EndpointRateLimit,
} from "@/server/modules/public-forms/endpoint-rate-limit";

/** Generous per-IP limit for health checks (2 req/s average over a minute). */
export const HEALTH_RATE_LIMIT = {
  form: "api_health",
  max: 120,
  windowMs: 60_000,
} as const;

// GET /api/health checks deployment readiness and manual diagnosis.
// The routine uptime monitor uses the DB-free /verify page.
//
// In production it also says whether FOA's organisation facts are all
// entered, without naming the missing ones: this answer is public,
// and staff see the list in the admin shell.

/** Monitors and CDNs must never see a cached answer. */
const headers = { "Cache-Control": "no-store" };

type FactsReadiness = { facts?: "complete" | "incomplete" | "unknown" };

async function factsReadiness(
  orgFacts: (() => Promise<OrgFacts>) | undefined
): Promise<FactsReadiness> {
  if (!orgFacts || appEnv() !== "production") return {};
  try {
    const missing = missingOrgFacts(await orgFacts());
    return { facts: missing.length > 0 ? "incomplete" : "complete" };
  } catch (error) {
    console.error(
      `Health check: the organisation facts read failed: ${errorSummaryForLogs(error)}`
    );
    return { facts: "unknown" };
  }
}

/**
 * 200 with how long `select 1` took on `db`, or 503 when the query fails.
 * The route passes the app's database and facts; tests pass a PGlite
 * database and the facts they set.
 */
export async function healthResponse({
  db,
  orgFacts,
  request,
  rateLimit,
}: {
  db: AppDb;
  orgFacts?: () => Promise<OrgFacts>;
  request?: Request;
  rateLimit?: EndpointRateLimit;
}): Promise<Response> {
  if (request && rateLimit) {
    const allowance = await checkEndpointIpAllowance(request, {
      db,
      hash: rateLimit.hash,
      form: HEALTH_RATE_LIMIT.form,
      max: rateLimit.max ?? HEALTH_RATE_LIMIT.max,
      windowMs: rateLimit.windowMs ?? HEALTH_RATE_LIMIT.windowMs,
      now: rateLimit.now,
    });
    if (!allowance.ok) {
      return tooManyRequestsResponse(allowance.retryAfterSeconds);
    }
  }
  const started = performance.now();
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    // Neither the response nor the logs carry the message.
    console.error(
      `Health check: the database query failed: ${errorSummaryForLogs(error)}`
    );
    return Response.json(
      { status: "error", db: { ok: false } },
      { status: 503, headers }
    );
  }
  const ms = Math.round(performance.now() - started);
  return Response.json(
    { status: "ok", db: { ok: true, ms }, ...(await factsReadiness(orgFacts)) },
    { headers }
  );
}
