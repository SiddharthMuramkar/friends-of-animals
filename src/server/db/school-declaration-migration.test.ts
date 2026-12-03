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

const folder = fileURLToPath(new URL("../../../drizzle", import.meta.url));
const versionMigration = "0176_362_school_declaration_version";

it("preserves a historical declaration date without assigning an unknown version", async () => {
  const at = journal.entries.findIndex(({ tag }) => tag === versionMigration);
  expect(at).toBeGreaterThanOrEqual(0);
  const prior = await mkdtemp(
    join(tmpdir(), "foa-school-declaration-baseline-")
  );
  const client = await PGlite.create({ extensions: { pg_trgm } });
  try {
    const entries = journal.entries.slice(0, at);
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
    const schoolId = randomUUID();
    const competitionId = randomUUID();
    const registrationId = randomUUID();
    await client.query(
      `insert into "user" (id, name, email, created_at, updated_at)
       values ($1, 'Synthetic coordinator', 'legacy-school@example.test', now(), now())`,
      [userId]
    );
    await client.query(
      `insert into institution (
         id, name, type, address, pin_code, city, state, country, contact_email, contact_phone,
         principal_name, principal_email_ciphertext, principal_phone_ciphertext,
         expected_participants, created_by, created_at, updated_at
       ) values (
         $1, 'Synthetic school', 'school', 'Synthetic road', '411001', 'Pune', 'Maharashtra',
         'India', 'school@example.test', '+919000000001', 'Synthetic principal',
         'synthetic-email', 'synthetic-phone', 1, $2, now(), now()
       )`,
      [schoolId, userId]
    );
    await client.query(
      `insert into competition (id, code, slug, name, created_at, updated_at)
       values ($1, 'LEG27', 'legacy-school-competition', 'Synthetic competition', now(), now())`,
      [competitionId]
    );
    await client.query(
      `insert into institution_registration (
         id, institution_id, competition_id, reference, participation_declared_at,
         participation_declared_by_user_id, created_at, updated_at
       ) values ($1, $2, $3, 'LEG27-I-5EED1', '2026-12-01T00:00:00Z', $4, now(), now())`,
      [registrationId, schoolId, competitionId, userId]
    );

    await migrate(db, { migrationsFolder: folder });
    const result = await client.query(
      `select participation_declared_at, participation_declared_by_user_id,
              participation_declaration_document_id
       from institution_registration where id = $1`,
      [registrationId]
    );
    expect(result.rows).toEqual([
      {
        participation_declared_at: new Date("2026-12-01T00:00:00Z"),
        participation_declared_by_user_id: userId,
        participation_declaration_document_id: null,
      },
    ]);
    await expect(
      client.query(
        "update institution_registration set participation_declaration_document_id = $1 where id = $2",
        [randomUUID(), registrationId]
      )
    ).rejects.toMatchObject({ code: "23503" });
  } finally {
    await client.close();
    await rm(prior, { recursive: true, force: true });
  }
});
