import { describe, expect, it, vi } from "vitest";

import { fakeSandboxProvider } from "@/test/fakes/sandbox";

import { sandboxProviderContract } from "./sandbox-runner.contract";

import {
  boundedSandboxRunner,
  unconfiguredSandboxRunner,
  type SandboxJobSpec,
  type SandboxProvider,
  type ProviderSession,
} from "./sandbox-runner";

const SPEC: SandboxJobSpec = {
  purpose: "test",
  source: { snapshotId: "snap_invented" },
  region: "sin1",
  timeoutMs: 5_000,
};

function scripted(overrides: Partial<ProviderSession> = {}) {
  const stop = vi.fn(async () => {});
  const session: ProviderSession = {
    region: "sin1",
    stop,
    writeFiles: vi.fn(async () => {}),
    run: vi.fn(async () => ({ exitCode: 0, stdout: "ok", stderr: "" })),
    readFile: vi.fn(async () => null),
    ...overrides,
  };
  const create = vi.fn<SandboxProvider["create"]>(async () => session);
  return { session, stop, create, runner: boundedSandboxRunner({ create }) };
}

sandboxProviderContract("Fake Sandbox provider", () => {
  const provider = fakeSandboxProvider({
    commands: {
      cat: (args, files) => ({
        exitCode: 0,
        stdout: new TextDecoder().decode(files.get(args[0] ?? "")),
        stderr: "",
      }),
    },
  });
  return {
    provider,
    running: () => provider.running,
    // The fake is given no env at all: there is nothing to pass.
    starts: () =>
      provider.started.map(({ region, network }) => ({
        region,
        network,
        env: {},
      })),
    failNextStart: () => provider.failNextStart(),
    snapshotMissingNextStart: () =>
      provider.failNextStart(1, "snapshot_missing"),
  };
});

describe("bounded Sandbox runner", () => {
  it("starts one region-locked, offline, credential-free Sandbox and stops it", async () => {
    const { stop, create, runner } = scripted();

    expect(await runner.run(SPEC, async () => "result")).toBe("result");
    expect(create).toHaveBeenCalledWith(
      {
        source: { snapshotId: "snap_invented" },
        region: "sin1",
        network: "deny-all",
        vcpus: 2,
        timeoutMs: 5_000 + 30_000,
      },
      expect.any(AbortSignal)
    );
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("only allows the approved Singapore and Mumbai regions", async () => {
    const { create, runner } = scripted();

    await expect(
      runner.run({ ...SPEC, region: "iad1" as "sin1" }, async () => "x")
    ).rejects.toMatchObject({ code: "region_not_allowed" });
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a Sandbox that landed in another region, and stops it", async () => {
    const { stop, runner } = scripted({ region: "iad1" });
    const job = vi.fn(async () => "result");

    await expect(runner.run(SPEC, job)).rejects.toMatchObject({
      code: "wrong_region",
    });
    expect(job).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("stops on failure and drops the raw error, which may hold personal data", async () => {
    const { stop, runner } = scripted();

    const failure = await runner
      .run(SPEC, async () => {
        throw new Error("https://signed.example.test/child-name.jpg");
      })
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: "job_failed" });
    expect(String((failure as Error).message)).not.toContain("signed");
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("aborts and stops a job that runs past its time limit", async () => {
    const { stop, runner } = scripted();

    await expect(
      runner.run({ ...SPEC, timeoutMs: 10 }, (_, signal) => {
        return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      })
    ).rejects.toMatchObject({ code: "timeout" });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("never returns a result when the Sandbox could not be stopped", async () => {
    const { runner } = scripted({
      stop: async () => {
        throw new Error("provider error");
      },
    });

    await expect(runner.run(SPEC, async () => "result")).rejects.toMatchObject({
      code: "cleanup_failed",
    });
  });

  it("does not retry or fall back when the Sandbox can't start", async () => {
    const { runner, create } = scripted();
    create.mockRejectedValue(new Error("snapshot missing"));

    await expect(runner.run(SPEC, async () => "result")).rejects.toMatchObject({
      code: "start_failed",
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("stops a Sandbox that arrives after its start timed out", async () => {
    const { runner, create, session, stop } = scripted();
    let arrive!: (session: ProviderSession) => void;
    create.mockReturnValue(
      new Promise((resolve) => {
        arrive = resolve;
      })
    );
    const job = vi.fn(async () => "result");

    await expect(
      runner.run({ ...SPEC, timeoutMs: 10 }, job)
    ).rejects.toMatchObject({ code: "timeout" });
    arrive(session);
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(job).not.toHaveBeenCalled();
  });

  it("passes only an explicit allow-list when a job needs network", async () => {
    const { create, runner } = scripted();

    await runner.run(
      { ...SPEC, network: { allow: ["database.clamav.net"] } },
      async () => "x"
    );

    expect(create.mock.calls[0]?.[0].network).toEqual({
      allow: ["database.clamav.net"],
    });
  });

  it("refuses every job when no Sandbox is configured", async () => {
    await expect(
      unconfiguredSandboxRunner.run(SPEC, async () => "x")
    ).rejects.toMatchObject({ code: "not_configured" });
  });
});

describe("fake Sandbox provider", () => {
  it("runs scripted commands against the files a job wrote, and records stops", async () => {
    const provider = fakeSandboxProvider({
      commands: {
        cat: (args, files) => ({
          exitCode: 0,
          stdout: new TextDecoder().decode(files.get(args[0] ?? "")),
          stderr: "",
        }),
      },
    });
    const runner = boundedSandboxRunner(provider);

    const out = await runner.run(SPEC, async (sandbox) => {
      await sandbox.writeFiles([
        { path: "/tmp/in.txt", content: new TextEncoder().encode("hello") },
      ]);
      return (await sandbox.run("cat", ["/tmp/in.txt"])).stdout;
    });

    expect(out).toBe("hello");
    expect(provider.started).toHaveLength(1);
    expect(provider.running).toBe(0);
  });
});
