import { vi } from "vitest";

import { sandboxProviderContract } from "./sandbox-runner.contract";
import { vercelSandboxProvider } from "./sandbox-vercel";

// The Vercel adapter against the SandboxProvider contract, with the
// @vercel/sandbox SDK boundary mocked: an in-memory Sandbox per create.
// Live behaviour (regions, snapshots, OIDC) is checked by hand (#354).

const sdk = vi.hoisted(() => ({
  created: [] as Record<string, unknown>[],
  running: 0,
  failNext: false as false | "error" | "snapshot_not_found",
}));

vi.mock("@vercel/sandbox", () => {
  class Sandbox {
    #files = new Map<string, Uint8Array>();
    #stopped = false;
    constructor(readonly params: Record<string, unknown>) {}
    static async create(params: Record<string, unknown>) {
      sdk.created.push(params);
      const failure = sdk.failNext;
      sdk.failNext = false;
      if (failure === "error") throw new Error("SDK: start failed");
      // The SDK's APIError for a gone snapshot: HTTP 410, snapshot_not_found.
      if (failure === "snapshot_not_found")
        throw Object.assign(new Error("Gone"), {
          response: { status: 410 },
          json: { error: { code: "snapshot_not_found" } },
        });
      sdk.running += 1;
      return new Sandbox(params);
    }
    currentSession() {
      return { region: this.params.region };
    }
    async writeFiles(files: { path: string; content: Uint8Array }[]) {
      for (const file of files) this.#files.set(file.path, file.content);
    }
    async runCommand({ cmd, args = [] }: { cmd: string; args?: string[] }) {
      const file = cmd === "cat" ? this.#files.get(args[0] ?? "") : undefined;
      const stdout = file ? new TextDecoder().decode(file) : "";
      return {
        exitCode: file ? 0 : 127,
        stdout: async () => stdout,
        stderr: async () => (file ? "" : "not found"),
      };
    }
    async readFileToBuffer({ path }: { path: string }) {
      const file = this.#files.get(path);
      return file ? Buffer.from(file) : null;
    }
    async stop() {
      if (!this.#stopped) sdk.running -= 1;
      this.#stopped = true;
    }
    async delete() {}
  }
  return { Sandbox };
});

sandboxProviderContract("Vercel Sandbox adapter (SDK mocked)", () => {
  sdk.created.length = 0;
  sdk.running = 0;
  sdk.failNext = false;
  return {
    provider: vercelSandboxProvider(),
    running: () => sdk.running,
    starts: () =>
      sdk.created.map((params) => ({
        region: params.region as string,
        network: params.networkPolicy as "deny-all",
        env: params.env as Record<string, string>,
      })),
    failNextStart: () => {
      sdk.failNext = "error";
    },
    snapshotMissingNextStart: () => {
      sdk.failNext = "snapshot_not_found";
    },
  };
});
