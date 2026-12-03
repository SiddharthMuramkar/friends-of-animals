import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import journal from "../../../drizzle/meta/_journal.json" with { type: "json" };
import {
  openTotpSecret,
  sealTotpSecret,
} from "../modules/second-factor/secret-box";

const folder = fileURLToPath(new URL("../../../drizzle", import.meta.url));
const retirement = "0174_337_retire_legacy_auth_state";

it("refuses unsafe legacy state and retires only the empty credentials table", async () => {
  expect(journal.entries.some(({ tag }) => tag === retirement)).toBe(true);
  const prior = await mkdtemp(join(tmpdir(), "foa-auth-before-retirement-"));
  const client = await PGlite.create({ extensions: { pg_trgm } });
  try {
    const entries = journal.entries.filter(({ idx }) => idx < 174);
    await mkdir(join(prior, "meta"));
    await Promise.all([
      writeFile(
        join(prior, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries })
      ),
      ...entries.map(({ tag }) =>
        copyFile(join(folder, `${tag}.sql`), join(prior, `${tag}.sql`))
      ),
    ]);
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: prior });

    const userId = randomUUID();
    const activeSessionId = randomUUID();
    const legacySessionId = randomUUID();
    const factorId = randomUUID();
    const verificationId = randomUUID();
    const auditId = randomUUID();
    const secret = "fake-foa-identity-secret-for-retirement";
    const totp = new Uint8Array([1, 2, 3, 4]);
    const sealed = sealTotpSecret(secret, factorId, totp);
    await client.query(
      `insert into "user" (id, name, email, workos_user_id, created_at, updated_at)
       values ($1, 'Synthetic user', 'retirement@example.test', 'user_synthetic', now(), now())`,
      [userId]
    );
    await client.query(
      `insert into "session" (id, user_id, token, workos_session_id, expires_at, created_at, updated_at)
       values ($1, $2, 'synthetic-linked-token', 'session_synthetic', '2099-01-01', now(), now()),
              ($3, $2, 'synthetic-old-token', null, '2099-01-01', now(), now())`,
      [activeSessionId, userId, legacySessionId]
    );
    await client.query(
      `insert into "account" (id, user_id, account_id, provider_id, created_at, updated_at)
       values ($1, $2, 'synthetic', 'synthetic', now(), now())`,
      [randomUUID(), userId]
    );
    await client.query(
      `insert into verification (id, identifier, value, expires_at, created_at, updated_at)
       values ($1, 'guardian-verification:synthetic', 'synthetic-hash:0', '2099-01-01', now(), now())`,
      [verificationId]
    );
    await client.query(
      `insert into second_factor (id, user_id, kind, label, totp_secret_sealed, confirmed_at, created_at)
       values ($1, $2, 'totp', 'Synthetic factor', $3, now(), now())`,
      [factorId, userId, sealed]
    );
    await client.query(
      `insert into session_second_factor (session_id, verified_at, method)
       values ($1, now(), 'totp')`,
      [activeSessionId]
    );
    await client.query(
      `insert into audit_log (id, occurred_at, actor_kind, actor_process, action, entity_type, entity_id)
       values ($1, now(), 'system', 'cli', 'migration.synthetic', 'user', $2)`,
      [auditId, userId]
    );

    const run = () => migrate(db, { migrationsFolder: folder });
    const read = async (sql: string) => (await client.query(sql)).rows;
    await expect(run()).rejects.toMatchObject({
      cause: {
        message: "Legacy auth retirement requires an empty account table.",
      },
    });
    expect(await read(`select id from "account"`)).toHaveLength(1);
    await client.exec(`delete from "account"`);
    await expect(run()).rejects.toMatchObject({
      cause: {
        message:
          "Legacy auth retirement found unexpired sessions without a WorkOS link.",
      },
    });
    await client.query(
      `update "session" set expires_at = '2000-01-01' where id = $1`,
      [legacySessionId]
    );
    await client.exec(
      `create view synthetic_legacy_dependency as select id from "account"`
    );
    await expect(run()).rejects.toMatchObject({ cause: { code: "2BP01" } });
    expect(await read("select * from synthetic_legacy_dependency")).toEqual([]);
    await client.exec("drop view synthetic_legacy_dependency");

    const retained = `select
      (select jsonb_agg(v) from verification v) as verification,
      (select jsonb_agg(s order by s.id) from "session" s) as sessions,
      (select jsonb_agg(f) from second_factor f) as factors,
      (select jsonb_agg(f) from session_second_factor f) as step_up,
      (select jsonb_agg(a) from audit_log a) as audit,
      (select jsonb_agg(u) from "user" u) as users`;
    const before = await read(retained);
    await run();
    expect(
      await read("select to_regclass('public.account') as old_table")
    ).toEqual([{ old_table: null }]);
    expect(await read(retained)).toEqual(before);
    expect(openTotpSecret(secret, factorId, sealed)).toEqual(totp);
  } finally {
    await client.close();
    await rm(prior, { recursive: true, force: true });
  }
});
