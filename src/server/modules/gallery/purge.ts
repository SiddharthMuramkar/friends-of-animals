import {
  resolveWithdrawalEvent,
  consentEventFollows,
} from "../consent/withdrawal-event";
import { createHash } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import { recordAudit } from "../../audit/record";
import type { AppDb } from "../../db/app-db";
import {
  auditLog,
  consentEvent,
  fileDerivative,
  galleryItem,
  galleryPurge,
  type GalleryItemRow,
} from "../../db/schema";
import { uuidv7 } from "../../ids";
import { emit } from "../../outbox/emit";
import type { Delivery, OutboxDeps } from "../../outbox/handlers";
import { parsePdfPageKind } from "../files/domain/derivatives";
import { readSetting } from "../settings/read";
import { retireGalleryItem } from "./curation";
import {
  galleryMediaPath,
  galleryPath,
  galleryPdfPagePath,
  galleryThumbnailPath,
  galleryVideoPath,
  galleryVideoPosterPath,
} from "./read";
const minute = 60_000;
const actor = { kind: "system", process: "worker" } as const;
export async function requestGalleryPurge(
  ctx: Pick<OutboxDeps, "db" | "clock">,
  itemId: string,
  requestedAt: Date,
  consentEventId?: string
) {
  // One durable purge per item and withdrawal, even when the consumer
  // is delivered twice while the public item stays published (credit only).
  const id = consentEventId
    ? uuidv7(requestedAt, () =>
        createHash("sha256")
          .update(`gallery-purge:${itemId}:${consentEventId}`)
          .digest()
      )
    : uuidv7(ctx.clock.now());
  const duration = await readSetting(ctx.db, "gallery.withdrawalPurgeMinutes");
  const [inserted] = await ctx.db
    .insert(galleryPurge)
    .values({
      id,
      itemId,
      status: "pending",
      requestedAt,
      deadlineAt: new Date(requestedAt.getTime() + duration * minute),
    })
    .onConflictDoNothing()
    .returning({ id: galleryPurge.id });
  if (!inserted) return;
  await emit(ctx.db, ctx.clock, {
    type: "gallery.purge_requested",
    aggregate: { type: "gallery_purge", id },
    payload: { purgeId: id },
  });
}
async function curatedAfterWithdrawal(
  db: AppDb,
  item: GalleryItemRow,
  withdrawnAt: Date
) {
  if (item.publishedAt && item.publishedAt > withdrawnAt) return true;
  if (item.status !== "draft" || item.updatedAt <= withdrawnAt) return false;

  // Re-picking reuses the row. Only a fresh pick or restore is new curation.
  const [curation] = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "gallery_item"),
        eq(auditLog.entityId, item.id),
        inArray(auditLog.action, ["gallery.picked", "gallery.restored"]),
        gt(auditLog.occurredAt, withdrawnAt)
      )
    )
    .limit(1);
  return curation !== undefined;
}

/** Apply only the withdrawal that follows the grant on which this item was
 * curated. Re-granting consent alone never resurrects the old item. */
export async function withdrawGalleryConsent(
  deps: OutboxDeps,
  delivery: Delivery<"consent.withdrawn">
) {
  const { payload } = delivery;
  const competitionId = payload.competitionId;
  if (
    !competitionId ||
    ![
      "participation",
      "public_display",
      "display_school",
      "display_city",
    ].includes(payload.purpose)
  )
    return;
  const isParticipation = payload.purpose === "participation";
  if (!isParticipation && payload.documentId === null) return;
  await deps.db.transaction(async (tx) => {
    const withdrawal = await resolveWithdrawalEvent(tx, payload);
    if (!withdrawal) return;
    const items = await tx
      .select({ item: galleryItem, grant: consentEvent })
      .from(galleryItem)
      .innerJoin(consentEvent, eq(galleryItem.consentEventId, consentEvent.id))
      .where(
        and(
          eq(consentEvent.subjectType, payload.subjectType),
          eq(consentEvent.subjectId, payload.subjectId),
          eq(consentEvent.competitionId, competitionId),
          isParticipation
            ? undefined
            : eq(consentEvent.documentId, payload.documentId!),
          inArray(galleryItem.status, ["published", "draft", "hidden"])
        )
      )
      .for("update", { of: galleryItem });
    for (const { item, grant } of items) {
      if (!consentEventFollows(withdrawal, grant)) continue;
      if (
        isParticipation &&
        (await curatedAfterWithdrawal(tx, item, withdrawal.occurredAt))
      )
        continue;
      if (payload.purpose === "public_display" || isParticipation)
        await retireGalleryItem(
          { ...deps, db: tx, actor },
          item,
          "unpublished",
          "consent_withdrawn",
          null,
          withdrawal.occurredAt
        );
      else if (item.status === "published")
        await requestGalleryPurge(
          { ...deps, db: tx },
          item.id,
          withdrawal.occurredAt,
          withdrawal.id
        );
    }
  });
}
async function purgePathsForItem(db: AppDb, itemId: string): Promise<string[]> {
  const [item] = await db
    .select({
      mediaKind: galleryItem.mediaKind,
      fileId: galleryItem.fileId,
    })
    .from(galleryItem)
    .where(eq(galleryItem.id, itemId))
    .limit(1);

  const reportPaths = [
    `${galleryPath(itemId)}/report`,
    `/gallery-report/${itemId}`,
  ];
  const basePaths = ["/", "/gallery", galleryPath(itemId)];

  if (!item) {
    // Erasure deletes gallery_item before the purge worker runs; purge every
    // media route variant defensively (serving routes are also no-store).
    return [
      ...basePaths,
      galleryMediaPath(itemId),
      galleryThumbnailPath(itemId),
      galleryVideoPath(itemId),
      galleryVideoPosterPath(itemId),
      galleryPdfPagePath(itemId, 1),
      ...reportPaths,
    ];
  }

  switch (item.mediaKind) {
    case "image":
      return [
        ...basePaths,
        galleryMediaPath(itemId),
        galleryThumbnailPath(itemId),
        ...reportPaths,
      ];
    case "video":
      return [
        ...basePaths,
        galleryMediaPath(itemId),
        galleryVideoPath(itemId),
        galleryVideoPosterPath(itemId),
        ...reportPaths,
      ];
    case "essay_pdf": {
      const pageNumbers: number[] = [];
      if (item.fileId) {
        const derivatives = await db
          .select({ kind: fileDerivative.kind })
          .from(fileDerivative)
          .where(eq(fileDerivative.fileAssetId, item.fileId));
        for (const d of derivatives) {
          const page = parsePdfPageKind(d.kind);
          if (page !== null) pageNumbers.push(page);
        }
        pageNumbers.sort((a, b) => a - b);
      }
      const pages =
        pageNumbers.length > 0
          ? pageNumbers.map((page) => galleryPdfPagePath(itemId, page))
          : [galleryPdfPagePath(itemId, 1)];
      return [...basePaths, galleryMediaPath(itemId), ...pages, ...reportPaths];
    }
    case "typed_essay":
      return [...basePaths, ...reportPaths];
  }
}

/** The durable row and its deadline survive item deletion and worker restarts.
 * A failed remote purge never rolls back unpublication. No cache is used
 * on serving routes, so even a provider outage cannot expose the artwork. */
export async function runGalleryPurge(deps: OutboxDeps, purgeId: string) {
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(galleryPurge)
      .where(eq(galleryPurge.id, purgeId))
      .for("update");
    if (!row || row.status !== "pending") return;
    const now = deps.clock.now();
    const audit = async (action: string) =>
      recordAudit(
        tx,
        { ...deps, actor },
        {
          action,
          entity: { type: "gallery_purge", id: row.id },
          before: null,
          after: {
            itemId: row.itemId,
            deadlineAt: row.deadlineAt.toISOString(),
          },
          actorRole: null,
        }
      );
    const overdue = now >= row.deadlineAt;
    if (overdue && !row.overdueAlerted) {
      await audit("gallery.purge_overdue");
      await emit(tx, deps.clock, {
        type: "gallery.purge_overdue",
        aggregate: { type: "gallery_purge", id: row.id },
        payload: { purgeId: row.id },
      });
    }
    const paths = await purgePathsForItem(tx, row.itemId);
    try {
      await deps.cdn.purge(paths);
      await tx
        .update(galleryPurge)
        .set({
          status: "completed",
          attempts: row.attempts + 1,
          completedAt: deps.clock.now(),
          overdueAlerted: row.overdueAlerted || overdue,
        })
        .where(eq(galleryPurge.id, row.id));
    } catch {
      const hardDeadline = +row.requestedAt + 24 * 60 * minute;
      const exhausted = +now >= hardDeadline;
      await tx
        .update(galleryPurge)
        .set({
          status: exhausted ? "failed" : "pending",
          attempts: row.attempts + 1,
          overdueAlerted: row.overdueAlerted || overdue,
        })
        .where(eq(galleryPurge.id, row.id));
      if (exhausted) {
        await audit("gallery.purge_failed");
        await emit(tx, deps.clock, {
          type: "gallery.purge_failed",
          aggregate: { type: "gallery_purge", id: row.id },
          payload: { purgeId: row.id },
        });
        return;
      }
      const next = overdue
        ? Math.min(+now + 10 * minute, hardDeadline)
        : Math.min(
            +now + Math.min(2 ** row.attempts, 10) * minute,
            +row.deadlineAt
          );
      await emit(
        tx,
        deps.clock,
        {
          type: "gallery.purge_requested",
          aggregate: { type: "gallery_purge", id: row.id },
          payload: { purgeId: row.id },
        },
        { availableAt: new Date(next) }
      );
    }
  });
}
