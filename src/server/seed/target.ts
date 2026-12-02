// Which database `pnpm db:seed` fills, if any. Loads under plain Node.

export type SeedTarget =
  | { seed: true; url: string }
  | { seed: false; reason: string };

/**
 * Hosts a local seed may connect to: this machine, or the `db` service of
 * docker-compose.yml.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "db"]);

/**
 * Production's roles (src/server/db/bootstrap/roles.sql) and the retired VPS
 * servers' roles and databases. A local address can still reach a deployed
 * database through an SSH tunnel or a proxy, so a local seed refuses them
 * by name. The retired names stay refused while copies of them may exist.
 */
const DEPLOYED_ROLE =
  /^(postgres|foa_app|foa_worker|foa_migrator|staging_.+|nonprod_.+)$/;
const DEPLOYED_DATABASE = /^(foa_staging|foa_seed|foa_pr(_.+)?|foa_br(_.+)?)$/;

/**
 * Why the database client could connect to another host than `url` names,
 * or undefined. Messages start with "DIRECT_URL" and never quote the URL.
 */
export function hostInDoubt(url: string): string | undefined {
  // postgres-js ends the authority at the first "/" or "?" and splits it at
  // the last "@", ignoring "#"; the WHATWG parser below ends it at "#". So
  // "…@localhost#@remote/…" would pass this check and connect to remote.
  // Refuse anything the two could read differently.
  const authority = url.slice(url.indexOf("://") + 3).split(/[/?]/)[0] ?? "";
  if (url.includes("#") || authority.split("@").length > 2) {
    return (
      `DIRECT_URL has "#" or more than one "@" before ` +
      `its path, so the database client could connect to another host ` +
      `than this check sees.`
    );
  }
  // postgres-js connects to a host named in the query over the URL's own.
  const parsed = new URL(url);
  for (const param of ["host", "hostaddr"]) {
    if (parsed.searchParams.has(param)) {
      return `DIRECT_URL names a host in ?${param}=: the host must come from the URL alone.`;
    }
  }
  // And to PGHOST, else localhost, when the URL names no host at all.
  if (parsed.hostname === "") {
    return (
      `DIRECT_URL names no host, so the database client would pick one ` +
      `itself (PGHOST, else localhost): put the host in the URL.`
    );
  }
  return undefined;
}

/**
 * Why `url` isn't a local database that `purpose` may use, or undefined if
 * it is. Messages start with "DIRECT_URL" and never quote credentials.
 */
export function notLocal(
  url: string,
  purpose = "a local seed"
): string | undefined {
  const doubt = hostInDoubt(url);
  if (doubt) return doubt;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) {
    return (
      `DIRECT_URL points at ${host}: ${purpose} ` +
      `goes only into a database on this machine or the Compose db ` +
      `service (${[...LOCAL_HOSTS].join(", ")}).`
    );
  }
  const role = decodeURIComponent(parsed.username);
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (DEPLOYED_ROLE.test(role) || DEPLOYED_DATABASE.test(database)) {
    return (
      `DIRECT_URL uses the deployed role or database ` +
      `${role}@${database} (a tunnel?): ${purpose} uses the Compose ` +
      `login, foa@foa.`
    );
  }
  return undefined;
}

/**
 * Local runs are seeded, through DIRECT_URL, in the same database the
 * migration just ran on. ci and production never are: the command exits
 * without touching them.
 *
 * APP_ENV unset counts as local, so a local seed also needs a local host
 * and a role and database that aren't the deployed ones: a hand-run
 * `pnpm db:seed` with a deployed DIRECT_URL must not plant the seed
 * accounts in that database.
 */
export function seedTarget(env: {
  APP_ENV?: string | undefined;
  DIRECT_URL: string;
}): SeedTarget {
  const appEnv = env.APP_ENV ?? "local";
  if (appEnv !== "local") {
    return {
      seed: false,
      reason: `APP_ENV=${appEnv}: seed data goes only into local databases.`,
    };
  }
  const url = env.DIRECT_URL;
  const refused = notLocal(url);
  return refused
    ? { seed: false, reason: `APP_ENV=local but ${refused}` }
    : { seed: true, url };
}
