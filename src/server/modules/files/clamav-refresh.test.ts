import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { containsEicar } from "@/test/eicar";
import { FakeErrorReporter } from "@/test/fakes/errors";
import { fakeSandboxProvider } from "@/test/fakes/sandbox";
import { createHarness } from "@/test/harness";
import { clamavSnapshot, outbox } from "@/server/db/schema";
import type {
  SignaturesBuild,
  SignaturesBuilder,
} from "@/server/ports/clamav-signatures";
import { sandboxScanner } from "@/server/ports/malware-scanner-sandbox";
import {
  boundedSandboxRunner,
  type CommandResult,
} from "@/server/ports/sandbox-runner";
import { drainUntilIdle } from "@/server/outbox/relay";
import { runNightly } from "@/server/outbox/nightly";
import type { OutboxDeps } from "@/server/outbox/handlers";

import {
  ClamavRefreshNotConfiguredError,
  isClamavAutoRefreshEnabled,
  readClamavRefreshSettings,
  resolveClamavSnapshot,
  runScheduledClamavRefresh,
} from "./clamav-refresh";

const SLOT = "2027-01-14T22:00:00.000Z";

function streamOf(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function fakeBuilder({
  nextSnapshotId = "snap_refreshed_001",
  failStartFor,
  failUpdate = false,
}: {
  nextSnapshotId?: string;
  failStartFor?: string;
  failUpdate?: boolean;
} = {}) {
  const openedWith: (string | undefined)[] = [];
  const factory = ({
    previousSnapshotId,
  }: {
    region: "sin1" | "bom1";
    previousSnapshotId?: string;
  }): SignaturesBuilder => ({
    async open() {
      openedWith.push(previousSnapshotId);
      if (failStartFor && previousSnapshotId === failStartFor) {
        throw new Error("snapshot_not_found");
      }
      const files = new Map<string, Uint8Array>();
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
          switch (command) {
            case "/bin/sh":
              return ok(String(Math.floor(Date.now() / 1000)));
            case "clamscan":
              if (args[0] === "--version") return ok("ClamAV 1.5.4");
              return {
                exitCode: 1,
                stdout: args
                  .filter((arg) => arg.startsWith("/tmp/foa-validate/"))
                  .map((path) =>
                    containsEicar(files.get(path)!)
                      ? `${path}: Eicar-Test-Signature FOUND`
                      : `${path}: OK`
                  )
                  .join("\n"),
                stderr: "",
              };
            case "freshclam":
              return failUpdate
                ? { exitCode: 1, stdout: "", stderr: "mirror unreachable" }
                : ok();
            default:
              return ok();
          }
        },
        async snapshot() {
          return nextSnapshotId;
        },
        async stop() {},
      };
      return build;
    },
  });
  return { factory, openedWith };
}

describe("ClamAV snapshot automatic refresh (B3)", () => {
  it("stays disabled by default and rejects invalid switch values", () => {
    expect(isClamavAutoRefreshEnabled({})).toBe(false);
    expect(
      isClamavAutoRefreshEnabled({ SANDBOX_CLAMAV_AUTO_REFRESH: "false" })
    ).toBe(false);
    expect(
      isClamavAutoRefreshEnabled({ SANDBOX_CLAMAV_AUTO_REFRESH: "true" })
    ).toBe(true);
    expect(readClamavRefreshSettings({ APP_ENV: "production" })).toEqual({
      kind: "disabled",
    });
    expect(
      readClamavRefreshSettings({
        APP_ENV: "production",
        SANDBOX_CLAMAV_AUTO_REFRESH: "yes",
      })
    ).toEqual({
      kind: "invalid",
      problems: ['SANDBOX_CLAMAV_AUTO_REFRESH must be "true" or "false"'],
    });
  });

  it("refreshes before the 48-hour expiry, persists the new snapshot ID, and scanner picks it up", async () => {
    const h = await createHarness({ now: SLOT });
    const first = fakeBuilder({ nextSnapshotId: "snap_fresh_day1" });
    const env = {
      APP_ENV: "production",
      SANDBOX_CLAMAV_AUTO_REFRESH: "true",
      SANDBOX_REGION: "sin1",
      SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_seed_initial",
    };

    // Initial scheduled refresh builds from the env fallback snapshot and stores the new ID.
    await runScheduledClamavRefresh(
      { db: h.db, clock: h.clock, errors: h.errors },
      { finalAttempt: true },
      { env, builder: first.factory }
    );
    expect(first.openedWith).toEqual(["snap_seed_initial"]);
    expect(h.errors.reported).toEqual([]);

    const resolved = await resolveClamavSnapshot(h.db, {
      region: "sin1",
      fallbackSnapshotId: "snap_seed_initial",
      now: h.clock.now(),
    });
    expect(resolved).toBe("snap_fresh_day1");

    // Scanner picks up the newly persisted snapshot ID at scan time.
    const provider = fakeSandboxProvider({
      commands: {
        "/bin/sh": () => ({
          exitCode: 0,
          stdout: String(Math.floor(Date.now() / 1000)),
          stderr: "",
        }),
        clamscan: (args) => ({
          exitCode: 0,
          stdout: `${args.at(-1)}: OK\n`,
          stderr: "",
        }),
      },
    });
    const scanner = sandboxScanner({
      runner: boundedSandboxRunner(provider),
      region: "sin1",
      snapshot: () =>
        resolveClamavSnapshot(h.db, {
          region: "sin1",
          fallbackSnapshotId: "snap_seed_initial",
          now: h.clock.now(),
        }),
      errors: new FakeErrorReporter(),
    });
    expect(await scanner.scan(streamOf(new Uint8Array([1, 2, 3])))).toEqual({
      verdict: "clean",
    });
    expect(provider.started).toEqual([
      expect.objectContaining({
        source: { snapshotId: "snap_fresh_day1" },
        region: "sin1",
      }),
    ]);

    // Running again after 12 hours skips rebuild because the snapshot is still well under 24h old.
    h.clock.advance({ hours: 12 });
    const skipped = fakeBuilder({ nextSnapshotId: "snap_should_not_run" });
    await runScheduledClamavRefresh(
      { db: h.db, clock: h.clock, errors: h.errors },
      { finalAttempt: true },
      { env, builder: skipped.factory }
    );
    expect(skipped.openedWith).toEqual([]);

    // Running after 24 hours (well before the 48-hour expiry) refreshes from the previous DB snapshot.
    h.clock.advance({ hours: 12 });
    const second = fakeBuilder({ nextSnapshotId: "snap_fresh_day2" });
    await runScheduledClamavRefresh(
      { db: h.db, clock: h.clock, errors: h.errors },
      { finalAttempt: true },
      { env, builder: second.factory }
    );
    expect(second.openedWith).toEqual(["snap_fresh_day1"]);
    expect(
      await resolveClamavSnapshot(h.db, {
        region: "sin1",
        fallbackSnapshotId: "snap_seed_initial",
        now: h.clock.now(),
      })
    ).toBe("snap_fresh_day2");
  });

  it("rebuilds from the base image when the previous snapshot is gone", async () => {
    const h = await createHarness({ now: SLOT });
    const fallback = fakeBuilder({
      nextSnapshotId: "snap_rebuilt_clean",
      failStartFor: "snap_expired_old",
    });

    await runScheduledClamavRefresh(
      { db: h.db, clock: h.clock, errors: h.errors },
      { finalAttempt: true },
      {
        env: {
          APP_ENV: "production",
          SANDBOX_CLAMAV_AUTO_REFRESH: "true",
          SANDBOX_REGION: "bom1",
          SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_expired_old",
        },
        builder: fallback.factory,
      }
    );

    expect(fallback.openedWith).toEqual(["snap_expired_old", undefined]);
    const [row] = await h.db
      .select()
      .from(clamavSnapshot)
      .where(eq(clamavSnapshot.region, "bom1"));
    expect(row?.snapshotId).toBe("snap_rebuilt_clean");
  });

  it("falls back to env snapshot when DB snapshot is past SIGNATURE_MAX_AGE_DAYS", async () => {
    const h = await createHarness({ now: SLOT });
    const first = fakeBuilder({ nextSnapshotId: "snap_will_go_stale" });
    await runScheduledClamavRefresh(
      { db: h.db, clock: h.clock, errors: h.errors },
      { finalAttempt: true },
      {
        env: {
          APP_ENV: "production",
          SANDBOX_CLAMAV_AUTO_REFRESH: "true",
          SANDBOX_REGION: "sin1",
        },
        builder: first.factory,
      }
    );

    h.clock.advance({ hours: 49 });
    expect(
      await resolveClamavSnapshot(h.db, {
        region: "sin1",
        fallbackSnapshotId: "snap_env_fallback",
        now: h.clock.now(),
      })
    ).toBe("snap_env_fallback");
  });

  it("reports loudly when refresh fails or config is missing", async () => {
    const h = await createHarness({ now: SLOT });

    await expect(
      runScheduledClamavRefresh(
        { db: h.db, clock: h.clock, errors: h.errors },
        { finalAttempt: true },
        {
          env: {
            APP_ENV: "production",
            SANDBOX_CLAMAV_AUTO_REFRESH: "true",
          },
        }
      )
    ).rejects.toBeInstanceOf(ClamavRefreshNotConfiguredError);
    expect(h.errors.reported).toContainEqual(
      expect.objectContaining({
        error: expect.any(ClamavRefreshNotConfiguredError),
        tags: { job: "clamav_refresh", where: "clamav_refresh" },
      })
    );

    const broken = fakeBuilder({ failUpdate: true });
    await expect(
      runScheduledClamavRefresh(
        { db: h.db, clock: h.clock, errors: h.errors },
        { finalAttempt: true },
        {
          env: {
            APP_ENV: "production",
            SANDBOX_CLAMAV_AUTO_REFRESH: "true",
            SANDBOX_REGION: "sin1",
          },
          builder: broken.factory,
        }
      )
    ).rejects.toThrow("ClamAV signatures refresh failed: update");
    expect(h.errors.reported).toHaveLength(2);
    expect(h.errors.reported).toContainEqual(
      expect.objectContaining({
        message: "ClamAV signatures refresh failed: update",
        tags: { job: "clamav_refresh", where: "clamav_refresh" },
      })
    );
  });

  it("schedules and runs nightly.clamav_refresh only when SANDBOX_CLAMAV_AUTO_REFRESH=true", async () => {
    // Default off: not scheduled.
    const hOff = await createHarness({ now: SLOT });
    const neverBuilder = vi.fn(() => {
      throw new Error("should not run when disabled");
    });
    const depsOff: OutboxDeps = {
      ...hOff.deps,
      clamavRefresh: {
        env: { APP_ENV: "production" },
        builder: neverBuilder,
      },
    };
    await runNightly(depsOff, SLOT, async () => {});
    expect(
      await hOff.db
        .select({ handler: outbox.handler })
        .from(outbox)
        .where(eq(outbox.handler, "nightly.clamav_refresh"))
    ).toEqual([]);
    await drainUntilIdle(depsOff, { errors: hOff.errors });
    expect(neverBuilder).not.toHaveBeenCalled();

    // Enabled: scheduled, runs, and persists the new snapshot ID.
    const hOn = await createHarness({ now: SLOT });
    const built = fakeBuilder({ nextSnapshotId: "snap_nightly_001" });
    const depsOn: OutboxDeps = {
      ...hOn.deps,
      clamavRefresh: {
        env: {
          APP_ENV: "production",
          SANDBOX_CLAMAV_AUTO_REFRESH: "true",
          SANDBOX_REGION: "sin1",
          SANDBOX_CLAMAV_SNAPSHOT_ID: "snap_initial",
        },
        builder: built.factory,
      },
    };
    await runNightly(depsOn, SLOT, async () => {});
    expect(
      await hOn.db
        .select({ handler: outbox.handler, status: outbox.status })
        .from(outbox)
        .where(eq(outbox.handler, "nightly.clamav_refresh"))
    ).toEqual([{ handler: "nightly.clamav_refresh", status: "pending" }]);

    const report = await drainUntilIdle(depsOn, { errors: hOn.errors });
    expect(report.failed).toBe(0);
    expect(hOn.errors.reported).toEqual([]);
    expect(
      await resolveClamavSnapshot(hOn.db, {
        region: "sin1",
        fallbackSnapshotId: "snap_initial",
        now: hOn.clock.now(),
      })
    ).toBe("snap_nightly_001");
  });
});
