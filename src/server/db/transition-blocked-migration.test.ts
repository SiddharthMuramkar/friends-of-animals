import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomUUID } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import journal from "../../../drizzle/meta/_journal.json" with { type: "json" };

const folder = fileURLToPath(new URL("../../../drizzle", import.meta.url));
const nextStepMigration = "0184_transition_blocked_next_step";

let baselineTar: Blob;

async function openBaseline() {
  const client = await PGlite.create({
    loadDataDir: baselineTar,
    extensions: { pg_trgm },
  });
  return { client, db: drizzle({ client }) };
}

describe("0184_transition_blocked_next_step migration", () => {
  beforeAll(async () => {
    const at = journal.entries.findIndex(
      ({ tag }) => tag === nextStepMigration
    );
    expect(at).toBeGreaterThanOrEqual(0);
    const prior = await mkdtemp(
      join(tmpdir(), "foa-transition-blocked-baseline-")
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
      await migrate(drizzle({ client }), { migrationsFolder: prior });
      baselineTar = await client.dumpDataDir("none");
    } finally {
      await client.close();
      await rm(prior, { recursive: true, force: true });
    }
  }, 60_000);

  it("updates the unedited email template to use {{transition.nextStep}} and is idempotent on re-run", async () => {
    const { client, db } = await openBaseline();
    try {
      await migrate(db, { migrationsFolder: folder });

      const rows = await client.query<{
        channel: string;
        body: string;
        variables: string[];
        version: number;
      }>(
        `select channel, body, variables, version
         from message_template
         where key = 'competition.transition_blocked'
         order by channel`
      );

      expect(rows.rows).toHaveLength(2);
      const email = rows.rows.find((row) => row.channel === "email");
      const inApp = rows.rows.find((row) => row.channel === "in_app");

      expect(email?.variables).toContain("transition.nextStep");
      expect(email?.body).toContain("{{transition.nextStep}}");
      expect(email?.body).not.toContain("open the competition's rubrics");
      expect(email?.version).toBe(2);

      expect(inApp?.variables).toContain("transition.nextStep");
      expect(inApp?.body).toBe(
        "{{transition.reason}} It moves on its own once nothing is in the way."
      );
      expect(inApp?.version).toBe(1);

      // Re-running the migration SQL directly must be a complete no-op.
      const migrationSql = await readFile(
        join(folder, `${nextStepMigration}.sql`),
        "utf8"
      );
      for (const statement of migrationSql.split("--> statement-breakpoint")) {
        const trimmed = statement.trim();
        if (trimmed) await client.exec(trimmed);
      }

      const afterReplay = await client.query<{
        channel: string;
        variables: string[];
        version: number;
      }>(
        `select channel, variables, version
         from message_template
         where key = 'competition.transition_blocked'
         order by channel`
      );
      expect(afterReplay.rows).toEqual([
        {
          channel: "email",
          variables: email?.variables,
          version: 2,
        },
        {
          channel: "in_app",
          variables: inApp?.variables,
          version: 1,
        },
      ]);
    } finally {
      await client.close();
    }
  });

  it("preserves staff-edited email copy while still adding transition.nextStep to allowed variables", async () => {
    const { client, db } = await openBaseline();
    try {
      const editorId = randomUUID();
      const customBody =
        "Custom notice for {{competition.name}}: {{transition.reason}} Sign in and open the competition's rubrics to fix this.";
      await client.query(
        `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, 'Content Editor', 'editor@example.test', now(), now())`,
        [editorId]
      );
      await client.query(
        `update message_template
         set body = $1, version = 3, updated_by_user_id = $2, updated_at = now()
         where key = 'competition.transition_blocked' and channel = 'email'`,
        [customBody, editorId]
      );

      await migrate(db, { migrationsFolder: folder });

      const result = await client.query<{
        body: string;
        variables: string[];
        version: number;
      }>(
        `select body, variables, version
         from message_template
         where key = 'competition.transition_blocked' and channel = 'email'`
      );
      expect(result.rows).toEqual([
        {
          body: customBody,
          variables: expect.arrayContaining(["transition.nextStep"]),
          version: 3,
        },
      ]);
    } finally {
      await client.close();
    }
  });
});
