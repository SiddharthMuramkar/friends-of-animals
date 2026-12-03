/**
 * Hands out one client, replaced by a new one once nothing has asked for
 * it for `idleMs`. A Vercel Function instance is frozen
 * between requests: connections that abandoned work (a render cut short
 * by its response) left mid-connect resume minutes later already timed
 * out, and queries queued on them fail (#324). The postgres pool closes
 * idle connections after the same time anyway, so a quiet spell loses no
 * warm connection. The old client is ended in the background; queries
 * still running on it may finish.
 *
 * The default clock is `performance.now()`, never `Date.now()`: Next.js
 * treats reading the current time inside a prerender as request data, so a
 * `Date.now()` here failed every runtime revalidation of a page shell that
 * reads the database (#324 round 2). The monotonic clock keeps running
 * while an instance is frozen: the connect timeouts above had already
 * expired on thaw.
 */
export function freshAfterIdle<Client>(options: {
  create: () => Client;
  end: (client: Client) => void;
  now?: () => number;
  idleMs: number;
}): () => Client {
  let client: Client | undefined;
  let lastUse = 0;
  return () => {
    const now = (options.now ?? (() => performance.now()))();
    if (client !== undefined && now - lastUse > options.idleMs) {
      options.end(client);
      client = undefined;
    }
    lastUse = now;
    client ??= options.create();
    return client;
  };
}
