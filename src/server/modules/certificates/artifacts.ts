import { and, eq, gt } from "drizzle-orm";
import type { AppDb } from "../../db/app-db";
import { certificateArchive, fileAsset, outbox } from "../../db/schema";
import { uuidv7 } from "../../ids";
import { emitOnce } from "../../outbox/emit";
import type { OutboxDeps } from "../../outbox/handlers";
import { storageKeyFor } from "../files/domain/storage-key";

const OUTPUT_CLEANUP_DELAY_MS = 15 * 60 * 1_000;
// Covers a media invocation and expires before the render delivery's lease.
const PDF_OUTPUT_LEASE_MS = 4 * 60 * 1_000;
const SWEEP_OUTPUT = "certificates.sweep_output";
type OutputKind = "pdf" | "archive";
type Output = { artifactId: string; kind: OutputKind };
type OutputContext = Pick<OutboxDeps, "db" | "clock" | "files">;

function outputRef(files: OutputContext["files"], output: Output) {
  const prefix = files.keyPrefix;
  if (prefix === null) throw new Error("Certificate storage is not configured");
  const { artifactId, kind } = output;
  return {
    bucket: files.bucket,
    key:
      kind === "pdf"
        ? storageKeyFor({
            prefix,
            purpose: "certificate_pdf",
            fileId: artifactId,
          })
        : `${prefix}certificate_archive/${artifactId}.zip`,
  };
}

/** Plan cleanup before writing so a lost invocation cannot orphan its object. */
export async function allocateCertificateOutput(
  ctx: OutputContext,
  kind: OutputKind,
  certificateId?: string
) {
  const now = ctx.clock.now();
  const artifactId = uuidv7(now);
  const ref = outputRef(ctx.files, { artifactId, kind });
  await emitOnce(
    ctx.db,
    ctx.clock,
    {
      type: "certificate.output_allocated",
      aggregate: certificateId
        ? { type: "certificate", id: certificateId }
        : { type: "certificate_output", id: artifactId },
      payload: { artifactId, kind },
    },
    artifactId,
    { availableAt: new Date(now.getTime() + OUTPUT_CLEANUP_DELAY_MS) }
  );
  return { ...ref, artifactId };
}

/** The caller holds the certificate row lock while reserving its PDF. */
export async function claimCertificatePdfOutput(
  ctx: OutputContext,
  certificateId: string
) {
  const now = ctx.clock.now();
  const [active] = await ctx.db
    .select({ until: outbox.lockedUntil })
    .from(outbox)
    .where(
      and(
        eq(outbox.aggregateType, "certificate"),
        eq(outbox.aggregateId, certificateId),
        eq(outbox.handler, SWEEP_OUTPUT),
        eq(outbox.status, "pending"),
        gt(outbox.availableAt, now),
        gt(outbox.lockedUntil, now)
      )
    )
    .limit(1);
  if (active?.until) return { claimed: false, until: active.until } as const;

  const output = await allocateCertificateOutput(ctx, "pdf", certificateId);
  const until = new Date(now.getTime() + PDF_OUTPUT_LEASE_MS);
  // The sweep still becomes available after 15 minutes. Until its own
  // availability time, the lease reserves the external PDF work.
  await ctx.db
    .update(outbox)
    .set({ lockedUntil: until })
    .where(
      and(
        eq(outbox.eventId, output.artifactId),
        eq(outbox.handler, SWEEP_OUTPUT)
      )
    );
  return { claimed: true, output, until } as const;
}

export async function releaseCertificatePdfClaim(
  db: AppDb,
  artifactId: string,
  until: Date
) {
  await db
    .update(outbox)
    .set({ lockedUntil: null })
    .where(
      and(
        eq(outbox.eventId, artifactId),
        eq(outbox.handler, SWEEP_OUTPUT),
        eq(outbox.lockedUntil, until)
      )
    );
}

export async function sweepCertificateOutput(
  ctx: Pick<OutboxDeps, "db" | "files" | "storage">,
  output: Output
) {
  const ref = outputRef(ctx.files, output);
  // The delivery is later than the media invocation and its lease. A final
  // commit can have succeeded even when the invoking function never saw it.
  const claimed =
    output.kind === "pdf"
      ? await ctx.db
          .select({ id: fileAsset.id })
          .from(fileAsset)
          .where(eq(fileAsset.id, output.artifactId))
          .limit(1)
      : await ctx.db
          .select({ id: certificateArchive.id })
          .from(certificateArchive)
          .where(
            and(
              eq(certificateArchive.bucket, ref.bucket),
              eq(certificateArchive.storageKey, ref.key)
            )
          )
          .limit(1);
  if (claimed.length === 0) await ctx.storage.delete(ref);
}
