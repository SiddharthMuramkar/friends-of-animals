import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import journal from "../../../../drizzle/meta/_journal.json" with { type: "json" };

const folder = fileURLToPath(new URL("../../../../drizzle", import.meta.url));
const migrationTag = "0186_prize_fulfillment_tracking";

describe("0186_prize_fulfillment_tracking migration", () => {
  it("backfills pending for prized rows, not_applicable for unprized rows, and keeps frozen snapshot fields immutable", async () => {
    const at = journal.entries.findIndex(({ tag }) => tag === migrationTag);
    expect(at).toBeGreaterThanOrEqual(0);
    const prior = await mkdtemp(join(tmpdir(), "foa-prize-tracking-baseline-"));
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

      const staffUserId = randomUUID();
      const competitionId = randomUUID();
      const ageGroupId = randomUUID();
      const entry1Id = randomUUID();
      const entry2Id = randomUUID();
      const entry3Id = randomUUID();
      const roundId = randomUUID();
      const releaseId = randomUUID();

      await client.query(
        `insert into "user" (id, name, email, created_at, updated_at)
         values ($1, 'Synthetic staff', 'prize-migration@example.test', now(), now())`,
        [staffUserId]
      );
      await client.query(
        `insert into competition (id, code, slug, name, status, published_at, created_at, updated_at)
         values ($1, 'PRZ27', 'prize-migration-competition', 'Prize migration', 'foa_judging', now(), now(), now())`,
        [competitionId]
      );
      await client.query(
        `insert into competition_age_group (id, competition_id, label, min_age, max_age, position)
         values ($1, $2, 'Junior', 8, 12, 0)`,
        [ageGroupId, competitionId]
      );
      for (const [idx, entId, suffix] of [
        [1, entry1Id, "23456A"],
        [2, entry2Id, "23456B"],
        [3, entry3Id, "23456C"],
      ] as const) {
        const participantUserId = randomUUID();
        const profileId = randomUUID();
        const regId = randomUUID();
        await client.query(
          `insert into "user" (id, name, email, created_at, updated_at)
           values ($1, $2, $3, now(), now())`,
          [
            participantUserId,
            `Synthetic winner ${idx}`,
            `prize-migration-${idx}@example.test`,
          ]
        );
        await client.query(
          `insert into participant_profile (
             id, owner_kind, owner_user_id, participant_code, full_name, dob_ciphertext, identity_hash,
             created_by, created_at, updated_at
           ) values (
             $1, 'self', $2, $3, $4, 'cipher', $5,
             $2, now(), now()
           )`,
          [
            profileId,
            participantUserId,
            `FOA-P-234567${idx}A`,
            `Synthetic winner ${idx}`,
            `hash-prize-migration-${idx}`,
          ]
        );
        await client.query(
          `insert into registration (
             id, competition_id, participant_profile_id, age_group_id, route,
             status, registration_number, created_at, updated_at
           ) values (
             $1, $2, $3, $4, 'individual', 'confirmed', $5, now(), now()
           )`,
          [regId, competitionId, profileId, ageGroupId, `PRZ27-R-${suffix}`]
        );
        await client.query(
          `insert into entry (
             id, competition_id, registration_id, participant_profile_id, discipline,
             code, title, description, status, submitted_at, created_by_user_id, created_at, updated_at
           ) values (
             $1, $2, $3, $4, 'drawing', $5, 'Synthetic work', 'Synthetic description',
             'submitted', now(), $6, now(), now()
           )`,
          [
            entId,
            competitionId,
            regId,
            profileId,
            `PRZ27-E-${suffix}`,
            participantUserId,
          ]
        );
      }
      await client.query(
        `insert into judging_round (
           id, competition_id, name, name_key, status, locked_at,
           tie_break_rule, created_at, updated_at
         ) values (
           $1, $2, 'Final', 'final', 'locked', now(), 'highest_median', now(), now()
         )`,
        [roundId, competitionId]
      );
      await client.query(
        `insert into result_release (
           id, competition_id, source_round_id, status, prepared_by_user_id,
           prepared_at, publish_at, content_hash, delivery_note
         ) values (
           $1, $2, $3, 'pending_approval', $4,
           now(), now() + interval '1 day', 'hash-pre-0186',
           'FOA will coordinate prize dispatch.'
         )`,
        [releaseId, competitionId, roundId, staffUserId]
      );
      await client.query(
        `insert into result_award (
           release_id, entry_id, discipline, category_id, category_label,
           outcome, award_position, award_band, prize, suitable_for_auction
         ) values
           ($1, $2, 'drawing', $5, 'Junior', 'winner', 1, 'first', 'FOA trophy', false),
           ($1, $3, 'drawing', $5, 'Junior', 'finalist', null, null, null, false),
           ($1, $4, 'drawing', $5, 'Junior', 'special_mention', null, null, '   ', false)`,
        [releaseId, entry1Id, entry2Id, entry3Id, ageGroupId]
      );

      await migrate(db, { migrationsFolder: folder });

      const backfilled = await client.query<{
        entry_id: string;
        prize_status: string;
        prize_dispatched_at: Date | null;
        prize_delivered_at: Date | null;
        prize_tracking_reference: string | null;
        prize_fulfillment_note: string | null;
        prize_updated_by_user_id: string | null;
      }>(
        `select entry_id, prize_status, prize_dispatched_at, prize_delivered_at,
                prize_tracking_reference, prize_fulfillment_note, prize_updated_by_user_id
         from result_award where release_id = $1`,
        [releaseId]
      );
      const byEntry = new Map(
        backfilled.rows.map((row) => [row.entry_id, row])
      );
      expect(byEntry.get(entry1Id)).toEqual({
        entry_id: entry1Id,
        prize_status: "pending",
        prize_dispatched_at: null,
        prize_delivered_at: null,
        prize_tracking_reference: null,
        prize_fulfillment_note: null,
        prize_updated_by_user_id: null,
      });
      expect(byEntry.get(entry2Id)?.prize_status).toBe("not_applicable");
      expect(byEntry.get(entry3Id)?.prize_status).toBe("not_applicable");

      // Snapshot columns remain strictly immutable.
      await expect(
        client.query(
          `update result_award set prize = 'Tampered' where release_id = $1 and entry_id = $2`,
          [releaseId, entry1Id]
        )
      ).rejects.toThrow(/Release awards are immutable/);

      // Fulfillment columns can be updated cleanly.
      await client.query(
        `update result_award
         set prize_status = 'dispatched',
             prize_tracking_reference = 'POST-12345',
             prize_dispatched_at = '2027-01-10T10:00:00Z',
             prize_updated_by_user_id = $3
         where release_id = $1 and entry_id = $2`,
        [releaseId, entry1Id, staffUserId]
      );
      const updated = await client.query<{
        prize_status: string;
        prize_tracking_reference: string | null;
        prize_updated_by_user_id: string | null;
      }>(
        `select prize_status, prize_tracking_reference, prize_updated_by_user_id
         from result_award where release_id = $1 and entry_id = $2`,
        [releaseId, entry1Id]
      );
      expect(updated.rows).toEqual([
        {
          prize_status: "dispatched",
          prize_tracking_reference: "POST-12345",
          prize_updated_by_user_id: staffUserId,
        },
      ]);
    } finally {
      await client.close();
      await rm(prior, { recursive: true, force: true });
    }
  });
});
