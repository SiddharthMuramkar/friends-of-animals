// The Sandbox runner port (#354): runs one bounded job in a throwaway
// Vercel Sandbox and always stops it. Shared by the malware scan (#354) and
// certificate PDFs (#358). A job gets a SandboxSession (write files, run a
// command, read a file) and an AbortSignal; it never sees the provider.
//
// What every job gets, whoever calls it:
//   - only the approved regions (Singapore sin1, Mumbai bom1), never a
//     fallback region, and a Sandbox that landed elsewhere is refused;
//   - no environment variables and no credentials of any kind: a job
//     passes its inputs as files (or, if ever needed, a narrowly scoped
//     short-lived object URL it writes in itself);
//   - no network, unless the job names an explicit allow-list;
//   - a hard time limit: the job's signal aborts, the Sandbox is stopped,
//     and the Sandbox's own timeout is a backstop shortly after;
//   - stopped on success, failure and timeout, including a Sandbox that
//     only arrived after its start had already timed out. A result is
//     never returned if stopping failed;
//   - errors carry a fixed code and message only. The provider's or the
//     job's raw error (which could hold a file name or a signed link) is
//     never carried into logs, Sentry or the Delivery's last error.
//
// Adapters: `boundedSandboxRunner(provider)` with the Vercel provider
// (./sandbox-vercel.ts) or the fake (src/test/fakes/sandbox.ts);
// `unconfiguredSandboxRunner` refuses every job.
//
// Loads under plain Node (the worker): no "server-only", no Next imports.

/** Vercel regions FOA may run Sandboxes in: Singapore and Mumbai. */
export const SANDBOX_REGIONS = ["sin1", "bom1"] as const;
export type SandboxRegion = (typeof SANDBOX_REGIONS)[number];

export type SandboxNetwork = "deny-all" | { allow: readonly string[] };

export type SandboxSource = { snapshotId: string } | { image: string };

export type SandboxJobSpec = {
  /** Short fixed label for logs and errors, e.g. "scan". Never data. */
  purpose: string;
  source: SandboxSource;
  region: SandboxRegion;
  /** Whole-job limit: start, every command and reads. */
  timeoutMs: number;
  /** Defaults to "deny-all". */
  network?: SandboxNetwork;
  /** Defaults to 2 (4 GiB memory). */
  vcpus?: number;
};

export type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

/** What a job can do inside its Sandbox. */
export interface SandboxSession {
  writeFiles(
    files: { path: string; content: Uint8Array; mode?: number }[]
  ): Promise<void>;
  run(command: string, args?: string[]): Promise<CommandResult>;
  /** The file's bytes, or null if it doesn't exist. */
  readFile(path: string): Promise<Uint8Array | null>;
}

export interface SandboxRunner {
  /** Runs `job` in a fresh Sandbox; rejects with a SandboxJobError. */
  run<T>(
    spec: SandboxJobSpec,
    job: (sandbox: SandboxSession, signal: AbortSignal) => Promise<T>
  ): Promise<T>;
}

export type SandboxErrorCode =
  | "not_configured"
  | "region_not_allowed"
  | "start_failed"
  /** The snapshot to start from is gone: expired, deleted or never made. */
  | "snapshot_missing"
  | "wrong_region"
  | "timeout"
  | "job_failed"
  | "cleanup_failed";

/** Fixed code and message: safe to log and report. */
export class SandboxJobError extends Error {
  override name = "SandboxJobError";
  constructor(
    readonly code: SandboxErrorCode,
    purpose = "job"
  ) {
    super(`Sandbox ${purpose} ${code}`);
  }
}

// The provider seam: what an adapter (Vercel, the fake) implements.

export type ProviderCreate = {
  source: SandboxSource;
  region: SandboxRegion;
  network: SandboxNetwork;
  vcpus: number;
  /** The provider's own auto-stop, a backstop after the job limit. */
  timeoutMs: number;
};

export interface ProviderSession extends SandboxSession {
  /** Where the Sandbox actually runs. */
  readonly region: string;
  /** Kills the command when `signal` aborts. */
  run(
    command: string,
    args?: string[],
    signal?: AbortSignal
  ): Promise<CommandResult>;
  writeFiles(
    files: { path: string; content: Uint8Array; mode?: number }[],
    signal?: AbortSignal
  ): Promise<void>;
  readFile(path: string, signal?: AbortSignal): Promise<Uint8Array | null>;
  stop(signal?: AbortSignal): Promise<void>;
}

export interface SandboxProvider {
  /** Rejects with `SandboxJobError("snapshot_missing")` when the provider
   * says the snapshot is gone; any other failure is a failed start. */
  create(params: ProviderCreate, signal: AbortSignal): Promise<ProviderSession>;
}

/** How long after the job limit the provider stops the Sandbox itself. */
export const PROVIDER_BACKSTOP_MS = 30_000;

/** A lost stop response must not keep a Function alive. The Sandbox TTL
 * remains the backstop; callers refuse otherwise successful results. */
export async function stopSandbox(
  request: (signal: AbortSignal) => Promise<void>
): Promise<void> {
  const signal = AbortSignal.timeout(5_000);
  const stopped = Promise.resolve().then(() => request(signal));
  let notify: () => void = () => {};
  const deadline = new Promise<never>((_, reject) => {
    notify = () => reject(new SandboxJobError("cleanup_failed"));
    signal.addEventListener("abort", notify, { once: true });
  });
  try {
    await Promise.race([stopped, deadline]);
  } finally {
    signal.removeEventListener("abort", notify);
  }
}

const TIMED_OUT: unique symbol = Symbol("timed out");

export function boundedSandboxRunner(provider: SandboxProvider): SandboxRunner {
  return {
    async run(spec, job) {
      const fail = (code: SandboxErrorCode) =>
        new SandboxJobError(code, spec.purpose);
      if (!(SANDBOX_REGIONS as readonly string[]).includes(spec.region)) {
        throw fail("region_not_allowed");
      }
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => {
          controller.abort(fail("timeout"));
          resolve(TIMED_OUT);
        }, spec.timeoutMs);
      });

      const starting = provider.create(
        {
          source: spec.source,
          region: spec.region,
          network: spec.network ?? "deny-all",
          vcpus: spec.vcpus ?? 2,
          timeoutMs: spec.timeoutMs + PROVIDER_BACKSTOP_MS,
        },
        controller.signal
      );
      let session: ProviderSession;
      try {
        const started = await Promise.race([starting, timedOut]);
        if (started === TIMED_OUT) {
          // A Sandbox that still arrives is stopped, never used.
          void starting.then(
            (late) =>
              stopSandbox((signal) => late.stop(signal)).catch(() => {}),
            () => {}
          );
          throw fail("timeout");
        }
        session = started;
      } catch (error) {
        clearTimeout(timer);
        if (error instanceof SandboxJobError) throw fail(error.code);
        throw fail(controller.signal.aborted ? "timeout" : "start_failed");
      }

      let outcome:
        | { ok: true; value: Awaited<ReturnType<typeof job>> }
        | {
            ok: false;
            code: SandboxErrorCode;
          };
      try {
        if (session.region !== spec.region) {
          outcome = { ok: false, code: "wrong_region" };
        } else {
          const done = job(
            guarded(session, controller.signal),
            controller.signal
          );
          done.catch(() => {});
          const result = await Promise.race([done, timedOut]);
          outcome =
            result === TIMED_OUT
              ? { ok: false, code: "timeout" }
              : { ok: true, value: result };
        }
      } catch {
        outcome = {
          ok: false,
          code: controller.signal.aborted ? "timeout" : "job_failed",
        };
      } finally {
        clearTimeout(timer);
      }

      try {
        await stopSandbox((signal) => session.stop(signal));
      } catch {
        throw fail("cleanup_failed");
      }
      if (!outcome.ok) throw fail(outcome.code);
      return outcome.value as never;
    },
  };
}

/** The job's view: no stop(), no region, and nothing runs after abort. */
function guarded(
  session: ProviderSession,
  signal: AbortSignal
): SandboxSession {
  const check = () => {
    if (signal.aborted) throw signal.reason;
  };
  return {
    async writeFiles(files) {
      check();
      return session.writeFiles(files, signal);
    },
    async run(command, args) {
      check();
      return session.run(command, args, signal);
    },
    async readFile(path) {
      check();
      return session.readFile(path, signal);
    },
  };
}

/** No Sandbox configured: every job is refused, so nothing passes unrun. */
export const unconfiguredSandboxRunner: SandboxRunner = {
  async run(spec) {
    throw new SandboxJobError("not_configured", spec.purpose);
  },
};
