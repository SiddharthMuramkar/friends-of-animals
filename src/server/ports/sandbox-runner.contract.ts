import { describe, expect, it } from "vitest";

import {
  boundedSandboxRunner,
  SandboxJobError,
  type SandboxJobSpec,
  type SandboxNetwork,
  type SandboxProvider,
  type SandboxRegion,
} from "./sandbox-runner";

/**
 * What every Sandbox provider (the fake, the Vercel adapter) must do
 * behind `boundedSandboxRunner` (#354, #358). Each adapter's setup gives
 * a provider whose Sandboxes know one command, `cat <path>`, printing a
 * file's text; every other command fails.
 */
export type SandboxProviderContractSetup = () => {
  provider: SandboxProvider;
  /** Sandboxes started and not yet stopped. */
  running: () => number;
  /** How each start was asked for: region, network and env passed. */
  starts: () => {
    region: string;
    network: SandboxNetwork;
    env: Record<string, string>;
  }[];
  /** The next start fails for a reason other than its snapshot. */
  failNextStart: () => void;
  /** The next start finds its snapshot missing or expired (#358). */
  snapshotMissingNextStart: () => void;
};

export const CONTRACT_SPEC: SandboxJobSpec = {
  purpose: "contract",
  source: { snapshotId: "snap_contract" },
  region: "bom1" satisfies SandboxRegion,
  timeoutMs: 5_000,
};

const text = (value: string) => new TextEncoder().encode(value);

export function sandboxProviderContract(
  name: string,
  setup: SandboxProviderContractSetup
) {
  describe(`${name} (SandboxProvider contract)`, () => {
    it("runs a job against the files it wrote, then stops the Sandbox", async () => {
      const { provider, running } = setup();
      const out = await boundedSandboxRunner(provider).run(
        CONTRACT_SPEC,
        async (sandbox) => {
          await sandbox.writeFiles([
            { path: "/tmp/contract/in.txt", content: text("hello") },
          ]);
          const cat = await sandbox.run("cat", ["/tmp/contract/in.txt"]);
          const back = await sandbox.readFile("/tmp/contract/in.txt");
          const missing = await sandbox.readFile("/tmp/contract/none");
          const unknown = await sandbox.run("no-such-command");
          return { cat, back, missing, unknown: unknown.exitCode };
        }
      );
      expect(out.cat).toMatchObject({ exitCode: 0, stdout: "hello" });
      expect(out.back).toEqual(text("hello"));
      expect(out.missing).toBeNull();
      expect(out.unknown).not.toBe(0);
      expect(running()).toBe(0);
    });

    it("starts in the requested region, offline by default, with no env", async () => {
      const { provider, starts } = setup();
      await boundedSandboxRunner(provider).run(CONTRACT_SPEC, async () => 1);
      await boundedSandboxRunner(provider).run(
        { ...CONTRACT_SPEC, region: "sin1", network: { allow: ["a.test"] } },
        async () => 1
      );
      expect(starts()).toEqual([
        { region: "bom1", network: "deny-all", env: {} },
        { region: "sin1", network: { allow: ["a.test"] }, env: {} },
      ]);
    });

    it("stops the Sandbox when the job fails, with a fixed error only", async () => {
      const { provider, running } = setup();
      const failed = boundedSandboxRunner(provider).run(
        CONTRACT_SPEC,
        async () => {
          throw new Error("raw detail: pupil-name.png");
        }
      );
      await expect(failed).rejects.toBeInstanceOf(SandboxJobError);
      await expect(failed).rejects.toMatchObject({
        code: "job_failed",
        message: "Sandbox contract job_failed",
      });
      expect(running()).toBe(0);
    });

    it("reports a failed start as start_failed and leaves nothing running", async () => {
      const { provider, running, failNextStart } = setup();
      failNextStart();
      await expect(
        boundedSandboxRunner(provider).run(CONTRACT_SPEC, async () => 1)
      ).rejects.toMatchObject({ code: "start_failed" });
      expect(running()).toBe(0);
    });

    it("tells a missing or expired snapshot apart from other failed starts", async () => {
      const { provider, running, snapshotMissingNextStart } = setup();
      snapshotMissingNextStart();
      await expect(
        boundedSandboxRunner(provider).run(CONTRACT_SPEC, async () => 1)
      ).rejects.toMatchObject({
        code: "snapshot_missing",
        message: "Sandbox contract snapshot_missing",
      });
      expect(running()).toBe(0);
    });
  });
}
