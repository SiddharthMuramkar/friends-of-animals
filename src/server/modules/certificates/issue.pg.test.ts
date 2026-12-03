import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createPgWorld, type PgWorld } from "@/test/pg";
import {
  certificate,
  certificateReadyNotice,
  fileAsset,
  outbox,
  participantProfile,
  resultRelease,
} from "../../db/schema";
import { SEED_ACCOUNTS } from "../../seed/accounts";
import { SEED_RESULTS } from "../../seed/results";
let world: PgWorld;
beforeAll(() => {
  world = createPgWorld();
});
afterAll(async () => world.close());
const worker = { kind: "system", process: "worker" } as const;
it("concurrent release deliveries issue once and concurrent PDF jobs store once", async () => {
  await world.seed.preview();
  const [release] = await world.db
    .select()
    .from(resultRelease)
    .where(eq(resultRelease.id, SEED_RESULTS.releaseId));
  if (!release?.publishedAt) throw Error("missing release");
  // Fixture: committed release before its certificate delivery has been consumed.
  const prior = await world.db
    .delete(certificate)
    .where(eq(certificate.sourceReleaseId, release.id))
    .returning();
  for (const c of prior)
    await world.db
      .delete(outbox)
      .where(
        and(
          eq(outbox.aggregateId, c.id),
          eq(outbox.eventType, "certificate.render")
        )
      );
  const input = {
    competitionId: release.competitionId,
    releaseId: release.id,
    publishedAt: release.publishedAt.toISOString(),
  };
  const api = world.as(worker);
  const calls = await world.sql.begin(async (blocker) => {
    await blocker`select id from competition where id=${input.competitionId} for update`;
    const a = api.issueCertificates(input);
    a.catch(() => {});
    await world.waitForLockWaiters(1);
    const b = api.issueCertificates(input);
    b.catch(() => {});
    await world.waitForLockWaiters(2);
    return { a, b };
  });
  expect(await Promise.all([calls.a, calls.b])).toEqual(
    expect.arrayContaining([{ issued: 16 }, { issued: 0 }])
  );
  const rows = await world.db
    .select()
    .from(certificate)
    .where(eq(certificate.sourceReleaseId, release.id));
  expect(rows).toHaveLength(16);
  expect(new Set(rows.map((x) => x.number)).size).toBe(16);
  const recipientUserId = SEED_ACCOUNTS.members[0]!.id;
  const [raced, ...otherCertificates] = await world.db
    .select({ id: certificate.id })
    .from(certificate)
    .innerJoin(
      participantProfile,
      eq(participantProfile.id, certificate.participantProfileId)
    )
    .where(
      and(
        eq(certificate.sourceReleaseId, release.id),
        eq(participantProfile.ownerUserId, recipientUserId)
      )
    );
  if (!raced) throw new Error("missing recipient certificate");
  const { id } = raced;
  for (const other of otherCertificates) {
    await api.renderCertificate({ certificateId: other.id });
  }
  const baseline = world.pdf.rendered.length;
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const render = world.pdf.render.bind(world.pdf);
  vi.spyOn(world.pdf, "render").mockImplementationOnce(async (job) => {
    entered.resolve();
    await finish.promise;
    return render(job);
  });
  const rendering = api.renderCertificate({ certificateId: id });
  void rendering.catch(() => {});
  const sweeps = () =>
    world.db
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.aggregateId, id),
          eq(outbox.handler, "certificates.sweep_output")
        )
      );
  try {
    await Promise.race([
      entered.promise,
      rendering.then(() => {
        throw new Error("renderer never started");
      }),
    ]);
    await expect(
      api.renderCertificate({ certificateId: id })
    ).rejects.toMatchObject({
      message: "Certificate PDF is already rendering",
      until: expect.any(Date),
    });
    expect(await sweeps()).toEqual([
      expect.objectContaining({
        status: "pending",
        lockedUntil: expect.any(Date),
      }),
    ]);
  } finally {
    finish.resolve();
    await rendering;
  }
  expect(world.pdf.rendered).toHaveLength(baseline + 1);
  const [rendered] = await world.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, id));
  expect(rendered).toMatchObject({
    renderStatus: "rendered",
    renderAttempts: 1,
  });
  const pdfId = rendered?.pdfFileId;
  if (!pdfId) throw new Error("missing certificate PDF");
  expect(pdfId).not.toBe(id);
  const [pdf] = await world.db
    .select()
    .from(fileAsset)
    .where(eq(fileAsset.id, pdfId));
  expect(pdf).toMatchObject({ purpose: "certificate_pdf", status: "clean" });
  expect(world.storage.keys(world.deps.files.bucket)).toContain(
    pdf?.storageKey
  );

  expect(await sweeps()).toEqual([
    expect.objectContaining({
      payload: { artifactId: pdfId, kind: "pdf" },
      status: "pending",
      attempts: 0,
      lockedUntil: null,
    }),
  ]);
  expect(
    await world.db
      .select()
      .from(certificateReadyNotice)
      .where(
        and(
          eq(certificateReadyNotice.releaseId, release.id),
          eq(certificateReadyNotice.recipientUserId, recipientUserId)
        )
      )
  ).toHaveLength(1);
  const notifications = await world.db
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.aggregateId, release.competitionId),
        eq(outbox.eventType, "certificates.ready")
      )
    );
  expect(
    notifications.filter(
      (row) => row.payload.recipientUserId === recipientUserId
    )
  ).toHaveLength(1);
});
