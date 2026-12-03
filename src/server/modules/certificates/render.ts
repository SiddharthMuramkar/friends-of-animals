import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { productionSiteOrigin } from "@/lib/canonical-site";
import { authorize } from "../../access/can";
import type { Actor } from "../../actor";
import type { AppDb } from "../../db/app-db";
import {
  certificate,
  certificateReadyNotice,
  competition,
  fileAsset,
} from "../../db/schema";
import { emit } from "../../outbox/emit";
import type { OutboxDeps } from "../../outbox/handlers";
import { DeferredDelivery } from "../../outbox/retry-policy";
import { PdfRenderError, unconfiguredPdfRenderer } from "../../ports/pdf";
import { unconfiguredStorage } from "../../ports/storage";
import { lockSubject } from "../privacy/requests/submit";
import { allocateCertificateOutput } from "./artifacts";
import { certificateDocument, readCertificateSignatory } from "./document";
import { afterRenderFailure } from "./domain/status";
import { readyCertificateRecipients } from "./messages";

export type RenderContext = Pick<
  OutboxDeps,
  "appEnv" | "db" | "clock" | "files" | "auth" | "pdf" | "cipher"
> & {
  actor: Actor;
  storage: Pick<OutboxDeps["storage"], "write"> &
    Partial<Pick<OutboxDeps["storage"], "delete">>;
};

const READINESS_RETRY_MS = 6 * 60 * 60 * 1000;
const CHANGED_SIGNATORY_RETRY_MS = 60 * 1000;

/** Lock in the same order for planning and committing, never during I/O. */
async function pendingCertificate(tx: AppDb, id: string) {
  const [hint] = await tx
    .select({
      competitionId: certificate.competitionId,
      participantProfileId: certificate.participantProfileId,
      recipientUserId: certificate.recipientUserId,
    })
    .from(certificate)
    .where(eq(certificate.id, id));
  if (hint?.recipientUserId) await lockSubject(tx, hint.recipientUserId);
  if (hint?.participantProfileId)
    await lockSubject(tx, hint.participantProfileId);
  if (hint?.competitionId)
    await tx
      .select({ id: competition.id })
      .from(competition)
      .where(eq(competition.id, hint.competitionId))
      .for("update");
  const [row] = await tx
    .select()
    .from(certificate)
    .where(eq(certificate.id, id))
    .for("update");
  if (row?.status === "issued" && row.renderStatus === "pending") return row;
}

export async function renderCertificate(
  ctx: RenderContext,
  { certificateId }: { certificateId: string }
) {
  await authorize(ctx, "certificates.render");
  const planned = await ctx.db.transaction(async (tx) => {
    const row = await pendingCertificate(tx, certificateId);
    if (!row) return;
    const [comp] = row.competitionId
      ? await tx
          .select({ code: competition.code, name: competition.name })
          .from(competition)
          .where(eq(competition.id, row.competitionId))
      : [];
    const baseUrl = ctx.auth.baseUrl;
    const production = ctx.appEnv === "production";
    const readyAt = new Date(ctx.clock.now().getTime() + READINESS_RETRY_MS);
    if (!baseUrl || (production && !productionSiteOrigin(baseUrl)))
      throw new DeferredDelivery(
        "Certificate verification origin is not ready",
        readyAt
      );
    if (ctx.files.keyPrefix === null || ctx.storage === unconfiguredStorage)
      throw new DeferredDelivery("Certificate storage is not ready", readyAt);
    if (ctx.pdf === unconfiguredPdfRenderer)
      throw new DeferredDelivery(
        "Certificate PDF processing is not configured",
        readyAt
      );
    const signatory = production
      ? await readCertificateSignatory(tx)
      : undefined;
    if (production && !signatory)
      throw new DeferredDelivery(
        "Certificate signatory is not published",
        readyAt
      );
    return {
      row,
      signatory,
      document: certificateDocument(row, comp ?? null, baseUrl, signatory),
      output: await allocateCertificateOutput({ ...ctx, db: tx }, "pdf"),
    };
  });
  if (!planned) return;
  const { row: original, output, document } = planned;
  const sameAttempt = (row: Awaited<ReturnType<typeof pendingCertificate>>) =>
    row !== undefined && row.renderAttempts === original.renderAttempts;

  let bytes: Uint8Array;
  try {
    bytes = await ctx.pdf.render({
      template: "certificate",
      version: original.templateVersion,
      data: document,
    });
    if (
      new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-" ||
      bytes.length > 10 * 1024 * 1024
    )
      throw new PdfRenderError();
    await ctx.storage.write({
      ...output,
      body: bytes,
      contentType: "application/pdf",
    });
  } catch {
    const retry = await ctx.db.transaction(async (tx) => {
      const row = await pendingCertificate(tx, certificateId);
      if (!sameAttempt(row)) return false;
      const next = afterRenderFailure({
        attempts: original.renderAttempts,
        maxAttempts: 3,
      });
      await tx
        .update(certificate)
        .set({ renderAttempts: next.attempts, renderStatus: next.status })
        .where(eq(certificate.id, certificateId));
      return next.shouldRequeue;
    });
    if (retry) throw new PdfRenderError();
    return;
  }

  const stored = await ctx.db.transaction(async (tx) => {
    const row = await pendingCertificate(tx, certificateId);
    if (!row || !sameAttempt(row)) return false;
    if (planned.signatory) {
      const current = await readCertificateSignatory(tx, { lock: true });
      if (
        current?.name !== planned.signatory.name ||
        current.title !== planned.signatory.title
      )
        return null;
    }
    const now = ctx.clock.now();
    await tx.insert(fileAsset).values({
      id: output.artifactId,
      ownerUserId: null,
      purpose: "certificate_pdf",
      status: "clean",
      contentType: "application/pdf",
      sizeBytes: bytes.length,
      bucket: output.bucket,
      storageKey: output.key,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      scanResult: "generated",
      scannedAt: now,
      uploadedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await tx
      .update(certificate)
      .set({
        pdfFileId: output.artifactId,
        renderStatus: "rendered",
        renderAttempts: row.renderAttempts + 1,
      })
      .where(eq(certificate.id, row.id));
    // The competition lock serializes readiness for all recipients in the release.
    if (row.sourceReleaseId && row.competitionId) {
      const recipients = await readyCertificateRecipients(
        tx,
        row.sourceReleaseId,
        ctx.cipher
      );
      for (const recipientUserId of recipients) {
        const inserted = await tx
          .insert(certificateReadyNotice)
          .values({
            releaseId: row.sourceReleaseId,
            recipientUserId,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (inserted.length)
          await emit(tx, ctx.clock, {
            type: "certificates.ready",
            aggregate: { type: "competition", id: row.competitionId },
            payload: {
              competitionId: row.competitionId,
              releaseId: row.sourceReleaseId,
              recipientUserId,
            },
          });
      }
    }
    return true;
  });
  // A correction, erasure or competing render won. The earlier outbox
  // delivery will repeat cleanup if deletion fails or this invocation dies.
  if (!stored) await ctx.storage.delete?.(output).catch(() => {});
  if (stored === null)
    throw new DeferredDelivery(
      "Certificate signatory changed during rendering",
      new Date(ctx.clock.now().getTime() + CHANGED_SIGNATORY_RETRY_MS)
    );
}
