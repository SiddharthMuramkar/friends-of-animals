import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { authorize } from "../../access/can";
import { recordAudit } from "../../audit/record";
import { resultAward, resultRelease, user } from "../../db/schema";
import { invalidInput } from "../../input";
import type { UseCaseContext } from "../../use-cases";
import { competitionScope } from "../judging/rounds";
import {
  PRIZE_FULFILLMENT_NOTE_MAX,
  PRIZE_FULFILLMENT_STATUSES,
  PRIZE_TRACKING_REFERENCE_MAX,
  transitionPrizeFulfillment,
  type PrizeFulfillmentStatus,
} from "./domain/prize-fulfillment";

function hasControlChars(value: string, allowMultiline: boolean): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowMultiline && (code === 0x09 || code === 0x0a || code === 0x0d)) {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const updatePrizeFulfillmentInput = z.object({
  competitionId: z.uuid(),
  releaseId: z.uuid(),
  entryId: z.uuid(),
  prizeStatus: z.enum(PRIZE_FULFILLMENT_STATUSES),
  trackingReference: z
    .string()
    .trim()
    .max(PRIZE_TRACKING_REFERENCE_MAX)
    .refine((value) => !hasControlChars(value, false))
    .nullable()
    .optional(),
  fulfillmentNote: z
    .string()
    .trim()
    .max(PRIZE_FULFILLMENT_NOTE_MAX)
    .refine((value) => !hasControlChars(value, true))
    .nullable()
    .optional(),
});

export type UpdateAwardPrizeFulfillmentInput = z.input<
  typeof updatePrizeFulfillmentInput
>;

const notFound = { ok: false, error: "not_found" } as const;

function normalizeOptionalText(
  incoming: string | null | undefined,
  current: string | null
): string | null {
  if (incoming === undefined) return current;
  if (incoming === null || incoming === "") return null;
  return incoming;
}

function fulfillmentAuditSnapshot(values: {
  competitionId: string;
  releaseId: string;
  entryId: string;
  prizeStatus: PrizeFulfillmentStatus;
  prizeDispatchedAt: Date | null;
  prizeDeliveredAt: Date | null;
  prizeTrackingReference: string | null;
  prizeFulfillmentNote: string | null;
}) {
  return {
    competitionId: values.competitionId,
    releaseId: values.releaseId,
    entryId: values.entryId,
    prizeStatus: values.prizeStatus,
    prizeDispatchedAt: values.prizeDispatchedAt?.toISOString() ?? null,
    prizeDeliveredAt: values.prizeDeliveredAt?.toISOString() ?? null,
    hasTrackingReference: values.prizeTrackingReference !== null,
    hasNote: values.prizeFulfillmentNote !== null,
  };
}

export async function updateAwardPrizeFulfillment(
  ctx: UseCaseContext,
  input: UpdateAwardPrizeFulfillmentInput
) {
  await authorize(
    ctx,
    "results.update_prize_fulfillment",
    competitionScope(input.competitionId)
  );
  const parsed = updatePrizeFulfillmentInput.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error);
  if (ctx.actor.kind !== "user") {
    throw new Error("A staff member must update prize fulfillment");
  }
  const actorId = ctx.actor.userId;
  const {
    competitionId,
    releaseId,
    entryId,
    prizeStatus,
    trackingReference,
    fulfillmentNote,
  } = parsed.data;

  return ctx.db.transaction(async (tx) => {
    const [release] = await tx
      .select({ id: resultRelease.id, status: resultRelease.status })
      .from(resultRelease)
      .where(
        and(
          eq(resultRelease.id, releaseId),
          eq(resultRelease.competitionId, competitionId)
        )
      )
      .for("share");

    const [award] = release
      ? await tx
          .select({
            releaseId: resultAward.releaseId,
            entryId: resultAward.entryId,
            prizeStatus: resultAward.prizeStatus,
            prizeTrackingReference: resultAward.prizeTrackingReference,
            prizeFulfillmentNote: resultAward.prizeFulfillmentNote,
            prizeDispatchedAt: resultAward.prizeDispatchedAt,
            prizeDeliveredAt: resultAward.prizeDeliveredAt,
          })
          .from(resultAward)
          .where(
            and(
              eq(resultAward.releaseId, releaseId),
              eq(resultAward.entryId, entryId)
            )
          )
          .for("update")
      : [];

    const local = { ...ctx, db: tx };
    await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, actorId))
      .for("no key update");
    const { role } = await authorize(
      local,
      "results.update_prize_fulfillment",
      competitionScope(competitionId)
    );

    if (!release || !award) return notFound;
    if (release.status !== "published") {
      return { ok: false, error: "release_not_published" } as const;
    }

    const now = ctx.clock.now();
    const { prizeDispatchedAt, prizeDeliveredAt } = transitionPrizeFulfillment(
      {
        prizeDispatchedAt: award.prizeDispatchedAt,
        prizeDeliveredAt: award.prizeDeliveredAt,
      },
      prizeStatus,
      now
    );
    const nextTrackingReference = normalizeOptionalText(
      trackingReference,
      award.prizeTrackingReference
    );
    const nextFulfillmentNote = normalizeOptionalText(
      fulfillmentNote,
      award.prizeFulfillmentNote
    );

    await tx
      .update(resultAward)
      .set({
        prizeStatus,
        prizeTrackingReference: nextTrackingReference,
        prizeFulfillmentNote: nextFulfillmentNote,
        prizeDispatchedAt,
        prizeDeliveredAt,
        prizeUpdatedByUserId: actorId,
      })
      .where(
        and(
          eq(resultAward.releaseId, releaseId),
          eq(resultAward.entryId, entryId)
        )
      );

    await recordAudit(tx, local, {
      action: "result_award.prize_fulfillment_updated",
      entity: { type: "result_award", id: `${releaseId}:${entryId}` },
      before: fulfillmentAuditSnapshot({
        competitionId,
        releaseId,
        entryId,
        prizeStatus: award.prizeStatus,
        prizeDispatchedAt: award.prizeDispatchedAt,
        prizeDeliveredAt: award.prizeDeliveredAt,
        prizeTrackingReference: award.prizeTrackingReference,
        prizeFulfillmentNote: award.prizeFulfillmentNote,
      }),
      after: fulfillmentAuditSnapshot({
        competitionId,
        releaseId,
        entryId,
        prizeStatus,
        prizeDispatchedAt,
        prizeDeliveredAt,
        prizeTrackingReference: nextTrackingReference,
        prizeFulfillmentNote: nextFulfillmentNote,
      }),
      actorRole: role,
    });

    return {
      ok: true,
      award: {
        releaseId,
        entryId,
        prizeStatus,
        prizeTrackingReference: nextTrackingReference,
        prizeFulfillmentNote: nextFulfillmentNote,
        prizeDispatchedAt,
        prizeDeliveredAt,
        prizeUpdatedByUserId: actorId,
      },
    } as const;
  });
}
