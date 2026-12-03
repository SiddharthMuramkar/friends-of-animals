import { and, eq } from "drizzle-orm";
import { certificateArchive, fileAsset } from "../../db/schema";
import { uuidv7 } from "../../ids";
import { emitOnce } from "../../outbox/emit";
import type { OutboxDeps } from "../../outbox/handlers";
import { storageKeyFor } from "../files/domain/storage-key";

const OUTPUT_CLEANUP_DELAY_MS = 15 * 60 * 1_000;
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
  kind: OutputKind
) {
  const now = ctx.clock.now();
  const artifactId = uuidv7(now);
  const ref = outputRef(ctx.files, { artifactId, kind });
  await emitOnce(
    ctx.db,
    ctx.clock,
    {
      type: "certificate.output_allocated",
      aggregate: { type: "certificate_output", id: artifactId },
      payload: { artifactId, kind },
    },
    artifactId,
    { availableAt: new Date(now.getTime() + OUTPUT_CLEANUP_DELAY_MS) }
  );
  return { ...ref, artifactId };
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
