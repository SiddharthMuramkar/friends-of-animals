import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { authorize } from "../../access/can";
import type { Actor } from "../../actor";
import type { AppDb } from "../../db/app-db";
import {
  certificate,
  certificateReadyFamilyNotice,
  certificateReadyNotice,
  certificateReadySchoolNotice,
  competition,
  fileAsset,
} from "../../db/schema";
import { emit } from "../../outbox/emit";
import type { OutboxDeps } from "../../outbox/handlers";
import { DeferredDelivery } from "../../outbox/retry-policy";
import {
  PdfNotReadyError,
  PdfRenderError,
  unconfiguredPdfRenderer,
} from "../../ports/pdf";
import { unconfiguredStorage } from "../../ports/storage";
import { lockSubject } from "../privacy/requests/submit";
import {
  claimCertificatePdfOutput,
  releaseCertificatePdfClaim,
} from "./artifacts";
import { certificateDocument, readCertificateSignatory } from "./document";
import {
  certificateReadiness,
  PDF_SNAPSHOT_UNAVAILABLE,
  READINESS_RETRY_MS,
  type CertificateReadinessFacts,
  type CertificateWait,
} from "./domain/readiness";
import { afterRenderFailure } from "./domain/status";
import {
  readyCertificateRecipients,
  readyCertificateSchoolFamilies,
  readyCertificateSchools,
} from "./messages";

export type RenderContext = Pick<
  OutboxDeps,
  "appEnv" | "db" | "clock" | "files" | "auth" | "pdf" | "cipher"
> & {
  actor: Actor;
  storage: Pick<OutboxDeps["storage"], "write"> &
    Partial<Pick<OutboxDeps["storage"], "delete">>;
};

const RENDER_RECHECK_DELAY_MS = 60 * 1000;

const WAITING: Record<CertificateWait, string> = {
  address: "Certificate verification origin is not ready",
  storage: "Certificate storage is not ready",
  renderer: "Certificate PDF processing is not configured",
  signatory: "Certificate signatory is not published",
  snapshot: PDF_SNAPSHOT_UNAVAILABLE,
};

/**
 * Certificate readiness from the facts the caller knows plus the published
 * signatory. The renderer and the staff page both use it.
 */
export async function readCertificateReadiness(
  db: AppDb,
  facts: Omit<CertificateReadinessFacts, "signatory">
) {
  const signatory =
    facts.appEnv === "production"
      ? await readCertificateSignatory(db)
      : undefined;
  return {
    signatory,
    readiness: certificateReadiness({ ...facts, signatory }),
  };
}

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
  const readyAt = () =>
    new Date(ctx.clock.now().getTime() + READINESS_RETRY_MS);
  const planned = await ctx.db.transaction(async (tx) => {
    const row = await pendingCertificate(tx, certificateId);
    if (!row) return;
    const [comp] = row.competitionId
      ? await tx
          .select({ code: competition.code, name: competition.name })
          .from(competition)
          .where(eq(competition.id, row.competitionId))
      : [];
    const { signatory, readiness } = await readCertificateReadiness(tx, {
      appEnv: ctx.appEnv,
      baseUrl: ctx.auth.baseUrl,
      storage:
        ctx.files.keyPrefix !== null && ctx.storage !== unconfiguredStorage,
      renderer: ctx.pdf !== unconfiguredPdfRenderer,
    });
    if (!readiness.ready)
      throw new DeferredDelivery(WAITING[readiness.waits[0]], readyAt());
    const claim = await claimCertificatePdfOutput({ ...ctx, db: tx }, row.id);
    if (!claim.claimed)
      throw new DeferredDelivery(
        "Certificate PDF is already rendering",
        claim.until
      );
    return {
      row,
      signatory,
      document: certificateDocument(
        row,
        comp ?? null,
        readiness.baseUrl,
        signatory
      ),
      ...claim,
    };
  });
  if (!planned) return;
  const { row: original, output, document, until } = planned;
  const recheck = (reason: string) =>
    new DeferredDelivery(
      reason,
      new Date(ctx.clock.now().getTime() + RENDER_RECHECK_DELAY_MS)
    );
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
  } catch (failure) {
    if (failure instanceof PdfNotReadyError) {
      // Nothing is wrong with the certificate: give back the claim, keep
      // its attempts, and wait as for any other unready setting.
      await ctx.db.transaction(async (tx) => {
        await pendingCertificate(tx, certificateId);
        await releaseCertificatePdfClaim(tx, output.artifactId, until);
      });
      throw new DeferredDelivery(PDF_SNAPSHOT_UNAVAILABLE, readyAt());
    }
    const retry = await ctx.db.transaction(async (tx) => {
      const row = await pendingCertificate(tx, certificateId);
      await releaseCertificatePdfClaim(tx, output.artifactId, until);
      if (!sameAttempt(row)) return false;
      if (ctx.clock.now() >= until) return "expired";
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
    if (retry === "expired")
      throw recheck("Certificate PDF reservation expired");
    if (retry) throw new PdfRenderError();
    return;
  }

  const stored = await ctx.db.transaction(async (tx) => {
    const row = await pendingCertificate(tx, certificateId);
    await releaseCertificatePdfClaim(tx, output.artifactId, until);
    if (!row || !sameAttempt(row)) return "stale";
    if (ctx.clock.now() >= until) return "expired";
    if (planned.signatory) {
      const current = await readCertificateSignatory(tx, { lock: true });
      if (
        current?.name !== planned.signatory.name ||
        current.title !== planned.signatory.title
      )
        return "signatory_changed";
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
      const schools = await readyCertificateSchools(tx, row.sourceReleaseId);
      for (const institutionRegistrationId of schools) {
        const inserted = await tx
          .insert(certificateReadySchoolNotice)
          .values({
            releaseId: row.sourceReleaseId,
            institutionRegistrationId,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (inserted.length)
          await emit(tx, ctx.clock, {
            type: "certificates.school_ready",
            aggregate: { type: "competition", id: row.competitionId },
            payload: {
              competitionId: row.competitionId,
              releaseId: row.sourceReleaseId,
              institutionRegistrationId,
            },
          });
      }
      const families = await readyCertificateSchoolFamilies(
        tx,
        row.sourceReleaseId,
        ctx.cipher
      );
      for (const registrationId of families) {
        const inserted = await tx
          .insert(certificateReadyFamilyNotice)
          .values({
            releaseId: row.sourceReleaseId,
            registrationId,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (inserted.length)
          await emit(tx, ctx.clock, {
            type: "certificates.family_ready",
            aggregate: { type: "competition", id: row.competitionId },
            payload: {
              competitionId: row.competitionId,
              releaseId: row.sourceReleaseId,
              registrationId,
            },
          });
      }
    }
    return "stored";
  });
  // The earlier outbox delivery repeats cleanup if immediate deletion fails
  // or this invocation dies before the output can be attached.
  if (stored !== "stored") await ctx.storage.delete?.(output).catch(() => {});
  if (stored === "expired")
    throw recheck("Certificate PDF reservation expired");
  if (stored === "signatory_changed")
    throw recheck("Certificate signatory changed during rendering");
}
