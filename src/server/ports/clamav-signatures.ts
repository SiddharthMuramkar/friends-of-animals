// Refresh an isolated candidate, verify it, and return its immutable snapshot
// for operator approval. This never changes a running scanner's snapshot.
import { EICAR_TEST_BYTES } from "./malware-scanner-local";
import {
  currentDailySignatures,
  SIGNATURE_MAX_AGE_DAYS,
} from "./malware-scanner-sandbox";
import { stopSandbox, type CommandResult } from "./sandbox-runner";

/** The build Sandbox, opened by an adapter (./sandbox-vercel.ts). */
export interface SignaturesBuild {
  writeFiles(
    files: { path: string; content: Uint8Array }[],
    signal?: AbortSignal
  ): Promise<void>;
  /** Runs as root: installing and updating need it. */
  run(
    command: string,
    args?: string[],
    signal?: AbortSignal
  ): Promise<CommandResult>;
  /** Saves the filesystem as a snapshot and stops the Sandbox. */
  snapshot(signal?: AbortSignal): Promise<string>;
  stop(signal?: AbortSignal): Promise<void>;
}

export interface SignaturesBuilder {
  open(signal: AbortSignal): Promise<SignaturesBuild>;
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

type Step =
  | "start"
  | "install"
  | "update"
  | "validation"
  | "timeout"
  | "cleanup";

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
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const failure = new RefreshError("timeout");
      reject(failure);
      controller.abort(failure);
    }, timeoutMs);
  });
  let build: SignaturesBuild | undefined;
  let outcome: { snapshotId: string } | { error: RefreshError };
  try {
    let candidate: SignaturesBuild;
    try {
      candidate = await Promise.race([
        timedOut,
        builder.open(controller.signal).then((opened) => {
          if (controller.signal.aborted) {
            void stopSandbox((signal) => opened.stop(signal)).catch(() => {});
            throw new RefreshError("timeout");
          }
          build = opened;
          return opened;
        }),
      ]);
    } catch (error) {
      if (error instanceof RefreshError) throw error;
      throw new RefreshError("start");
    }

    await Promise.race([timedOut, prepare(candidate, controller.signal)]);
    if (controller.signal.aborted) throw new RefreshError("timeout");
    const snapshotId = await Promise.race([
      timedOut,
      candidate.snapshot(controller.signal),
    ]);
    outcome = { snapshotId };
  } catch (error) {
    outcome = {
      error: error instanceof RefreshError ? error : new RefreshError("update"),
    };
  } finally {
    clearTimeout(timer);
  }

  const opened = build;
  if (opened) {
    try {
      await stopSandbox((signal) => opened.stop(signal));
    } catch {
      throw new RefreshError("cleanup");
    }
  }
  if ("error" in outcome) throw outcome.error;
  return outcome;
}

async function prepare(
  build: SignaturesBuild,
  signal: AbortSignal
): Promise<void> {
  const run = (command: string, args: string[]) => {
    signal.throwIfAborted();
    return build.run(command, args, signal);
  };
  const step = async (failure: Step, command: string, args: string[]) => {
    const result = await run(command, args);
    if (result.exitCode !== 0) throw new RefreshError(failure);
    return result;
  };
  if ((await run("clamscan", ["--version"])).exitCode !== 0) {
    await step("install", "sed", [
      "-i",
      "s#http://#https://#g",
      UBUNTU_SOURCES,
    ]);
    await step("install", "apt-get", ["update", "-qq"]);
    await step("install", "apt-get", ["install", "-y", "-qq", "clamav"]);
  }
  await step("update", "freshclam", ["--stdout", "--quiet"]);

  if (!(await currentDailySignatures(run)))
    throw new RefreshError("validation");
  await build.writeFiles(
    [
      { path: EICAR, content: EICAR_TEST_BYTES },
      {
        path: CLEAN,
        content: new TextEncoder().encode("FOA clean test file\n"),
      },
    ],
    signal
  );
  const scan = await run("clamscan", [
    "--no-summary",
    "--stdout",
    "--official-db-only=yes",
    "--database=/var/lib/clamav",
    `--fail-if-cvd-older-than=${SIGNATURE_MAX_AGE_DAYS}`,
    EICAR,
    CLEAN,
  ]);
  const lines = scan.stdout.trim().split("\n");
  const proven =
    scan.exitCode === 1 &&
    lines.some((line) =>
      /^\/tmp\/foa-validate\/eicar: [a-zA-Z0-9_.-]*eicar[a-zA-Z0-9_.-]* FOUND$/i.test(
        line
      )
    ) &&
    lines.includes(`${CLEAN}: OK`);
  if (!proven) throw new RefreshError("validation");
  await step("validation", "rm", ["-f", EICAR, CLEAN]);
}
