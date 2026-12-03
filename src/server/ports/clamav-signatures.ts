// The ClamAV signatures refresh (#354): once a night, bring the scanning
// snapshot's signatures up to date, prove them, and only then save a new
// snapshot. Scans always start from the newest snapshot
// (`latestSnapshotOf` in ./sandbox-vercel.ts), so a failed refresh leaves
// the last good one in use; once that is older than
// SIGNATURE_MAX_AGE_DAYS, scans fail closed and Sentry hears of it.
//
// The build Sandbox resumes from its last snapshot, so a refresh is one
// incremental freshclam (seconds, a small download). Without one (first
// run, or every snapshot expired) it rebuilds ClamAV from the base image.
// It may reach only the ClamAV and Ubuntu mirrors; it never sees an upload,
// a credential or the database.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

import { EICAR_TEST_BYTES } from "./malware-scanner-local";
import { SIGNATURE_MAX_AGE_DAYS } from "./malware-scanner-sandbox";
import type { CommandResult } from "./sandbox-runner";

/** The build Sandbox, opened by an adapter (./sandbox-vercel.ts). */
export interface SignaturesBuild {
  writeFiles(files: { path: string; content: Uint8Array }[]): Promise<void>;
  /** Runs as root: installing and updating need it. */
  run(command: string, args?: string[]): Promise<CommandResult>;
  /** Saves the filesystem as a snapshot and stops the Sandbox. */
  snapshot(): Promise<string>;
  stop(): Promise<void>;
}

export interface SignaturesBuilder {
  open(): Promise<SignaturesBuild>;
}

/** Hosts the build Sandbox may reach, and nothing else. */
export const SIGNATURE_MIRRORS = [
  "database.clamav.net",
  "archive.ubuntu.com",
  "security.ubuntu.com",
];

/** An allow-list only passes HTTPS, so apt must use it too. */
const UBUNTU_SOURCES = "/etc/apt/sources.list.d/ubuntu.sources";

/** Kept for a week: long past the point where scans refuse them. */
export const SNAPSHOT_EXPIRATION_MS = 7 * 24 * 60 * 60 * 1000;

export const REFRESH_TIMEOUT_MS = 150_000;

const DIR = "/tmp/foa-validate";
const EICAR = `${DIR}/eicar`;
const CLEAN = `${DIR}/clean`;

type Step = "start" | "install" | "update" | "validation" | "timeout";

class RefreshError extends Error {
  override name = "RefreshError";
  constructor(step: Step) {
    super(`ClamAV signatures refresh failed: ${step}`);
  }
}

export async function refreshClamavSignatures(
  builder: SignaturesBuilder,
  { timeoutMs = REFRESH_TIMEOUT_MS }: { timeoutMs?: number } = {}
): Promise<{ snapshotId: string }> {
  let build: SignaturesBuild;
  try {
    build = await builder.open();
  } catch {
    throw new RefreshError("start");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RefreshError("timeout")), timeoutMs);
  });
  try {
    await Promise.race([prepare(build), timedOut]);
  } catch (error) {
    clearTimeout(timer);
    await build.stop().catch(() => {});
    throw error instanceof RefreshError ? error : new RefreshError("update");
  }
  clearTimeout(timer);
  // Snapshotting stops the Sandbox; a failure here leaves no new snapshot.
  try {
    return { snapshotId: await build.snapshot() };
  } catch {
    await build.stop().catch(() => {});
    throw new RefreshError("update");
  }
}

async function prepare(build: SignaturesBuild): Promise<void> {
  const step = async (failure: Step, command: string, args: string[]) => {
    const result = await build.run(command, args);
    if (result.exitCode !== 0) throw new RefreshError(failure);
    return result;
  };
  if ((await build.run("clamscan", ["--version"])).exitCode !== 0) {
    await step("install", "sed", [
      "-i",
      "s#http://#https://#g",
      UBUNTU_SOURCES,
    ]);
    await step("install", "apt-get", ["update", "-qq"]);
    await step("install", "apt-get", ["install", "-y", "-qq", "clamav"]);
  }
  await step("update", "freshclam", ["--stdout", "--quiet"]);

  await build.writeFiles([
    { path: EICAR, content: EICAR_TEST_BYTES },
    { path: CLEAN, content: new TextEncoder().encode("FOA clean test file\n") },
  ]);
  const scan = await build.run("clamscan", [
    "--no-summary",
    "--stdout",
    `--fail-if-cvd-older-than=${SIGNATURE_MAX_AGE_DAYS}`,
    EICAR,
    CLEAN,
  ]);
  const lines = scan.stdout.trim().split("\n");
  const proven =
    scan.exitCode === 1 &&
    lines.some((line) =>
      /^\/tmp\/foa-validate\/eicar: \S+ FOUND$/.test(line)
    ) &&
    lines.includes(`${CLEAN}: OK`);
  if (!proven) throw new RefreshError("validation");
  await step("validation", "rm", ["-f", EICAR, CLEAN]);
}
