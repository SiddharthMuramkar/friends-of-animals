// The payment batch rows the payment use cases share (#77): which
// registrations are waiting to be paid, the batch that holds them, and the
// moves that let a batch's registrations go. Not use cases: callers have
// authorised their actor and pass their transaction.
//
// Loads under plain Node (the seed script): relative imports only, no
// "server-only".

import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";

import type { Role } from "../../access/domain/roles";
import type { Actor } from "../../actor";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import {
  paymentBatch,
  paymentBatchItem,
  institutionRegistration,
  registration,
  type PaymentBatchRow,
} from "../../db/schema";
import type { Clock } from "../../ports/clock";
import { lockRegistrationsForPayment } from "../consent/participation-gate";
import { participationWithdrawn } from "../consent/participation-withdrawal";
import {
  nextPaymentBatchStatus,
  type PaymentBatchEvent,
} from "./domain/batch-status";

type AuditContext = { clock: Clock; actor: Actor };

/**
 * The registrations of an institution registration that still wait for
 * their fee: enrolled, not yet confirmed, in id order. One held by a batch
 * whose payment is in review (#79) waits for staff instead, so nobody pays
 * for it twice.
 */
export async function payableRegistrations(
  db: AppDb,
  institutionRegistrationId: string,
  { excludeWithdrawn = false }: { excludeWithdrawn?: boolean } = {}
): Promise<string[]> {
  const rows = await db
    .select({ id: registration.id })
    .from(registration)
    .where(
      and(
        eq(registration.institutionRegistrationId, institutionRegistrationId),
        eq(registration.status, "enrolled"),
        excludeWithdrawn
          ? sql`NOT ${participationWithdrawn(registration.participantProfileId, registration.competitionId)}`
          : undefined,
        notExists(heldInReview(db, registration.id))
      )
    )
    .orderBy(asc(registration.id));
  return rows.map((row) => row.id);
}

/** A batch in review holding the registration `registrationId` names. */
export function heldInReview(
  db: AppDb,
  registrationId: typeof registration.id | string
) {
  return db
    .select({ batchId: paymentBatchItem.batchId })
    .from(paymentBatchItem)
    .innerJoin(paymentBatch, eq(paymentBatch.id, paymentBatchItem.batchId))
    .where(
      and(
        eq(paymentBatchItem.registrationId, registrationId),
        isNull(paymentBatchItem.releasedAt),
        eq(paymentBatch.status, "needs_review")
      )
    );
}

/**
 * The institution registration's batch that is still waiting for its
 * order or its payment, if any: there is at most one, since a new batch
 * replaces the old one.
 */
export async function openBatchOf(
  db: AppDb,
  institutionRegistrationId: string
): Promise<PaymentBatchRow | null> {
  const [row] = await db
    .select()
    .from(paymentBatch)
    .where(
      and(
        eq(paymentBatch.institutionRegistrationId, institutionRegistrationId),
        inArray(paymentBatch.status, ["created", "order_created"])
      )
    )
    .orderBy(asc(paymentBatch.createdAt))
    .for("update");
  return row ?? null;
}

/** The batch, locked until the transaction ends; null if there is none. */
export async function lockBatch(
  db: AppDb,
  batchId: string
): Promise<PaymentBatchRow | null> {
  const [row] = await db
    .select()
    .from(paymentBatch)
    .where(eq(paymentBatch.id, batchId))
    .for("update");
  return row ?? null;
}

/**
 * Lock an individual batch's participation pins and registrations before
 * the batch itself, in the same order as the individual payment planner.
 * Include released items so review can take them back in that order too.
 */
export async function lockBatchAndParticipation(tx: AppDb, batchId: string) {
  const [schoolBatch] = await tx
    .select({ registrationId: paymentBatch.institutionRegistrationId })
    .from(paymentBatch)
    .where(
      and(eq(paymentBatch.id, batchId), eq(paymentBatch.route, "institution"))
    );
  if (schoolBatch?.registrationId) {
    // Match the school payment planner before locking the payment batch.
    await tx
      .select({ id: institutionRegistration.id })
      .from(institutionRegistration)
      .where(eq(institutionRegistration.id, schoolBatch.registrationId))
      .for("no key update");
  }
  const items = await tx
    .select({ id: paymentBatchItem.registrationId })
    .from(paymentBatchItem)
    .innerJoin(paymentBatch, eq(paymentBatch.id, paymentBatchItem.batchId))
    .where(
      and(eq(paymentBatch.id, batchId), eq(paymentBatch.route, "individual"))
    );
  if (items.length > 0) {
    await lockRegistrationsForPayment(
      tx,
      items.map((item) => item.id)
    );
  }
  return lockBatch(tx, batchId);
}

/** The registrations a batch holds now, with what each was charged. */
export async function heldItems(
  db: AppDb,
  batchId: string
): Promise<{ registrationId: string; amountMinor: bigint }[]> {
  return db
    .select({
      registrationId: paymentBatchItem.registrationId,
      amountMinor: paymentBatchItem.amountMinor,
    })
    .from(paymentBatchItem)
    .where(
      and(
        eq(paymentBatchItem.batchId, batchId),
        isNull(paymentBatchItem.releasedAt)
      )
    )
    .orderBy(asc(paymentBatchItem.registrationId));
}

/**
 * Ends a batch that was never paid: replaced by a newer one (`superseded`)
 * or refused by the gateway (`order_refused`). Its registrations are let
 * go, so another batch may hold them. Returns false, changing nothing, if
 * the machine forbids the move.
 */
export async function endUnpaidBatch(
  tx: AppDb,
  ctx: AuditContext,
  batch: PaymentBatchRow,
  event: Extract<PaymentBatchEvent, "superseded" | "order_refused">,
  actorRole: Role | null
): Promise<boolean> {
  const move = nextPaymentBatchStatus(batch.status, event);
  if (!move.ok) return false;
  const now = ctx.clock.now();
  await tx
    .update(paymentBatch)
    .set({ status: move.to, updatedAt: now })
    .where(eq(paymentBatch.id, batch.id));
  await tx
    .update(paymentBatchItem)
    .set({ releasedAt: now })
    .where(
      and(
        eq(paymentBatchItem.batchId, batch.id),
        isNull(paymentBatchItem.releasedAt)
      )
    );
  await recordAudit(tx, ctx, {
    action:
      event === "superseded"
        ? "payment.batch_cancelled"
        : "payment.order_refused",
    entity: { type: "payment_batch", id: batch.id },
    before: { status: batch.status },
    after: { status: move.to },
    actorRole,
  });
  return true;
}
