// The Vercel provider for the Sandbox runner (./sandbox-runner.ts), over
// @vercel/sandbox. Use it only behind `boundedSandboxRunner`, which owns
// the time, region and stop rules.
//
// Authentication is the SDK's: on Vercel, the Function's OIDC token for its
// own project; elsewhere `credentials` (a throwaway check only). Nothing
// from either is passed into the Sandbox: `env` is always empty, no ports
// are published, the filesystem is never kept between sessions, and no
// failover region is allowed.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import { Sandbox, Snapshot } from "@vercel/sandbox";

import type {
  CommandResult,
  ProviderCreate,
  ProviderSession,
  SandboxProvider,
} from "./sandbox-runner";

/** A token with the team and project to use it in. */
export type Credentials = { token: string; teamId: string; projectId: string };

export type VercelSandboxOptions = {
  /** Only for a local throwaway check; on Vercel the OIDC token is used. */
  credentials?: Credentials;
};

export function vercelSandboxProvider(
  options: VercelSandboxOptions = {}
): SandboxProvider {
  return {
    async create(params: ProviderCreate, signal: AbortSignal) {
      const common = {
        ...options.credentials,
        region: params.region,
        failoverRegions: [],
        persistent: false,
        ports: [],
        env: {},
        resources: { vcpus: params.vcpus },
        timeout: params.timeoutMs,
        networkPolicy:
          params.network === "deny-all"
            ? ("deny-all" as const)
            : { allow: [...params.network.allow] },
        tags: { app: "foa" },
        signal,
      };
      const sandbox =
        "snapshotId" in params.source
          ? await Sandbox.create({
              ...common,
              source: {
                type: "snapshot",
                snapshotId: params.source.snapshotId,
              },
            })
          : await Sandbox.create({ ...common, image: params.source.image });
      return session(sandbox);
    },
  };
}

function session(sandbox: Sandbox): ProviderSession {
  return {
    get region() {
      return sandbox.currentSession().region;
    },
    async writeFiles(files) {
      await sandbox.writeFiles(files);
    },
    async run(command, args = [], signal): Promise<CommandResult> {
      const done = await sandbox.runCommand({ cmd: command, args, signal });
      const [stdout, stderr] = [
        await done.stdout({ signal }),
        await done.stderr({ signal }),
      ];
      return { exitCode: done.exitCode, stdout, stderr };
    },
    async readFile(path) {
      const bytes = await sandbox.readFileToBuffer({ path });
      return bytes ? new Uint8Array(bytes) : null;
    },
    async stop() {
      await sandbox.stop();
    },
  };
}

/**
 * The newest usable snapshot made from the Sandbox named `name` (the
 * ClamAV signatures build, #354), or null if there is none.
 */
export async function latestSnapshotOf(
  name: string,
  options: VercelSandboxOptions = {}
): Promise<string | null> {
  const snapshots = await Snapshot.list({
    ...options.credentials,
    name,
    limit: 10,
    sortOrder: "desc",
  });
  const now = Date.now();
  let seen = 0;
  for await (const snapshot of snapshots) {
    if (
      snapshot.status === "created" &&
      (snapshot.expiresAt === undefined || snapshot.expiresAt > now)
    )
      return snapshot.id;
    if (++seen >= 10) break;
  }
  return null;
}
