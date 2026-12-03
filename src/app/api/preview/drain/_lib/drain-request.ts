// Draining the outbox over HTTP (POST /api/preview/drain), so the local and
// CI E2E journeys see the welcome email without waiting for a worker. The
// path predates #315 and is kept for the E2E helpers. It is:
//   - only on local runs (404 on ci and production, which the Vercel
//     Worker or nothing drains), and closed unless
//     CAPTURE_MAILBOX_TOKEN is set (404);
//   - only for the holder of that token (x-capture-mailbox-token, compared
//     in constant time; 401 otherwise): the same secret as the capture
//     mailbox, so no new one;
//   - never cached.

import type { Env } from "@/env.schema";
import { sameToken } from "@/server/mailbox/read-mailbox";
import {
  drainUntilIdle,
  type DrainReport,
  type OutboxDeps,
} from "@/server/outbox";

export type DrainRequest = {
  appEnv: Env["APP_ENV"];
  configuredToken: string | undefined;
  providedToken: string | null;
};

export type DrainResponse =
  | { status: 200; body: DrainReport }
  | { status: 401 | 404 };

export async function drainRequest(
  deps: OutboxDeps,
  { appEnv, configuredToken, providedToken }: DrainRequest
): Promise<DrainResponse> {
  if (appEnv !== "local" || !configuredToken) {
    return { status: 404 };
  }
  if (!providedToken || !sameToken(providedToken, configuredToken)) {
    return { status: 401 };
  }
  // The default queue and the Scan queue (with the local stand-in scanner,
  // or clamd): the local media worker takes the media queue.
  return {
    status: 200,
    body: await drainUntilIdle(deps, { queue: ["default", "scan"] }),
  };
}
