import { and, eq, sql } from "drizzle-orm";

import type { AppDb } from "../db/app-db";
import { erasureRecord, outbox } from "../db/schema";
import { workOSRetentionDeletionPending } from "./workos-retention-guard";

/** Shared by link creation and deletion. Hold until the transaction commits. */
export async function lockWorkOSIdentity(tx: AppDb, providerUserId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(345, hashtext(${providerUserId}))`
  );
}

/** Reject a stale provider identity while its durable deletion is recorded. */
export async function approvedWorkOSDeletionRecorded(
  db: AppDb,
  providerUserId: string
) {
  const [pending] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        eq(outbox.eventType, "identity.workos_erasure_approved"),
        sql`${outbox.payload}->>'providerUserId' = ${providerUserId}`
      )
    )
    .limit(1);
  return pending !== undefined;
}

/** Includes a scheduled deletion that could have reached WorkOS. */
export async function workosDeletionRecorded(
  db: AppDb,
  providerUserId: string
) {
  return (
    (await approvedWorkOSDeletionRecorded(db, providerUserId)) ||
    (await workOSRetentionDeletionPending(db, providerUserId))
  );
}

/** A legal/financial record kept after erasure is no longer a login account. */
export async function erasedAccountIsRetained(db: AppDb, userId: string) {
  const [record] = await db
    .select({ id: erasureRecord.id })
    .from(erasureRecord)
    .where(
      and(
        sql`${userId}::uuid = any(${erasureRecord.userIds})`,
        sql`${erasureRecord.categories} @> '[{"key":"sign_in","action":"delete"}]'::jsonb`
      )
    )
    .limit(1);
  return record !== undefined;
}
