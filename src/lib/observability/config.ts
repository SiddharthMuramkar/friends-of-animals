// Whether error tracking is on, and the options every Sentry SDK in the
// app starts with (#66). With no DSN it is off, so a local run, CI and
// `next build` need no Sentry secret; with one, every event carries
// APP_ENV as its environment and passes through the scrubber first.
//
// The browser loads this too, so it has no imports beyond the scrubber and
// uses no RegExp lookbehind (scripts/client-bundle.ts).

import {
  scrubBreadcrumb,
  scrubEvent,
  scrubStreamedSpan,
  type ScrubOptions,
} from "./scrub";

/** The parts of a Sentry DSN: `<protocol>://<key>@<host><path>/<project>`. */
export type Dsn = {
  protocol: "http" | "https";
  publicKey: string;
  /** Host name, with the port when there is one. */
  host: string;
  /** Empty, or the path in front of the project id, e.g. "/sentry". */
  path: string;
  projectId: string;
};

/** Reads a DSN, or returns undefined when `value` isn't one. */
export function parseDsn(value: string): Dsn | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  const protocol = url.protocol.slice(0, -1);
  if (protocol !== "http" && protocol !== "https") return undefined;
  // Hosted Sentry uses public alphanumeric keys; reject strings that the
  // SDK would reject (and potentially print verbatim) on startup.
  if (
    !/^\w+$/.test(url.username) ||
    url.password ||
    url.search ||
    url.hash ||
    !url.host
  )
    return undefined;

  const segments = url.pathname.split("/");
  const projectId = segments.pop() ?? "";
  if (!/^\d+$/.test(projectId)) return undefined;

  return {
    protocol,
    publicKey: url.username,
    host: url.host,
    path: segments.join("/"),
    projectId,
  };
}

/** Error tracking as one deployment runs it. */
export type ErrorTracking =
  | { enabled: false }
  | {
      enabled: true;
      dsn: string;
      /** APP_ENV: local, preview, staging or production. */
      environment: string;
      /** The commit the deployment was built from, when known. */
      release?: string;
    };

export type ErrorTrackingInput = {
  /** NEXT_PUBLIC_SENTRY_DSN (app server and browser) or SENTRY_DSN (worker). */
  dsn?: string | undefined;
  /** APP_ENV. Unset means a local run. */
  appEnv?: string | undefined;
  release?: string | undefined;
};

/**
 * On when a DSN is set, off otherwise. Throws on a DSN that is set but
 * malformed, so a typo fails the start instead of silently dropping every
 * error. The message never repeats the value.
 */
export function errorTracking({
  dsn,
  appEnv,
  release,
}: ErrorTrackingInput): ErrorTracking {
  const value = dsn?.trim() ?? "";
  if (value === "") return { enabled: false };
  if (parseDsn(value) === undefined) {
    throw new Error(
      "The Sentry DSN is set but is not a valid Sentry DSN. Copy it from the " +
        "Sentry project's Client Keys page, or leave it empty to turn " +
        "error tracking off."
    );
  }
  return {
    enabled: true,
    dsn: value,
    environment: appEnv ?? "local",
    ...(release === undefined || release === "" ? {} : { release }),
  };
}

type Scrubbed = <T extends object>(item: T) => T;

/**
 * Sentry 11 collects user info, cookies, headers, bodies, query strings,
 * frame variables and query data by default (`sendDefaultPii` no longer
 * exists). All of it stays off; the scrubber is the second line.
 */
const NO_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  stackFrameVariables: false,
  databaseQueryData: false,
  queues: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
};

/** What `sentryOptions` returns: a subset of every SDK's init options. */
export type SentryOptions = {
  dsn: string;
  environment: string;
  release?: string;
  /**
   * Never sample a span. Not `tracesSampleRate: 0`: Sentry 11 follows a
   * caller's `sentry-trace ...-1` header before it reads the rate, and
   * streamed spans skip `beforeSend`. It asks a sampler first, so neither
   * a header nor SENTRY_TRACES_SAMPLE_RATE can turn spans on.
   */
  tracesSampler: (samplingContext: unknown) => 0;
  dataCollection: typeof NO_DATA_COLLECTION;
  beforeSend: Scrubbed;
  /** Second line, should a span be sent anyway. */
  beforeSendSpan: Scrubbed;
  beforeBreadcrumb: Scrubbed;
};

/**
 * The init options shared by `@sentry/nextjs` (server and browser) and
 * `@sentry/node` (worker): errors only, no performance tracing, so no
 * request timings or URLs leave as spans, and no default data collection.
 * `hashUserId` (src/server/ports/errors.ts) is passed on the server and
 * in the worker; the browser leaves it out and sends no user.
 */
export function sentryOptions(
  tracking: Extract<ErrorTracking, { enabled: true }>,
  scrub: ScrubOptions = {}
): SentryOptions {
  return {
    dsn: tracking.dsn,
    environment: tracking.environment,
    ...(tracking.release === undefined ? {} : { release: tracking.release }),
    tracesSampler: () => 0,
    dataCollection: NO_DATA_COLLECTION,
    beforeSend: (event) => scrubEvent(event, scrub),
    beforeSendSpan: (span) => scrubStreamedSpan(span),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
  };
}
