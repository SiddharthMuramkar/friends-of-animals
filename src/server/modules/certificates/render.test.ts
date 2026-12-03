import { expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createHarness, type Harness } from "@/test/harness";
import { seedAuctionResults } from "@/test/seed-auction-results";
import { seedCertificates } from "../../seed/certificates";
import {
  certificate,
  certificateReadyNotice,
  fileAsset,
  outbox,
} from "../../db/schema";
import { createApp } from "../../app";
import { PdfNotReadyError, type PdfRenderer } from "../../ports/pdf";
import { RENDER_WAIT_MS } from "./render";
import { SEED_ACCOUNTS } from "../../seed/accounts";
import { SEED_RESULTS } from "../../seed/results";
import { managerOf, signedInWith } from "../judging/testing";

const worker = { kind: "system", process: "worker" } as const;
const SIGNATORY = { name: "A. Signatory", title: "Secretary" };
const FACTS = {
  email: "",
  phone: "",
  address: "",
  socials: [],
  grievanceOfficer: { name: "", email: "" },
};

async function seeded(h: Harness) {
  await seedAuctionResults(h.deps);
  await seedCertificates(h.deps);
  const adult = await h.signIn(
    await h.seed.member({ email: SEED_ACCOUNTS.members[0]!.email })
  );
  const [mine] = await h.as(adult).listMyCertificates();
  if (!mine) throw Error("Missing certificate fixture");
  return { adult, mine };
}

async function publishSignatory(h: Harness, signatory = SIGNATORY) {
  const account = await h.seed.member({ name: "Chitra Content" });
  await h.seed.grant(account, {
    role: "content_manager",
    scope: { type: "global" },
  });
  const cms = h.as(await h.signIn(account));
  const saved = await cms.saveDraft({
    key: "site_facts",
    body: { ...FACTS, certificateSignatory: signatory },
  });
  if (!saved.ok) throw Error(JSON.stringify(saved));
  await cms.publishRevision({ revisionId: saved.revisionId });
}

function production(h: Harness, pdf: PdfRenderer = h.pdf) {
  return createApp({
    ...h.deps,
    appEnv: "production",
    auth: { ...h.deps.auth, baseUrl: "https://friendsofanimals.dev" },
    pdf,
  });
}

async function stored(h: Harness, id: string) {
  const [row] = await h.db
    .select()
    .from(certificate)
    .where(eq(certificate.id, id));
  return row;
}

const renders = (h: Harness, id: string) =>
  h.db
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.aggregateId, id),
        eq(outbox.eventType, "certificate.render")
      )
    );

it("waits in production for FOA's signatory without spending attempts, explains why, and resumes by itself", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  const app = production(h);
  const manager = await signedInWith(h, managerOf(SEED_RESULTS.competitionId));

  await app.as(worker).renderCertificate({ certificateId: mine.id });
  await app.as(worker).renderCertificate({ certificateId: mine.id });

  expect(h.pdf.rendered).toEqual([]);
  expect(await stored(h, mine.id)).toMatchObject({
    renderStatus: "pending",
    renderAttempts: 0,
  });
  expect(
    await app.as(manager).getCertificateReadiness({
      competitionId: SEED_RESULTS.competitionId,
    })
  ).toEqual({ waitingFor: "signatory" });
  const later = (await renders(h, mine.id)).filter(
    (d) => d.availableAt > h.clock.now()
  );
  expect(later.length).toBeGreaterThan(0);

  await publishSignatory(h);
  expect(
    await app.as(manager).getCertificateReadiness({
      competitionId: SEED_RESULTS.competitionId,
    })
  ).toEqual({ waitingFor: null });
  await app.as(worker).renderCertificate({ certificateId: mine.id });
  expect(h.pdf.rendered).toEqual([
    expect.objectContaining({
      data: expect.objectContaining({
        number: mine.number,
        verifyUrl: `https://friendsofanimals.dev/verify/${mine.number}`,
        signatories: [{ ...SIGNATORY, sample: false }],
      }),
    }),
  ]);
  expect(await stored(h, mine.id)).toMatchObject({
    renderStatus: "rendered",
    renderAttempts: 1,
  });
});

it("waits for the real HTTPS address instead of spending attempts on a vercel.app host", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  await publishSignatory(h);
  const app = createApp({
    ...h.deps,
    appEnv: "production",
    auth: { ...h.deps.auth, baseUrl: "https://foa.vercel.app" },
  });
  for (let i = 0; i < 4; i++)
    await app.as(worker).renderCertificate({ certificateId: mine.id });
  expect(h.pdf.rendered).toEqual([]);
  expect(await stored(h, mine.id)).toMatchObject({
    renderStatus: "pending",
    renderAttempts: 0,
  });
});

it("waits for PDF processing (no snapshot yet) without spending attempts, and tells staff once it has waited an hour", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  await publishSignatory(h);
  let ready = false;
  const app = production(h, {
    render: async (job) => {
      if (!ready) throw new PdfNotReadyError();
      return h.pdf.render(job);
    },
  });
  const manager = await signedInWith(h, managerOf(SEED_RESULTS.competitionId));
  const readiness = () =>
    app
      .as(manager)
      .getCertificateReadiness({ competitionId: SEED_RESULTS.competitionId });

  for (let i = 0; i < 4; i++)
    await app.as(worker).renderCertificate({ certificateId: mine.id });
  expect(await stored(h, mine.id)).toMatchObject({
    renderStatus: "pending",
    renderAttempts: 0,
  });
  expect(
    (await renders(h, mine.id)).filter((d) => d.availableAt > h.clock.now())
      .length
  ).toBeGreaterThan(0);
  h.clock.advance({ milliseconds: RENDER_WAIT_MS + 1000 });
  expect(await readiness()).toEqual({ waitingFor: "processing" });

  ready = true;
  const pending = await h.db
    .select({ id: certificate.id })
    .from(certificate)
    .where(
      and(
        eq(certificate.competitionId, SEED_RESULTS.competitionId),
        eq(certificate.renderStatus, "pending")
      )
    );
  for (const { id } of pending)
    await app.as(worker).renderCertificate({ certificateId: id });
  expect(await stored(h, mine.id)).toMatchObject({
    renderStatus: "rendered",
    renderAttempts: 1,
  });
  expect(await readiness()).toEqual({ waitingFor: null });
});

it("refuses certificate readiness to someone who can't list the competition's certificates", async () => {
  const h = await createHarness();
  await seeded(h);
  const member = await h.signIn(await h.seed.member());
  for (const actor of [member, h.visitor()])
    await expect(
      h
        .as(actor)
        .getCertificateReadiness({ competitionId: SEED_RESULTS.competitionId })
    ).rejects.toMatchObject({ code: "forbidden" });
});

it("renders without holding the competition, and drops the PDF when the certificate is corrected meanwhile", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  const app = createApp({
    ...h.deps,
    pdf: {
      render: async (job) => {
        // A staff correction commits while the PDF is being made.
        await h.db
          .update(certificate)
          .set({
            status: "revoked",
            revokedAt: h.clock.now(),
            revokedReason: "x",
          })
          .where(eq(certificate.id, mine.id));
        return h.pdf.render(job);
      },
    },
  });
  await app.as(worker).renderCertificate({ certificateId: mine.id });
  expect(await stored(h, mine.id)).toMatchObject({
    status: "revoked",
    pdfFileId: null,
  });
  expect(
    await h.db
      .select()
      .from(fileAsset)
      .where(eq(fileAsset.purpose, "certificate_pdf"))
  ).toEqual([]);
  expect(
    h.storage
      .keys(h.deps.files.bucket)
      .filter((k) => k.includes("certificate_pdf"))
  ).toEqual([]);
  expect(await h.db.select().from(certificateReadyNotice)).toEqual([]);
});

it("deletes the PDF when the holder is erased while it renders", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  const app = createApp({
    ...h.deps,
    pdf: {
      render: async (job) => {
        await h.db.delete(certificate).where(eq(certificate.id, mine.id));
        return h.pdf.render(job);
      },
    },
  });
  await app.as(worker).renderCertificate({ certificateId: mine.id });
  expect(
    h.storage
      .keys(h.deps.files.bucket)
      .filter((k) => k.includes("certificate_pdf"))
  ).toEqual([]);
  expect(
    await h.db
      .select()
      .from(fileAsset)
      .where(eq(fileAsset.purpose, "certificate_pdf"))
  ).toEqual([]);
});

it("keeps one PDF when the same render runs twice at once", async () => {
  const h = await createHarness();
  const { mine } = await seeded(h);
  let inner: Promise<void> | undefined;
  const app = createApp({
    ...h.deps,
    pdf: {
      render: async (job) => {
        // A second delivery of the same render finishes first.
        if (!inner) {
          inner = app.as(worker).renderCertificate({ certificateId: mine.id });
          await inner;
        }
        return h.pdf.render(job);
      },
    },
  });
  await app.as(worker).renderCertificate({ certificateId: mine.id });
  const row = await stored(h, mine.id);
  expect(row).toMatchObject({ renderStatus: "rendered" });
  const files = await h.db
    .select()
    .from(fileAsset)
    .where(eq(fileAsset.purpose, "certificate_pdf"));
  expect(files.map((f) => f.id)).toEqual([row!.pdfFileId]);
  expect(
    h.storage
      .keys(h.deps.files.bucket)
      .filter((k) => k.includes("certificate_pdf"))
  ).toEqual([files[0]!.storageKey]);
});
