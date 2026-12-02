/**
 * Hands out one client, replaced by a new one once nothing has asked for
 * it for `idleMs` by the wall clock. A Vercel Function instance is frozen
 * between requests: connections that abandoned work (a render cut short
 * by its response) left mid-connect resume minutes later already timed
 * out, and queries queued on them fail (#324). The postgres pool closes
 * idle connections after the same time anyway, so a quiet spell loses no
 * warm connection. The old client is ended in the background; queries
 * still running on it may finish.
 */
export function freshAfterIdle<Client>(options: {
  create: () => Client;
  end: (client: Client) => void;
  now: () => number;
  idleMs: number;
}): () => Client {
  let client: Client | undefined;
  let lastUse = 0;
  return () => {
    const now = options.now();
    if (client !== undefined && now - lastUse > options.idleMs) {
      options.end(client);
      client = undefined;
    }
    lastUse = now;
    client ??= options.create();
    return client;
  };
}
