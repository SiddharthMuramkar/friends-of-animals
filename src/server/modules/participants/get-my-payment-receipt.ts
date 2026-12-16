// getMyPaymentReceipt({ registrationId }): the payment receipt for one
// individual registration, paid or free.
//
// Strict permissions: only the participant themselves (adult owner or
// linked teen login), a verified guardian with an active link to the
// child, or the recorded payer of a captured payment batch may view it.
// Anyone else (unrelated user, unverified or revoked non-payer guardian,
// school coordinator) gets `not_found`, identical to a missing or unpaid
// registration, so nothing about another person leaks. Visitors and
// system actors are refused with `forbidden`.
//
// Loads under plain Node: relative imports only, no "server-only".

import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import { authorize } from "../../access/can";
import {
  competition,
  competitionFee,
  offlinePayment,
  participantProfile,
  paymentBatch,
  paymentBatchItem,
  registration,
} from "../../db/schema";
import { invalidInput, type InvalidInput } from "../../input";
import type { GatewayName, Money } from "../../ports/payment-gateway";
import type { UseCaseContext } from "../../use-cases";
import type {
  PaymentBatchStatus,
  PaymentCaptureMethod,
} from "../payments/domain/batch-status";
import type { OfflinePaymentMethod } from "../payments/domain/offline-payment";
import type { RegistrationStatus } from "../registration/domain/registration-status";
import { visibleProfiles } from "./list-my-registrations";

export type GetMyPaymentReceiptInput = { registrationId: string };

type BaseReceipt = {
  registrationId: string;
  /** The viewer's own registration, or a child's they look after / paid for. */
  whose: "mine" | "child";
  participantName: string;
  participantCode: string;
  registrationNumber: string | null;
  status: RegistrationStatus;
  competition: { code: string; name: string; slug: string };
  registeredAt: Date;
};

export type IndividualPaymentReceipt =
  | (BaseReceipt & {
      kind: "paid";
      batchId: string;
      batchStatus: PaymentBatchStatus;
      amount: Money;
      gateway: GatewayName;
      captureMethod: PaymentCaptureMethod | null;
      gatewayPaymentId: string | null;
      offlineReference: string | null;
      offlineMethod: OfflinePaymentMethod | null;
      capturedAt: Date | null;
    })
  | (BaseReceipt & {
      kind: "free";
      amount: { amountMinor: 0n; currency: "INR" };
      confirmedAt: Date;
    });

export type GetMyPaymentReceiptResult =
  | { ok: true; receipt: IndividualPaymentReceipt }
  | InvalidInput
  | { ok: false; error: "not_found" };

const receiptInput = z.object({ registrationId: z.uuid() });

export async function getMyPaymentReceipt(
  ctx: UseCaseContext,
  input: GetMyPaymentReceiptInput
): Promise<GetMyPaymentReceiptResult> {
  await authorize(ctx, "registration.self.list");
  if (ctx.actor.kind !== "user") {
    throw new Error("getMyPaymentReceipt needs a signed-in user");
  }
  const parsed = receiptInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  const { registrationId } = parsed.data;
  const userId = ctx.actor.userId;

  const [row] = await ctx.db
    .select({
      registrationId: registration.id,
      profileId: registration.participantProfileId,
      participantName: participantProfile.fullName,
      participantCode: participantProfile.participantCode,
      registrationNumber: registration.registrationNumber,
      status: registration.status,
      registeredAt: registration.createdAt,
      updatedAt: registration.updatedAt,
      competitionCode: competition.code,
      competitionName: competition.name,
      competitionSlug: competition.slug,
      fee: competitionFee.amountMinor,
    })
    .from(registration)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, registration.participantProfileId)
    )
    .innerJoin(competition, eq(competition.id, registration.competitionId))
    .leftJoin(
      competitionFee,
      and(
        eq(competitionFee.competitionId, registration.competitionId),
        eq(competitionFee.route, "individual")
      )
    )
    .where(
      and(
        eq(registration.id, registrationId),
        eq(registration.route, "individual")
      )
    );
  if (!row) return { ok: false, error: "not_found" };

  const [batch] = await ctx.db
    .select({
      id: paymentBatch.id,
      status: paymentBatch.status,
      payerUserId: paymentBatch.payerUserId,
      amountMinor: paymentBatch.amountMinor,
      gateway: paymentBatch.gateway,
      captureMethod: paymentBatch.captureMethod,
      gatewayPaymentId: paymentBatch.gatewayPaymentId,
      capturedAt: paymentBatch.capturedAt,
      offlineReference: offlinePayment.reference,
      offlineMethod: offlinePayment.method,
    })
    .from(paymentBatchItem)
    .innerJoin(paymentBatch, eq(paymentBatch.id, paymentBatchItem.batchId))
    .leftJoin(offlinePayment, eq(offlinePayment.batchId, paymentBatch.id))
    .where(
      and(
        eq(paymentBatchItem.registrationId, registrationId),
        isNull(paymentBatchItem.releasedAt),
        eq(paymentBatch.status, "captured"),
        eq(paymentBatch.route, "individual")
      )
    )
    .orderBy(desc(paymentBatch.capturedAt), desc(paymentBatch.id))
    .limit(1);

  const visible = await visibleProfiles(ctx.db, userId);
  const access = visible.get(row.profileId);
  const isPayer = batch !== undefined && batch.payerUserId === userId;
  if (!access && !isPayer) return { ok: false, error: "not_found" };

  const base: BaseReceipt = {
    registrationId: row.registrationId,
    whose: access?.whose ?? "child",
    participantName: row.participantName,
    participantCode: row.participantCode ?? "",
    registrationNumber: row.registrationNumber,
    status: row.status,
    competition: {
      code: row.competitionCode,
      name: row.competitionName,
      slug: row.competitionSlug,
    },
    registeredAt: row.registeredAt,
  };

  if (batch) {
    return {
      ok: true,
      receipt: {
        ...base,
        kind: "paid",
        batchId: batch.id,
        batchStatus: batch.status,
        amount: { amountMinor: batch.amountMinor, currency: "INR" },
        gateway: batch.gateway,
        captureMethod: batch.captureMethod,
        gatewayPaymentId: batch.gatewayPaymentId,
        offlineReference: batch.offlineReference ?? null,
        offlineMethod: batch.offlineMethod ?? null,
        capturedAt: batch.capturedAt,
      },
    };
  }

  if (row.status === "confirmed" && (row.fee === 0n || row.fee === null)) {
    return {
      ok: true,
      receipt: {
        ...base,
        kind: "free",
        amount: { amountMinor: 0n, currency: "INR" },
        confirmedAt: row.updatedAt,
      },
    };
  }

  return { ok: false, error: "not_found" };
}
