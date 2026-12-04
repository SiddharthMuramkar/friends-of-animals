import {
  SandboxJobError,
  type CommandResult,
  type ProviderCreate,
  type ProviderSession,
  type SandboxProvider,
} from "@/server/ports/sandbox-runner";

/** A scripted command: sees its args and the files jobs wrote. */
export type FakeCommand = (
  args: string[],
  files: Map<string, Uint8Array>
) => CommandResult | Promise<CommandResult>;

export type FakeSandboxOptions = {
  /** Commands by name; any other command exits 127. */
  commands?: Record<string, FakeCommand>;
  /** Files every Sandbox starts with (a snapshot's contents). */
  files?: Record<string, Uint8Array>;
  /** Where Sandboxes say they landed; defaults to the requested region. */
  landIn?: string;
};

/**
 * In-memory Sandbox provider for tests (#354, #358). Use it behind
 * `boundedSandboxRunner(fakeSandboxProvider(...))`, so the real time,
 * region and stop rules apply. It records what was started and how many
 * are still running (always 0 after a job, whatever happened).
 */
export function fakeSandboxProvider(options: FakeSandboxOptions = {}) {
  const started: ProviderCreate[] = [];
  let running = 0;
  let failures = 0;
  let failure: "start" | "snapshot_missing" = "start";
  const provider = {
    started,
    get running() {
      return running;
    },
    /** The next `count` starts fail: for any reason, or because the
     * snapshot is missing or expired, as the Vercel adapter tells it. */
    failNextStart(count = 1, reason: "start" | "snapshot_missing" = "start") {
      failures = count;
      failure = reason;
    },
    async create(params: ProviderCreate): Promise<ProviderSession> {
      started.push(structuredClone(params));
      if (failures > 0) {
        failures -= 1;
        if (failure === "snapshot_missing")
          throw new SandboxJobError("snapshot_missing");
        throw new Error("FakeSandbox: start failed");
      }
      running += 1;
      const files = new Map<string, Uint8Array>(
        Object.entries(options.files ?? {})
      );
      let stopped = false;
      return {
        region: options.landIn ?? params.region,
        async writeFiles(list) {
          for (const file of list) files.set(file.path, file.content);
        },
        async run(command, args = []) {
          const script = options.commands?.[command];
          if (!script)
            return { exitCode: 127, stdout: "", stderr: "not found" };
          return script(args, files);
        },
        async readFile(path) {
          return files.get(path) ?? null;
        },
        async stop() {
          if (!stopped) running -= 1;
          stopped = true;
        },
      };
    },
  } satisfies SandboxProvider & Record<string, unknown>;
  return provider;
}
