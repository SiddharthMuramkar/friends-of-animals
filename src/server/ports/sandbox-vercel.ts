// Provider auth stays in the calling Function, never inside a Sandbox.
import { Sandbox } from "@vercel/sandbox";

import { SIGNATURE_MIRRORS, type SignaturesBuilder } from "./clamav-signatures";
import {
  PROVIDER_BACKSTOP_MS,
  SANDBOX_REGIONS,
  SandboxJobError,
  stopSandbox,
  type CommandResult,
  type ProviderCreate,
  type ProviderSession,
  type SandboxProvider,
  type SandboxRegion,
} from "./sandbox-runner";

export type Credentials = { token: string; teamId: string; projectId: string };
export type VercelSandboxOptions = { credentials?: Credentials };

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
      if (!("snapshotId" in params.source))
        return session(
          await Sandbox.create({ ...common, image: params.source.image })
        );
      const { snapshotId } = params.source;
      try {
        return session(
          await Sandbox.create({
            ...common,
            source: { type: "snapshot", snapshotId },
          })
        );
      } catch (error) {
        if (snapshotNotFound(error))
          throw new SandboxJobError("snapshot_missing");
        throw error;
      }
    },
  };
}

/**
 * The SDK's own test for a gone snapshot (expired, deleted or never made):
 * its APIError with HTTP 410 and code `snapshot_not_found`. Vercel documents
 * this for `Sandbox.create` from a snapshot (docs/errors/snapshot_not_found).
 */
function snapshotNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { response, json } = error as {
    response?: { status?: unknown };
    json?: { error?: { code?: unknown } };
  };
  return response?.status === 410 && json?.error?.code === "snapshot_not_found";
}

function session(sandbox: Sandbox): ProviderSession {
  return {
    get region() {
      return sandbox.currentSession().region;
    },
    async writeFiles(files, signal) {
      await sandbox.writeFiles(files, { signal });
    },
    async run(command, args = [], signal): Promise<CommandResult> {
      const done = await sandbox.runCommand({ cmd: command, args, signal });
      return {
        exitCode: done.exitCode,
        stdout: await done.stdout({ signal }),
        stderr: await done.stderr({ signal }),
      };
    },
    async readFile(path, signal) {
      const bytes = await sandbox.readFileToBuffer({ path }, { signal });
      return bytes ? new Uint8Array(bytes) : null;
    },
    async stop(signal) {
      await sandbox.stop({ signal });
      await sandbox.delete({ signal }).catch(() => {});
    },
  };
}

/**
 * Start every refresh in its own disposable Sandbox, optionally from the
 * last approved immutable snapshot. No refresh can modify another refresh
 * or the worker's configured snapshot.
 */
export function vercelSignaturesBuilder(
  {
    previousSnapshotId,
    region,
    expirationMs,
    timeoutMs,
  }: {
    previousSnapshotId?: string;
    region: SandboxRegion;
    expirationMs: number;
    timeoutMs: number;
  },
  options: VercelSandboxOptions = {}
): SignaturesBuilder {
  return {
    async open(signal) {
      if (!SANDBOX_REGIONS.includes(region))
        throw new Error("Sandbox region is not approved");
      const config = {
        ...options.credentials,
        region,
        failoverRegions: [],
        persistent: false,
        ports: [],
        env: {},
        resources: { vcpus: 2 },
        timeout: timeoutMs + PROVIDER_BACKSTOP_MS,
        networkPolicy: { allow: [...SIGNATURE_MIRRORS] },
        tags: { app: "foa", purpose: "clamav-signatures" },
        signal,
      };
      const sandbox = previousSnapshotId
        ? await Sandbox.create({
            ...config,
            source: { type: "snapshot", snapshotId: previousSnapshotId },
          })
        : await Sandbox.create({ ...config, image: "vercel/sandbox/ubuntu" });
      try {
        if (sandbox.currentSession().region !== region)
          throw new Error("Sandbox landed outside its region");
      } catch {
        await stopSandbox(async (stopSignal) => {
          await sandbox.stop({ signal: stopSignal });
        });
        throw new Error("Sandbox region could not be verified");
      }
      return {
        async writeFiles(files, signal) {
          await sandbox.writeFiles(files, { signal });
        },
        async run(command, args = [], signal) {
          const done = await sandbox.runCommand({
            cmd: command,
            args,
            sudo: true,
            env: { DEBIAN_FRONTEND: "noninteractive" },
            signal,
          });
          return {
            exitCode: done.exitCode,
            stdout: await done.stdout({ signal }),
            stderr: await done.stderr({ signal }),
          };
        },
        async snapshot(signal) {
          const snapshot = await sandbox.snapshot({
            expiration: expirationMs,
            signal,
          });
          return snapshot.snapshotId;
        },
        async stop(signal) {
          await sandbox.stop({ signal });
        },
      };
    },
  };
}
