// In the same Next processes as app reporting, the on-demand Worker needs
// its own Sentry project. Never call SDK init (global app client/integrations).
// Isolated client and fresh scope, no additional automatic collection.
import {
  defaultStackParser,
  makeNodeTransport,
  NodeClient,
  Scope,
} from "@sentry/node";
import { errorTracking, sentryOptions } from "@/lib/observability/config";
import {
  hashUserId,
  silentErrorReporter,
  type ErrorReporter,
} from "../ports/errors";
import { sentryErrorReporter } from "../ports/errors-sentry";
import type { NightlyCheckIn } from "../outbox/nightly-monitor";

export const NIGHTLY_MONITOR_SLUG = "foa-nightly";
export type QueueMonitoring = {
  errors: ErrorReporter;
  monitor?: NightlyCheckIn;
};
const silent: QueueMonitoring = { errors: silentErrorReporter };

export function queueMonitoring(
  dsn: string | undefined,
  appEnv: string | undefined,
  release?: string,
  transport = makeNodeTransport
): QueueMonitoring {
  const tracking = errorTracking({ dsn, appEnv, release });
  if (!tracking.enabled) return silent;
  try {
    const client = new NodeClient({
      ...sentryOptions(tracking, { hashUserId }),
      transport,
      stackParser: defaultStackParser,
      integrations: [],
      includeServerName: false,
      enableOpenTelemetrySetup: false,
      enableRuntimeChannelInjection: false,
      sendClientReports: false,
    });
    // No global scope mutation, process hooks, breadcrumbs or integration
    // initialization. Our explicit captures need only the transport.
    const scope = () => {
      const fresh = new Scope();
      fresh.setClient(client);
      return fresh;
    };
    return {
      errors: sentryErrorReporter({
        captureException: (error, context) =>
          scope().captureException(error, { captureContext: context }),
        flush: async (timeout) => client.flush(timeout),
      }),
      monitor(runId, status) {
        try {
          // The SDK serializes a supplied checkInId for every check-in
          // (including in_progress in v11); stable 32-hex ID across functions.
          // Do not auto-upsert monitors: owner configures the existing slug.
          const checkIn = {
            monitorSlug: NIGHTLY_MONITOR_SLUG,
            checkInId: runId.replaceAll("-", ""),
            status,
          };
          client.captureCheckIn(checkIn, undefined, scope());
        } catch {}
      },
    };
  } catch {
    return silent;
  }
}
