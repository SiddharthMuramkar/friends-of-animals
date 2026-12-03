// Renders one certificate's PDF (#358). Three steps, so neither the PDF
// renderer nor storage ever runs inside a database transaction and staff
// edits never wait for a render:
//   1. read the certificate and decide whether the site is ready for it
//      (storage, the real HTTPS address, FOA's signatory). Not ready: look
//      again later without spending an attempt;
//   2. render and write the PDF to a key fixed by the certificate and the
//      attempt, so a retried or duplicated attempt overwrites, not adds;
//   3. lock, re-check that the certificate is still the one rendered, and
//      accept the file. A certificate corrected, revoked or erased
//      meanwhile gets nothing, and its file is deleted.
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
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
import { PdfRenderError } from "../../ports/pdf";
import { lockSubject } from "../privacy/requests/submit";
import { storageKeyFor } from "../files/domain/storage-key";
import { factsKind } from "../cms/kinds/facts";
import { revisionBodyOf } from "../cms/repository";
import { certificateDocument } from "./document";
import { readyCertificateRecipients } from "./messages";
import { afterRenderFailure } from "./domain/status";
import {
  certificateReadiness,
  type CertificateReadiness,
} from "./domain/readiness";

/** How long a certificate waiting for the site waits before it looks again. */
export const RENDER_WAIT_MS = 60 * 60 * 1000;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

export type RenderContext = Pick<
  OutboxDeps,
  "appEnv" | "db" | "clock" | "files" | "auth" | "pdf" | "cipher"
> & {
  actor: Actor;
  storage: Pick<OutboxDeps["storage"], "write" | "delete">;
};

/** Whether certificates can be rendered now, from the site's settings. */
export async function readCertificateReadiness(
  ctx: Pick<RenderContext, "appEnv" | "db" | "files" | "auth">
): Promise<CertificateReadiness> {
  const facts = await revisionBodyOf(ctx.db, "site_facts", "published");
  return certificateReadiness({
    appEnv: ctx.appEnv,
    baseUrl: ctx.auth.baseUrl,
    keyPrefix: ctx.files.keyPrefix,
    signatory: factsKind.sanitize(facts?.body ?? factsKind.seedBody())
      .certificateSignatory,
  });
}

/** A UUID fixed by the certificate and its attempt: the PDF's file id. */
function attemptFileId(certificateId: string, attempt: number) {
  const hex = createHash("sha256")
    .update(`certificate_pdf:${certificateId}:${attempt}`)
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${((parseInt(hex[16]!, 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

async function lockCertificate(tx: AppDb, certificateId: string) {
  const [hint] = await tx
    .select({
      competitionId: certificate.competitionId,
      participantProfileId: certificate.participantProfileId,
      recipientUserId: certificate.recipientUserId,
    })
    .from(certificate)
    .where(eq(certificate.id, certificateId));
  // Serialize with subject erasure before taking the competition lock.
  if (hint?.recipientUserId) await lockSubject(tx, hint.recipientUserId);
  if (hint?.participantProfileId)
    await lockSubject(tx, hint.participantProfileId);
  // Serialize readiness decisions across the release, not merely one PDF.
  if (hint?.competitionId)
    await tx
      .select({ id: competition.id })
      .from(competition)
      .where(eq(competition.id, hint.competitionId))
      .for("update");
  const [row] = await tx
    .select()
    .from(certificate)
    .where(eq(certificate.id, certificateId))
    .for("update");
  return row;
}

export async function renderCertificate(
  ctx: RenderContext,
  { certificateId }: { certificateId: string }
) {
  await authorize(ctx, "certificates.render");
  const [row] = await ctx.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, certificateId));
  if (!row || row.status !== "issued" || row.renderStatus !== "pending") return;
  const readiness = await readCertificateReadiness(ctx);
  if (!readiness.ready) {
    const availableAt = new Date(ctx.clock.now().getTime() + RENDER_WAIT_MS);
    await ctx.db.transaction((tx) =>
      emit(
        tx,
        ctx.clock,
        {
          type: "certificate.render",
          aggregate: { type: "certificate", id: row.id },
          payload: { certificateId: row.id },
        },
        { availableAt }
      )
    );
    return;
  }
  const [comp] = row.competitionId
    ? await ctx.db
        .select({ code: competition.code, name: competition.name })
        .from(competition)
        .where(eq(competition.id, row.competitionId))
    : [];
  const fileId = attemptFileId(row.id, row.renderAttempts);
  const ref = {
    bucket: ctx.files.bucket,
    key: storageKeyFor({
      prefix: ctx.files.keyPrefix!,
      purpose: "certificate_pdf",
      fileId,
    }),
  };

  let bytes: Uint8Array | null = null;
  try {
    const rendered = await ctx.pdf.render({
      template: "certificate",
      version: row.templateVersion,
      data: certificateDocument(
        row,
        comp ?? null,
        readiness.baseUrl,
        readiness.signatory
      ),
    });
    if (
      new TextDecoder().decode(rendered.subarray(0, 5)) !== "%PDF-" ||
      rendered.length > MAX_PDF_BYTES
    )
      throw new PdfRenderError();
    await ctx.storage.write({
      ...ref,
      body: rendered,
      contentType: "application/pdf",
    });
    bytes = rendered;
  } catch {
    bytes = null;
  }

  const outcome = await ctx.db.transaction(async (tx) => {
    const now = ctx.clock.now();
    const current = await lockCertificate(tx, certificateId);
    const unchanged =
      current &&
      current.status === "issued" &&
      current.renderStatus === "pending" &&
      current.renderAttempts === row.renderAttempts &&
      current.nameSnapshot === row.nameSnapshot;
    if (!unchanged)
      // Another delivery of this attempt may have accepted this very file.
      return current?.pdfFileId === fileId ? "kept" : "discard";
    if (!bytes) {
      const next = afterRenderFailure({
        attempts: current.renderAttempts,
        maxAttempts: 3,
      });
      await tx
        .update(certificate)
        .set({ renderAttempts: next.attempts, renderStatus: next.status })
        .where(eq(certificate.id, current.id));
      return next.shouldRequeue ? "retry" : "discard";
    }
    await tx.insert(fileAsset).values({
      id: fileId,
      ownerUserId: null,
      purpose: "certificate_pdf",
      status: "clean",
      contentType: "application/pdf",
      sizeBytes: bytes.length,
      bucket: ref.bucket,
      storageKey: ref.key,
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
        pdfFileId: fileId,
        renderStatus: "rendered",
        renderAttempts: current.renderAttempts + 1,
      })
      .where(
        and(eq(certificate.id, current.id), isNull(certificate.pdfFileId))
      );
    if (current.sourceReleaseId && current.competitionId) {
      const recipients = await readyCertificateRecipients(
        tx,
        current.sourceReleaseId,
        ctx.cipher
      );
      for (const recipientUserId of recipients) {
        const inserted = await tx
          .insert(certificateReadyNotice)
          .values({
            releaseId: current.sourceReleaseId,
            recipientUserId,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (inserted.length)
          await emit(tx, ctx.clock, {
            type: "certificates.ready",
            aggregate: { type: "competition", id: current.competitionId },
            payload: {
              competitionId: current.competitionId,
              releaseId: current.sourceReleaseId,
              recipientUserId,
            },
          });
      }
    }
    return "kept";
  });
  if (outcome !== "kept") await ctx.storage.delete(ref).catch(() => undefined);
  if (outcome === "retry") throw new PdfRenderError();
}
