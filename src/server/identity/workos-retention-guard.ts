import { and, eq, isNotNull, sql } from "drizzle-orm";

import type { BlindIndex } from "../crypto/blind-index";
import type { AppDb } from "../db/app-db";
import { workosRetentionControl, workosRetentionGuard } from "../db/schema";

// Magic Auth codes last ten minutes. This also covers bounded provider I/O
// and the deployed app invocation deadline if an authentication is interrupted.
const AUTH_HOLD_MS = 15 * 60_000;

export function workOSRetentionEmailHash(
  blindIndex: BlindIndex,
  email: string
) {
  return blindIndex.of("workos_retention_guard.email", email);
}

export function workOSRetentionKeyProof(blindIndex: BlindIndex) {
  return blindIndex.of(
    "workos_retention_control.key",
    "foa/workos-retention/v1"
  );
}

export async function lockWorkOSRetentionEmail(tx: AppDb, emailHash: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(347, hashtext(${emailHash}))`
  );
}

export async function workOSRetentionControlFor(
  db: AppDb,
  blindIndex: BlindIndex
) {
  const [control] = await db.select().from(workosRetentionControl);
  return control?.keyProof === workOSRetentionKeyProof(blindIndex)
    ? control
    : null;
}

/**
 * Check the shared key proof before contacting WorkOS. If the address is
 * known, also hold it against cleanup. OAuth learns it only on exchange.
 */
export async function reserveWorkOSAuthentication(
  db: AppDb,
  blindIndex: BlindIndex,
  email: string | undefined,
  now: Date,
  providerUserId?: string
): Promise<"reserved" | "cleanup_pending" | "configuration_changed"> {
  return db.transaction(async (tx) => {
    const control = await workOSRetentionControlFor(tx, blindIndex);
    if (!control) {
      await tx
        .insert(workosRetentionControl)
        .values({ keyProof: workOSRetentionKeyProof(blindIndex) })
        .onConflictDoNothing();
      if (!(await workOSRetentionControlFor(tx, blindIndex)))
        return "configuration_changed";
    }
    if (email === undefined) return "reserved";
    const emailHash = workOSRetentionEmailHash(blindIndex, email);
    await lockWorkOSRetentionEmail(tx, emailHash);
    const [row] = await tx
      .select()
      .from(workosRetentionGuard)
      .where(eq(workosRetentionGuard.emailHash, emailHash));
    if (
      row?.providerUserId ||
      (providerUserId !== undefined &&
        (await workOSRetentionDeletionPending(tx, providerUserId)))
    )
      return "cleanup_pending";
    const authUntil = new Date(now.getTime() + AUTH_HOLD_MS);
    await tx
      .insert(workosRetentionGuard)
      .values({ emailHash, authUntil })
      .onConflictDoUpdate({
        target: workosRetentionGuard.emailHash,
        set: {
          authUntil: sql`greatest(${workosRetentionGuard.authUntil}, ${authUntil.toISOString()}::timestamptz)`,
        },
      });
    return "reserved";
  });
}

export async function workOSRetentionDeletionPending(
  db: AppDb,
  providerUserId?: string
) {
  const [row] = await db
    .select({ claimed: workosRetentionGuard.claimToken })
    .from(workosRetentionGuard)
    .where(
      and(
        isNotNull(workosRetentionGuard.providerUserId),
        providerUserId === undefined
          ? undefined
          : eq(workosRetentionGuard.providerUserId, providerUserId)
      )
    )
    .limit(1);
  return row !== undefined;
}
