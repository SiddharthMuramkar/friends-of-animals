// Build and validate an immutable Vercel Sandbox snapshot containing FFmpeg,
// Poppler (pdftoppm/pdfinfo), and /usr/local/bin/foa-render-essay-pdf.
//
// Matches src/server/ports/clamav-signatures.ts and infra/certificate-sandbox/:
// runs inside a disposable build Sandbox with an allow-listed apt network policy,
// never mutates production env vars, and prints only the candidate snapshot ID
// for operator review and approval.
//
// Plain Node: relative imports only, no "server-only".

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { Sandbox } from "@vercel/sandbox";

import {
  PROVIDER_BACKSTOP_MS,
  SANDBOX_REGIONS,
  stopSandbox,
  type CommandResult,
  type SandboxRegion,
} from "../../src/server/ports/sandbox-runner";
import type { VercelSandboxOptions } from "../../src/server/ports/sandbox-vercel";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_SOURCE = path.join(HERE, "render-essay-pdf");
const HELPER_DEST = "/usr/local/bin/foa-render-essay-pdf";
const UBUNTU_SOURCES = "/etc/apt/sources.list.d/ubuntu.sources";
const SNAPSHOT_ID_RE = /^snap_[a-zA-Z0-9_-]+$/;

/** Hosts the build Sandbox may reach during package installation, and nothing else. */
export const MEDIA_BUILD_MIRRORS = [
  "archive.ubuntu.com",
  "security.ubuntu.com",
  "deb.debian.org",
  "security.debian.org",
] as const;

/** Snapshot retention window (90 days); operators refresh on OS/package updates. */
export const MEDIA_SNAPSHOT_EXPIRATION_MS = 90 * 24 * 60 * 60 * 1000;

/** Total build + validation timeout before stopping the disposable build Sandbox. */
export const MEDIA_BUILD_TIMEOUT_MS = 180_000;

export interface MediaSnapshotBuild {
  writeFiles(
    files: { path: string; content: Uint8Array; mode?: number }[],
    signal?: AbortSignal
  ): Promise<void>;
  run(
    command: string,
    args?: string[],
    signal?: AbortSignal
  ): Promise<CommandResult>;
  snapshot(signal?: AbortSignal): Promise<string>;
  stop(signal?: AbortSignal): Promise<void>;
}

export interface MediaSnapshotBuilder {
  open(signal: AbortSignal): Promise<MediaSnapshotBuild>;
}

type BuildStep = "start" | "install" | "validation" | "timeout" | "cleanup";

class MediaSnapshotBuildError extends Error {
  override name = "MediaSnapshotBuildError";
  constructor(step: BuildStep) {
    super(`Media sandbox snapshot build failed: ${step}`);
  }
}

export async function buildMediaSandboxSnapshot(
  builder: MediaSnapshotBuilder,
  { timeoutMs = MEDIA_BUILD_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<{ snapshotId: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const failure = new MediaSnapshotBuildError("timeout");
      reject(failure);
      controller.abort(failure);
    }, timeoutMs);
  });

  let build: MediaSnapshotBuild | undefined;
  let outcome: { snapshotId: string } | { error: MediaSnapshotBuildError };
  try {
    let candidate: MediaSnapshotBuild;
    try {
      candidate = await Promise.race([
        timedOut,
        builder.open(controller.signal).then((opened) => {
          if (controller.signal.aborted) {
            void stopSandbox((signal) => opened.stop(signal)).catch(() => {});
            throw new MediaSnapshotBuildError("timeout");
          }
          build = opened;
          return opened;
        }),
      ]);
    } catch (error) {
      if (error instanceof MediaSnapshotBuildError) throw error;
      throw new MediaSnapshotBuildError("start");
    }

    await Promise.race([timedOut, prepare(candidate, controller.signal)]);
    if (controller.signal.aborted) {
      throw new MediaSnapshotBuildError("timeout");
    }
    const snapshotId = await Promise.race([
      timedOut,
      candidate.snapshot(controller.signal),
    ]);
    outcome = { snapshotId };
  } catch (error) {
    outcome = {
      error:
        error instanceof MediaSnapshotBuildError
          ? error
          : new MediaSnapshotBuildError("install"),
    };
  } finally {
    clearTimeout(timer);
  }

  const opened = build;
  if (opened) {
    try {
      await stopSandbox((signal) => opened.stop(signal));
    } catch {
      throw new MediaSnapshotBuildError("cleanup");
    }
  }
  if ("error" in outcome) throw outcome.error;
  return outcome;
}

async function prepare(
  build: MediaSnapshotBuild,
  signal: AbortSignal
): Promise<void> {
  const run = (command: string, args: string[]) => {
    signal.throwIfAborted();
    return build.run(command, args, signal);
  };
  const step = async (failure: BuildStep, command: string, args: string[]) => {
    const result = await run(command, args);
    if (result.exitCode !== 0) throw new MediaSnapshotBuildError(failure);
    return result;
  };

  const hasTools =
    (await run("ffmpeg", ["-version"])).exitCode === 0 &&
    (await run("ffprobe", ["-version"])).exitCode === 0 &&
    (await run("pdftoppm", ["-v"])).exitCode === 0 &&
    (await run("pdfinfo", ["-v"])).exitCode === 0;

  if (!hasTools) {
    await run("sed", ["-i", "s#http://#https://#g", UBUNTU_SOURCES]);
    await step("install", "apt-get", ["update", "-qq"]);
    await step("install", "apt-get", [
      "install",
      "-y",
      "-qq",
      "--no-install-recommends",
      "ffmpeg",
      "poppler-utils",
      "python3",
    ]);
    await step("install", "rm", ["-rf", "/var/lib/apt/lists/*"]);
  }

  const helperBytes = new Uint8Array(readFileSync(HELPER_SOURCE));
  await build.writeFiles(
    [{ path: HELPER_DEST, content: helperBytes, mode: 0o755 }],
    signal
  );
  await step("install", "chmod", ["755", HELPER_DEST]);
  await step("install", "install", ["-d", "-m", "0755", "/vercel/sandbox"]);

  await step("validation", "ffmpeg", ["-version"]);
  await step("validation", "ffprobe", ["-version"]);
  await step("validation", "pdftoppm", ["-v"]);
  await step("validation", "pdfinfo", ["-v"]);
  await step("validation", "python3", ["-m", "py_compile", HELPER_DEST]);
}

export function vercelMediaSnapshotBuilder(
  {
    region,
    previousSnapshotId,
    expirationMs = MEDIA_SNAPSHOT_EXPIRATION_MS,
    timeoutMs = MEDIA_BUILD_TIMEOUT_MS,
  }: {
    region: SandboxRegion;
    previousSnapshotId?: string;
    expirationMs?: number;
    timeoutMs?: number;
  },
  options: VercelSandboxOptions = {}
): MediaSnapshotBuilder {
  return {
    async open(signal) {
      if (!SANDBOX_REGIONS.includes(region)) {
        throw new Error("Sandbox region is not approved");
      }
      const config = {
        ...options.credentials,
        region,
        failoverRegions: [],
        persistent: false,
        ports: [],
        env: {},
        resources: { vcpus: 2 },
        timeout: timeoutMs + PROVIDER_BACKSTOP_MS,
        networkPolicy: { allow: [...MEDIA_BUILD_MIRRORS] },
        tags: { app: "foa", purpose: "media-sandbox" },
        signal,
      };
      const sandbox = previousSnapshotId
        ? await Sandbox.create({
            ...config,
            source: { type: "snapshot", snapshotId: previousSnapshotId },
          })
        : await Sandbox.create({ ...config, image: "vercel/sandbox/ubuntu" });
      try {
        if (sandbox.currentSession().region !== region) {
          throw new Error("Sandbox landed outside its region");
        }
      } catch {
        await stopSandbox(async (stopSignal) => {
          await sandbox.stop({ signal: stopSignal });
        });
        throw new Error("Sandbox region could not be verified");
      }
      return {
        async writeFiles(files, writeSignal) {
          await sandbox.writeFiles(files, { signal: writeSignal });
        },
        async run(command, args = [], runSignal) {
          const done = await sandbox.runCommand({
            cmd: command,
            args,
            sudo: true,
            env: { DEBIAN_FRONTEND: "noninteractive" },
            signal: runSignal,
          });
          return {
            exitCode: done.exitCode,
            stdout: await done.stdout({ signal: runSignal }),
            stderr: await done.stderr({ signal: runSignal }),
          };
        },
        async snapshot(snapSignal) {
          const snapshot = await sandbox.snapshot({
            expiration: expirationMs,
            signal: snapSignal,
          });
          return snapshot.snapshotId;
        },
        async stop(stopSignal) {
          await sandbox.stop({ signal: stopSignal });
        },
      };
    },
  };
}

export type BuildSnapshotArgsResult =
  | { ok: true; region: SandboxRegion; previousSnapshotId?: string }
  | { ok: false; error: string };

export function parseBuildSnapshotArgs(
  argv: readonly string[]
): BuildSnapshotArgsResult {
  const args = argv[0] === "--" ? argv.slice(1) : [...argv];
  let parsed: { values: { region?: string; "previous-snapshot"?: string } };
  try {
    parsed = parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        region: { type: "string" },
        "previous-snapshot": { type: "string" },
      },
    });
  } catch {
    return {
      ok: false,
      error:
        "Usage: tsx infra/media-sandbox/build-snapshot.ts --region <sin1|bom1> [--previous-snapshot <snap_...>]",
    };
  }

  const region = parsed.values.region;
  if (!region || !(SANDBOX_REGIONS as readonly string[]).includes(region)) {
    return {
      ok: false,
      error: `Missing or invalid --region (allowed: ${SANDBOX_REGIONS.join(", ")})`,
    };
  }
  const previousSnapshotId = parsed.values["previous-snapshot"];
  if (
    previousSnapshotId !== undefined &&
    !SNAPSHOT_ID_RE.test(previousSnapshotId)
  ) {
    return {
      ok: false,
      error: "Invalid --previous-snapshot (must match snap_...)",
    };
  }
  return {
    ok: true,
    region: region as SandboxRegion,
    ...(previousSnapshotId ? { previousSnapshotId } : {}),
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const parsed = parseBuildSnapshotArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exit(2);
  }
  const { snapshotId } = await buildMediaSandboxSnapshot(
    vercelMediaSnapshotBuilder({
      region: parsed.region,
      ...(parsed.previousSnapshotId
        ? { previousSnapshotId: parsed.previousSnapshotId }
        : {}),
    })
  );
  console.log(
    JSON.stringify({
      region: parsed.region,
      SANDBOX_MEDIA_SNAPSHOT_ID: snapshotId,
    })
  );
}
