import { connection } from "next/server";

import { env } from "@/env";
import { fieldCryptoFor } from "@/server/crypto/keys";
import { db } from "@/server/db";
import { readOrgFacts } from "@/server/modules/cms/org-facts";

import { healthResponse } from "./_lib/health-response";

// Health check for uptime monitors. What it checks and answers is in
// ./_lib/health-response.ts, which takes the database and the
// organisation facts as arguments so tests can hand it theirs.

export async function GET(request: Request) {
  // With Cache Components a GET handler is prerendered when it can be. This
  // waits for a real request, so `next build` never runs the query.
  await connection();
  // readOrgFacts throws when the facts can't be read: that answers
  // "unknown", never "incomplete".
  return healthResponse({
    db,
    request,
    rateLimit: { hash: fieldCryptoFor(env()).blindIndex },
    orgFacts: readOrgFacts,
  });
}
