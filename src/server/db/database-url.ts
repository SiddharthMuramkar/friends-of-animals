// How the app, the Worker and the scripts connect to Postgres. Like
// src/env.schema.ts, this module runs under plain Node too: scripts/migrate.ts
// imports it as well as the app's db client, so it must not import
// `server-only`.

/** The sslmodes that always encrypt, which libpq requires for direct TLS. */
const ENCRYPTED_SSLMODES = new Set(["require", "verify-ca", "verify-full"]);

/**
 * postgres.js options for direct TLS negotiation: TLS from the first byte,
 * without the SSLRequest round trip first (PostgreSQL 17+; PgBouncer accepts
 * it since 1.25). Only when the URL's sslmode always encrypts, as libpq
 * allows, so a local URL without sslmode still connects in plain text. TLS
 * itself, and how the certificate is checked, comes from the URL's sslmode;
 * an `sslnegotiation` in the URL wins over this.
 */
export function directTls(url: string): { sslnegotiation?: "direct" } {
  const params = new URL(url).searchParams;
  const sslmode = params.get("sslmode");
  return sslmode !== null &&
    ENCRYPTED_SSLMODES.has(sslmode) &&
    !params.has("sslnegotiation")
    ? { sslnegotiation: "direct" }
    : {};
}

/** The three database logins (Glossary "Database login"), by their user. */
export const DATABASE_LOGINS = {
  app: "foa_app",
  worker: "foa_worker",
  migrator: "foa_migrator",
} as const;

/**
 * Whether the URL asks for TLS with a fully checked certificate: exactly one
 * sslmode, and it is verify-full (what every Neon login must use).
 */
export function verifiesFullTls(url: string): boolean {
  const modes = new URL(url).searchParams.getAll("sslmode");
  return modes.length === 1 && modes[0] === "verify-full";
}

/** Whether a URL points to a Neon host (direct or pooled). */
export function isNeonHost(url: string): boolean {
  return new URL(url).hostname.endsWith(".neon.tech");
}

/**
 * Whether the URL names a Neon pooled endpoint (`ep-...-pooler.<region>...`):
 * PgBouncer in transaction mode, where a session-level advisory lock or a
 * session setting does not stay with the client between transactions.
 */
export function isNeonPooledHost(url: string): boolean {
  const host = new URL(url).hostname;
  return /^ep-[a-z0-9-]+-pooler\./.test(host) && isNeonHost(url);
}

/**
 * Key of the session-level advisory lock held around `migrate()`: the ASCII
 * bytes of "FOA_MIGR" (0x464F415F4D494752) read as a bigint. Drizzle's
 * migrator takes no lock, so without it two runs at once (a hand-run
 * `pnpm db:migrate` beside the production deploy workflow's migration step,
 * or a re-run workflow) could apply the same migration twice. Advisory
 * locks belong to one database, so separate databases never wait for each
 * other.
 */
export const MIGRATION_LOCK_KEY = "5066339983389443922";
