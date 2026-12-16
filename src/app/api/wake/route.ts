import { env } from "@/env";
import { fieldCryptoFor } from "@/server/crypto/keys";
import { db } from "@/server/db";

import { wakeResponse } from "./_lib/wake-response";

// The visitor-driven database wake (round 3; owner's option A,
// 2026-12-03). <DatabaseWake /> on the donation and sign-up pages posts
// here once when a Visitor opens the page, so a database asleep after five
// quiet minutes is awake by the time the form is submitted. The page
// itself never waits for it. A POST: link prefetches and crawlers never
// send one, and no cache answers it.

export async function POST(request: Request) {
  return wakeResponse({
    db,
    request,
    rateLimit: { hash: fieldCryptoFor(env()).blindIndex },
  });
}
