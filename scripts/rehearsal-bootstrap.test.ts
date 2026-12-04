import { sql } from "drizzle-orm";
import { expect, it, onTestFinished, vi } from "vitest";

import { auditLog, user, userRole } from "../src/server/db/schema";
import { systemClock } from "../src/server/ports/clock";
import { createTestDb } from "../src/test/db";
import {
  rehearsalConnection,
  rehearsalScope,
  verifiedDirectHost,
} from "./rehearsal-bootstrap-config";
import { bootstrapRehearsalStaff } from "./rehearsal-bootstrap-fixture";

const inbox = "rehearsal@example.test";
const draft = {
  projectId: "temporary-project",
  projectName: "foa-rehearsal-synthetic",
  branchId: "br-synthetic",
  branchName: "rehearsal-synthetic",
  endpointId: "ep-synthetic",
  region: "aws-ap-southeast-1",
  database: "foa_rehearsal_synthetic",
  staffEmail: inbox,
  liveTargets: [
    { projectId: "live-project", branchId: "br-live", endpointId: "ep-live" },
  ],
};
const env = { WORKOS_STAGING_RECIPIENTS: ` ${inbox.toUpperCase()} ` };
const host = "ep-synthetic.example.aws.neon.tech";
const pooled = "ep-synthetic-pooler.example.aws.neon.tech";
const app = `postgres://foa_app:private-app@${pooled}/${draft.database}?sslmode=verify-full`;
const migrator = `postgres://foa_migrator:private-migrator@${host}/${draft.database}?sslmode=verify-full`;

it("requires an allowlisted address and a target separate from all supplied live IDs", () => {
  expect(rehearsalScope(draft, env).staffEmail).toBe(inbox);
  expect(() => rehearsalScope(draft, {})).toThrow(
    "WorkOS Staging recipient list"
  );
  expect(() =>
    rehearsalScope(draft, { ...env, VERCEL_ENV: "production" })
  ).toThrow("isolated local shell");
  expect(() =>
    rehearsalScope(draft, { ...env, GITHUB_ACTIONS: "true" })
  ).toThrow("isolated local shell");
  expect(() =>
    rehearsalScope(draft, { ...env, WORKOS_API_KEY: "sk_opaque_synthetic" })
  ).toThrow("isolated local shell");
  expect(() =>
    rehearsalScope(draft, {
      ...env,
      WORKOS_PRODUCTION_CREDENTIALS_SHA256: "synthetic",
    })
  ).toThrow("isolated local shell");
  for (const field of ["projectId", "branchId", "endpointId"] as const) {
    expect(() =>
      rehearsalScope(
        {
          ...draft,
          liveTargets: [{ ...draft.liveTargets[0], [field]: draft[field] }],
        },
        env
      )
    ).toThrow("conflicts with a live target");
  }
  expect(() =>
    rehearsalScope({ ...draft, projectName: "foa-rehearsal-prod" }, env)
  ).toThrow("conflicts with a live target");
  expect(() => rehearsalScope({ ...draft, database: "foa" }, env)).toThrow(
    "Invalid rehearsal scope file"
  );
});

function controlPlane(
  endpointOverrides: object = {},
  branchOverrides: object = {}
) {
  const responses = new Map([
    [
      `/api/v2/projects/${draft.projectId}`,
      {
        project: {
          id: draft.projectId,
          name: draft.projectName,
          region_id: draft.region,
          pg_version: 18,
        },
      },
    ],
    [
      `/api/v2/projects/${draft.projectId}/branches/${draft.branchId}`,
      {
        branch: {
          id: draft.branchId,
          project_id: draft.projectId,
          name: draft.branchName,
          protected: false,
          ...branchOverrides,
        },
      },
    ],
    [
      `/api/v2/projects/${draft.projectId}/endpoints/${draft.endpointId}`,
      {
        endpoint: {
          id: draft.endpointId,
          project_id: draft.projectId,
          branch_id: draft.branchId,
          region_id: draft.region,
          host,
          type: "read_write",
          ...endpointOverrides,
        },
      },
    ],
  ]);
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    );
    expect(url.origin).toBe("https://console.neon.tech");
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer test-control-plane-token"
    );
    return Response.json(responses.get(url.pathname));
  });
}

it("authenticates read-only requests and binds the exact project, branch, endpoint and region", async () => {
  const scope = rehearsalScope(draft, env);
  const control = controlPlane();
  await expect(
    verifiedDirectHost(scope, "test-control-plane-token", control)
  ).resolves.toBe(host);
  expect(control).toHaveBeenCalledTimes(3);
  for (const altered of [
    controlPlane({ branch_id: "br-wrong" }),
    controlPlane({ project_id: "other-project" }),
    controlPlane({ region_id: "other-region" }),
    controlPlane({ host: "wrong.example.test" }),
    controlPlane({ type: "read_only" }),
    controlPlane({}, { protected: true }),
  ])
    await expect(
      verifiedDirectHost(scope, "test-control-plane-token", altered)
    ).rejects.toThrow("could not verify");
  await expect(verifiedDirectHost(scope, undefined, control)).rejects.toThrow(
    "could not verify"
  );
  expect(control).toHaveBeenCalledTimes(3);
  await expect(
    verifiedDirectHost(scope, "token", async () =>
      Response.json({}, { status: 401 })
    )
  ).rejects.toThrow("could not verify");
});

it("accepts only the exact pooled app and direct migrator targets with full TLS", () => {
  expect(rehearsalConnection(app, host, draft.database, "app")).toBe(app);
  expect(rehearsalConnection(migrator, host, draft.database, "migrator")).toBe(
    migrator
  );
  for (const mismatch of [
    migrator,
    app.replace("foa_app", "foa_worker"),
    app.replace(pooled, host),
    app.replace("ep-synthetic", "ep-live"),
    app.replace(draft.database, "foa"),
    app.replace("verify-full", "require"),
    `${app}&sslmode=disable`,
    `${app}&host=ep-live.example.aws.neon.tech`,
    app.replace("/foa", ":6432/foa"),
  ])
    expect(() =>
      rehearsalConnection(mismatch, host, draft.database, "app")
    ).toThrow("does not match");
});

async function migratedFixture({ elevated = false, populated = false } = {}) {
  const db = await createTestDb();
  onTestFinished(() => db.$client.close());
  await db.$client.exec(`
    create role foa_app login ${elevated ? "createdb" : ""};
    revoke create on schema public from public;
    grant usage on schema public to foa_app;
    grant select, insert, update, delete on all tables in schema public to foa_app;
    grant usage, select on all sequences in schema public to foa_app;
  `);
  if (populated) {
    await db.$client.exec(`
      create table public.rehearsal_synthetic_record (id int);
      insert into public.rehearsal_synthetic_record values (1);
      grant select on public.rehearsal_synthetic_record to foa_app;
    `);
  }
  await db.$client.exec("set session authorization foa_app");
  const [row] = await db
    .select({ name: sql<string>`current_database()` })
    .from(sql`(values (1)) as current`);
  if (!row) throw new Error("Missing test database name");
  return { db, database: row.name };
}

it("exercises the real account and grant in a dry run, then commits only on explicit apply", async () => {
  const { db, database } = await migratedFixture();
  const deps = { db, clock: systemClock };
  const input = { database, staffEmail: inbox };
  await expect(
    bootstrapRehearsalStaff(deps, { ...input, apply: false })
  ).resolves.toBe("rolled back");
  expect(await db.select().from(user)).toEqual([]);
  expect(await db.select().from(userRole)).toEqual([]);
  expect(await db.select().from(auditLog)).toEqual([]);

  await expect(
    bootstrapRehearsalStaff(deps, { ...input, apply: true })
  ).resolves.toBe("applied");
  expect(await db.select().from(user)).toHaveLength(1);
  expect(await db.select().from(userRole)).toHaveLength(1);
  expect(
    await db.select({ actorProcess: auditLog.actorProcess }).from(auditLog)
  ).toEqual([{ actorProcess: "cli" }]);
  await expect(
    bootstrapRehearsalStaff(deps, { ...input, apply: true })
  ).rejects.toThrow("already has application data");
});

it("rejects a privileged app connection", async () => {
  const { db, database } = await migratedFixture({ elevated: true });
  const deps = { db, clock: systemClock };
  await expect(
    bootstrapRehearsalStaff(deps, { database, staffEmail: inbox, apply: true })
  ).rejects.toThrow("restricted app login");
});

it("rejects the wrong database", async () => {
  const { db } = await migratedFixture();
  const deps = { db, clock: systemClock };
  await expect(
    bootstrapRehearsalStaff(deps, {
      database: "wrong-db",
      staffEmail: inbox,
      apply: true,
    })
  ).rejects.toThrow("restricted app login");
  expect(await db.select().from(user)).toEqual([]);
});

it("refuses app rows even when there is no existing staff account", async () => {
  const { db, database } = await migratedFixture({ populated: true });
  await expect(
    bootstrapRehearsalStaff(
      { db, clock: systemClock },
      { database, staffEmail: inbox, apply: true }
    )
  ).rejects.toThrow("already has application data");
  expect(await db.select().from(user)).toEqual([]);
});
