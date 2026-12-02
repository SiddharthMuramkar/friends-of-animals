import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { after } from "next/server";

import { env } from "@/env";
import { systemClock } from "../ports/clock";
import { serverErrorReporter } from "../observability/server-reporter";
import { afterCommitWake, withPostCommitWake } from "../outbox/wake";
import { productionWakeup, queuesEnabled } from "../outbox/vercel-wake";

import { directTls, resolveDatabaseUrl } from "./database-url";
import { freshAfterIdle } from "./fresh-after-idle";
import * as schema from "./schema";

// The connection opens lazily, on first use, so importing this module needs
// no database. `next build` imports it without one.
function createDb() {
  const config = env();
  // A preview's DATABASE_URL names a placeholder database; this connects to
  // the preview's own instead.
  const url = resolveDatabaseUrl(config.DATABASE_URL, config);
  const client = postgres(url, {
    // TLS and how the certificate is checked come from the URL's sslmode
    // (verify-full on Vercel; the local URL has none and stays plain). When
    // it encrypts, start TLS on the first byte to save a round trip.
    ...directTls(url),
    // The pooled endpoint (Neon's PgBouncer, or the VPS's until cutover)
    // runs in transaction mode and keeps no prepared statements.
    prepare: false,
    // Each Vercel Function instance keeps its own small pool.
    max: 5,
    // Close idle connections soon, so instances that sit idle don't hold
    // PgBouncer client slots for long.
    idle_timeout: 20,
    // Fail a request in seconds rather than the default 30 when PgBouncer
    // can't be reached.
    connect_timeout: 5,
    // Backstop for a server or network that goes silent: give up on a query
    // (waiting for a connection and running together) after 20 s and cancel
    // it. The app role's statement_timeout (15 s, set by
    // src/server/db/bootstrap/roles.sql) is the real limit; it fires first
    // while the server answers, with a known outcome.
    query_timeout: 20,
  });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;

// The pool's idle_timeout, in ms: after that long unused, start a new pool
// rather than trust connections a frozen instance left behind (#324).
const IDLE_MS = 20_000;

const getDb = freshAfterIdle<Db>({
  create: createDb,
  end: (old) => {
    void old.$client.end({ timeout: 30 }).catch(() => {});
  },
  now: Date.now,
  idleMs: IDLE_MS,
});

/** The app's Drizzle client. Connects on first use. */
const lazyDb = new Proxy({} as Db, {
  get(_target, prop) {
    const target = getDb();
    const value: unknown = Reflect.get(target, prop);
    return typeof value === "function" ? value.bind(target) : value;
  },
});

// Register only after a commit; this outer lazy proxy is also the identity
// emit() sees when callers use the database outside a transaction.
export const db = withPostCommitWake(lazyDb, (times) => {
  if (queuesEnabled())
    afterCommitWake(
      productionWakeup(systemClock),
      after,
      serverErrorReporter
    )(times);
});
