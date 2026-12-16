import { env } from "@/env";
import { fieldCryptoFor } from "@/server/crypto/keys";
import { db } from "@/server/db";
import { handleTunnelRequest } from "@/server/observability/tunnel";

// The browser's Sentry tunnel: src/instrumentation-client.ts sends
// its error envelopes here, and src/server/observability/tunnel.ts passes
// on the ones for our project, scrubbed. Answers 404 without a DSN.

export async function POST(request: Request): Promise<Response> {
  const config = env();
  return handleTunnelRequest(request, {
    dsn: config.NEXT_PUBLIC_SENTRY_DSN,
    environment: config.APP_ENV,
    rateLimit: {
      db,
      hash: fieldCryptoFor(config).blindIndex,
    },
  });
}
