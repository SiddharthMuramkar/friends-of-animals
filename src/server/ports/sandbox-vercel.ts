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

import type { SignaturesBuilder } from "./clamav-signatures";
import {
  PROVIDER_BACKSTOP_MS,
  type CommandResult,
  type ProviderCreate,
  type ProviderSession,
  type SandboxProvider,
  type SandboxNetwork,
  type SandboxRegion,
} from "./sandbox-runner";

/** A token with the team and project to use it in. */
export type Credentials = { token: string; teamId: string; projectId: string };

export type VercelSandboxOptions = {
  /** Only for a local throwaway check; on Vercel the OIDC token is used. */
  credentials?: Credentials;
};

/**
 * The settings that bound every FOA Sandbox (#354, #358): one approved
 * region and no failover, nothing kept between sessions, no ports, no
 * env, and the given network. Shared by the job provider, the ClamAV
 * signatures build and scripts/certificate-pdf-snapshot.ts.
 */
export function boundedSandboxConfig({
  region,
  vcpus,
  timeoutMs,
  network,
  purpose,
}: {
  region: SandboxRegion;
  vcpus: number;
  timeoutMs: number;
  network: SandboxNetwork;
  /** A build's fixed label, tagged on its Sandbox. */
  purpose?: string;
}) {
  const tags: Record<string, string> = purpose
    ? { app: "foa", purpose }
    : { app: "foa" };
  return {
    region,
    failoverRegions: [],
    persistent: false,
    ports: [],
    env: {},
    resources: { vcpus },
    timeout: timeoutMs,
    networkPolicy:
      network === "deny-all"
        ? ("deny-all" as const)
        : { allow: [...network.allow] },
    tags,
  };
}

export function vercelSandboxProvider(
  options: VercelSandboxOptions = {}
): SandboxProvider {
  return {
    async create(params: ProviderCreate, signal: AbortSignal) {
      const common = {
        ...options.credentials,
        ...boundedSandboxConfig(params),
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
      // A job's Sandbox is never reused: remove it so stopped ones don't
      // pile up. It is already stopped, so a failure here is only clutter.
      await sandbox.delete().catch(() => {});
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

/**
 * The ClamAV signatures build Sandbox named `name` (./clamav-signatures.ts):
 * resumed from its last snapshot, or created from the base Ubuntu image.
 * Approved region only, no failover, no env, only the mirrors reachable.
 */
export function vercelSignaturesBuilder(
  {
    name,
    region,
    allow,
    expirationMs,
    timeoutMs,
  }: {
    name: string;
    region: SandboxRegion;
    allow: readonly string[];
    expirationMs: number;
    timeoutMs: number;
  },
  options: VercelSandboxOptions = {}
): SignaturesBuilder {
  return {
    async open() {
      const config = {
        ...boundedSandboxConfig({
          region,
          vcpus: 2,
          timeoutMs: timeoutMs + PROVIDER_BACKSTOP_MS,
          network: { allow },
          purpose: "clamav-signatures",
        }),
        snapshotExpiration: expirationMs,
      };
      const fresh = () =>
        Sandbox.create({
          ...options.credentials,
          name,
          image: "vercel/sandbox/ubuntu",
          ...config,
        });
      let sandbox = await Sandbox.getOrCreate({
        ...options.credentials,
        name,
        image: "vercel/sandbox/ubuntu",
        ...config,
      });
      // An existing Sandbox keeps the settings it was made with: restate
      // the ones that bound it before anything runs.
      await sandbox.update({ ...config, ...options.credentials });
      try {
        await sandbox.runCommand("true");
      } catch {
        // Its first build failed, so it has no snapshot to resume from:
        // start it again from the base image.
        await sandbox.delete().catch(() => {});
        sandbox = await fresh();
      }
      if (sandbox.currentSession().region !== region) {
        await sandbox.stop().catch(() => {});
        throw new Error("Sandbox landed outside its region");
      }
      return {
        async writeFiles(files) {
          await sandbox.writeFiles(files);
        },
        async run(command, args = []) {
          const done = await sandbox.runCommand({
            cmd: command,
            args,
            sudo: true,
            env: { DEBIAN_FRONTEND: "noninteractive" },
          });
          return {
            exitCode: done.exitCode,
            stdout: await done.stdout(),
            stderr: await done.stderr(),
          };
        },
        async snapshot() {
          const snapshot = await sandbox.snapshot({ expiration: expirationMs });
          return snapshot.snapshotId;
        },
        async stop() {
          await sandbox.stop();
        },
      };
    },
  };
}
