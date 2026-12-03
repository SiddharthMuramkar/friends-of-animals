import { describe, expect, it } from "vitest";

import { containsEicar } from "@/test/eicar";

import {
  refreshClamavSignatures,
  type SignaturesBuild,
  type SignaturesBuilder,
} from "./clamav-signatures";
import type { CommandResult } from "./sandbox-runner";

type Behaviour = {
  installed?: boolean;
  freshclamFails?: boolean;
  /** clamscan misses EICAR, as broken signatures would. */
  blind?: boolean;
  hang?: boolean;
  hangSnapshot?: boolean;
};

function builder(behaviour: Behaviour = {}) {
  const log: string[] = [];
  const files = new Map<string, Uint8Array>();
  let installed = behaviour.installed ?? true;
  const ok = (stdout = ""): CommandResult => ({
    exitCode: 0,
    stdout,
    stderr: "",
  });
  const build: SignaturesBuild = {
    async writeFiles(list) {
      for (const file of list) files.set(file.path, file.content);
    },
    async run(command, args = []) {
      log.push(command);
      if (behaviour.hang) return new Promise(() => {});
      switch (command) {
        case "/bin/sh":
          return ok(String(Math.floor(Date.now() / 1000)));
        case "clamscan":
          if (args[0] === "--version")
            return installed
              ? ok("ClamAV 1.5.4")
              : { exitCode: 127, stdout: "", stderr: "" };
          return {
            exitCode: 1,
            stdout: args
              .filter((arg) => arg.startsWith("/tmp/foa-validate/"))
              .map((path) =>
                !behaviour.blind && containsEicar(files.get(path)!)
                  ? `${path}: Eicar-Test-Signature FOUND`
                  : `${path}: OK`
              )
              .join("\n"),
            stderr: "",
          };
        case "apt-get":
          if (args[0] === "install") installed = true;
          return ok();
        case "freshclam":
          return behaviour.freshclamFails
            ? { exitCode: 1, stdout: "", stderr: "mirror unreachable" }
            : ok();
        default:
          return ok();
      }
    },
    async snapshot() {
      log.push("snapshot");
      if (behaviour.hangSnapshot) return new Promise(() => {});
      return "snap_new";
    },
    async stop() {
      log.push("stop");
    },
  };
  const make: SignaturesBuilder = {
    async open() {
      log.push("open");
      return build;
    },
  };
  return { make, log };
}

describe("ClamAV signatures refresh", () => {
  it("updates, proves the signatures catch EICAR and pass a clean file, then snapshots", async () => {
    const { make, log } = builder();

    expect(await refreshClamavSignatures(make)).toEqual({
      snapshotId: "snap_new",
    });
    expect(log).toEqual([
      "open",
      "clamscan",
      "freshclam",
      "/bin/sh",
      "clamscan",
      "rm",
      "snapshot",
      "stop",
    ]);
  });

  it("rebuilds ClamAV from the base image when it isn't installed", async () => {
    const { make, log } = builder({ installed: false });

    await refreshClamavSignatures(make);

    expect(log).toContain("apt-get");
    expect(log.slice(-2)).toEqual(["snapshot", "stop"]);
  });

  it("keeps the last good snapshot when the update fails", async () => {
    const { make, log } = builder({ freshclamFails: true });

    await expect(refreshClamavSignatures(make)).rejects.toThrow(
      "ClamAV signatures refresh failed: update"
    );
    expect(log).not.toContain("snapshot");
    expect(log.at(-1)).toBe("stop");
  });

  it("keeps the last good snapshot when new signatures miss EICAR", async () => {
    const { make, log } = builder({ blind: true });

    await expect(refreshClamavSignatures(make)).rejects.toThrow(
      "ClamAV signatures refresh failed: validation"
    );
    expect(log).not.toContain("snapshot");
    expect(log.at(-1)).toBe("stop");
  });

  it("bounds snapshot publishing and stops if it never returns", async () => {
    const { make, log } = builder({ hangSnapshot: true });
    await expect(
      refreshClamavSignatures(make, { timeoutMs: 20 })
    ).rejects.toThrow("ClamAV signatures refresh failed: timeout");
    expect(log.slice(-2)).toEqual(["snapshot", "stop"]);
  });

  it("stops a build that arrives after its opening deadline", async () => {
    const { make, log } = builder();
    const opened = await make.open(AbortSignal.timeout(1_000));
    let release!: (build: SignaturesBuild) => void;
    const late: SignaturesBuilder = {
      open: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    };
    await expect(
      refreshClamavSignatures(late, { timeoutMs: 10 })
    ).rejects.toThrow("ClamAV signatures refresh failed: timeout");
    release(opened);
    await new Promise((resolve) => setImmediate(resolve));
    expect(log).toEqual(["open", "stop"]);
  });

  it("stops a refresh that runs past its time limit", async () => {
    const { make, log } = builder({ hang: true });

    await expect(
      refreshClamavSignatures(make, { timeoutMs: 10 })
    ).rejects.toThrow("ClamAV signatures refresh failed: timeout");
    expect(log.at(-1)).toBe("stop");
  });
});
