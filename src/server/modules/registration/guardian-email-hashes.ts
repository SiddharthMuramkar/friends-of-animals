// Fills participant_profile.guardian_email_hash (#408) for profiles saved
// before migration 0180 added it. The index is keyed with FIELD_HMAC_KEY,
// which only the app holds, so SQL can't compute it: this decrypts each
// guardian email and indexes it as studentColumns does for new profiles.
// Safe to rerun: it touches only rows still without an index.
// `pnpm registration:backfill-guardian-email-hashes` runs it.
//
// Loads under plain Node (scripts): relative imports only.

import { and, asc, count, eq, gt, isNotNull, isNull } from "drizzle-orm";

import type { BlindIndex } from "../../crypto/blind-index";
import type { FieldCipher } from "../../crypto/field-cipher";
import type { AppDb } from "../../db/app-db";
import { participantProfile } from "../../db/schema";
import { guardianEmailHash, PROFILE_PURPOSE } from "./student-profile";

const BATCH = 500;

const unindexedSchoolGuardian = and(
  eq(participantProfile.ownerKind, "institution"),
  isNull(participantProfile.guardianEmailHash),
  isNotNull(participantProfile.guardianEmailCiphertext)
);

export async function countUnindexedSchoolGuardians(
  db: AppDb
): Promise<number> {
  const [row] = await db
    .select({ profiles: count() })
    .from(participantProfile)
    .where(unindexedSchoolGuardian);
  return row?.profiles ?? 0;
}

export async function backfillGuardianEmailHashes(
  deps: { db: AppDb; cipher: FieldCipher; blindIndex: BlindIndex },
  { batch = BATCH }: { batch?: number } = {}
): Promise<{ indexed: number }> {
  let indexed = 0;
  let after: string | undefined;
  for (;;) {
    const page = await deps.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: participantProfile.id,
          email: participantProfile.guardianEmailCiphertext,
        })
        .from(participantProfile)
        .where(
          and(
            unindexedSchoolGuardian,
            after === undefined ? undefined : gt(participantProfile.id, after)
          )
        )
        .orderBy(asc(participantProfile.id))
        .limit(batch)
        .for("update");
      for (const { id, email } of rows) {
        const address = deps.cipher.decrypt(
          PROFILE_PURPOSE.guardianEmail,
          email!
        );
        await tx
          .update(participantProfile)
          .set({
            guardianEmailHash: guardianEmailHash(deps.blindIndex, address),
          })
          .where(eq(participantProfile.id, id));
      }
      return rows;
    });
    indexed += page.length;
    if (page.length < batch) return { indexed };
    after = page.at(-1)!.id;
  }
}
