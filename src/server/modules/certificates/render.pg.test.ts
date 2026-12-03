import { createHash } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { createApp } from "../../app";
import { certificate, fileAsset } from "../../db/schema";
import { SEED_RESULTS } from "../../seed/results";

// #358 review: two renders of one certificate at once. A real renderer
// prints different bytes each time (a creation date), so the render that
// loses must never overwrite the file that won, or the ZIP build refuses
// it for a wrong checksum.

let world: PgWorld;
beforeAll(() => {
  world = createPgWorld();
});
afterAll(async () => world.close());
const worker = { kind: "system", process: "worker" } as const;

async function bytesAt(bucket: string, key: string) {
  const chunks: Uint8Array[] = [];
  const reader = (await world.storage.read({ bucket, key })).getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    chunks.push(next.value);
  }
  return Buffer.concat(chunks);
}

it("keeps the accepted PDF's bytes when a losing render finishes too", async () => {
  await world.seed.preview();
  const [picked] = await world.db
    .select()
    .from(certificate)
    .where(
      and(
        eq(certificate.competitionId, SEED_RESULTS.competitionId),
        eq(certificate.status, "issued")
      )
    )
    .limit(1);
  if (!picked) throw Error("missing certificate");
  await world.db
    .update(certificate)
    .set({ renderStatus: "pending", renderAttempts: 0, pdfFileId: null })
    .where(eq(certificate.id, picked.id));

  const pdfKeys = () =>
    world.storage
      .keys(world.deps.files.bucket)
      .filter((key) => key.includes("certificate_pdf/"));
  const before = new Set(pdfKeys());
  let printed = 0;
  const app = createApp({
    ...world.deps,
    pdf: {
      // Each print differs, as Chromium's creation date makes it.
      render: async (job) => {
        const base = await world.pdf.render(job);
        const tail = new TextEncoder().encode(`%print ${++printed}\n`);
        const out = new Uint8Array(base.length + tail.length);
        out.set(base);
        out.set(tail, base.length);
        return out;
      },
    },
  });
  const api = app.as(worker);
  const renders = await world.sql.begin(async (blocker) => {
    await blocker`select id from competition where id=${SEED_RESULTS.competitionId} for update`;
    const a = api.renderCertificate({ certificateId: picked.id });
    a.catch(() => {});
    await world.waitForLockWaiters(1);
    const b = api.renderCertificate({ certificateId: picked.id });
    b.catch(() => {});
    await world.waitForLockWaiters(2);
    return { a, b };
  });
  await Promise.all([renders.a, renders.b]);
  expect(printed).toBe(2);

  const [rendered] = await world.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, picked.id));
  expect(rendered).toMatchObject({ renderStatus: "rendered" });
  const [file] = await world.db
    .select()
    .from(fileAsset)
    .where(eq(fileAsset.id, rendered!.pdfFileId!));
  const stored = await bytesAt(file!.bucket, file!.storageKey);
  expect(createHash("sha256").update(stored).digest("hex")).toBe(file!.sha256);
  // The loser's own file is gone: one new PDF in storage, the accepted one.
  expect(pdfKeys().filter((key) => !before.has(key))).toEqual([
    file!.storageKey,
  ]);
});
