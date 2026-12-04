import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { certificate, outbox, resultRelease } from "../../db/schema";
import { PdfNotReadyError } from "../../ports/pdf";
import { SEED_RESULTS } from "../../seed/results";
let world: PgWorld;
beforeAll(() => {
  world = createPgWorld();
});
afterAll(async () => world.close());
const worker = { kind: "system", process: "worker" } as const;
it("a render that finds no PDF snapshot gives back its claim and attempts, so the next run renders", async () => {
  await world.seed.preview();
  const api = world.as(worker);
  // Other files share this database and may already have rendered every
  // seeded Certificate, so issue this release's Certificates afresh.
  const [release] = await world.db
    .select()
    .from(resultRelease)
    .where(eq(resultRelease.id, SEED_RESULTS.releaseId));
  if (!release?.publishedAt) throw new Error("missing release");
  const prior = await world.db
    .delete(certificate)
    .where(eq(certificate.sourceReleaseId, release.id))
    .returning();
  for (const c of prior)
    await world.db.delete(outbox).where(eq(outbox.aggregateId, c.id));
  await api.issueCertificates({
    competitionId: release.competitionId,
    releaseId: release.id,
    publishedAt: release.publishedAt.toISOString(),
  });
  const [pending] = await world.db
    .select()
    .from(certificate)
    .where(
      and(
        eq(certificate.sourceReleaseId, release.id),
        eq(certificate.status, "issued"),
        eq(certificate.renderStatus, "pending")
      )
    )
    .limit(1);
  if (!pending) throw new Error("missing pending certificate");
  const { id } = pending;
  vi.spyOn(world.pdf, "render").mockRejectedValueOnce(new PdfNotReadyError());
  await expect(
    api.renderCertificate({ certificateId: id })
  ).rejects.toMatchObject({
    message: "Certificate PDF renderer is not ready",
    until: expect.any(Date),
  });
  const sweeps = await world.db
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.aggregateId, id),
        eq(outbox.handler, "certificates.sweep_output")
      )
    );
  expect(sweeps).toEqual([
    expect.objectContaining({ status: "pending", lockedUntil: null }),
  ]);
  const [waiting] = await world.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, id));
  expect(waiting).toMatchObject({
    renderStatus: "pending",
    renderAttempts: pending.renderAttempts,
  });

  await api.renderCertificate({ certificateId: id });
  const [rendered] = await world.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, id));
  expect(rendered).toMatchObject({
    renderStatus: "rendered",
    renderAttempts: pending.renderAttempts + 1,
  });
});
