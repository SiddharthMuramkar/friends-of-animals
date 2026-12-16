import { and, eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { memberNavigation } from "@/components/workspace/navigation";
import { dashboardsFor } from "@/server/access/domain/dashboards";
import type { Grant } from "@/server/access/domain/roles";
import { createHarness, type Harness } from "@/test/harness";
import { seedInstitution } from "@/test/institutions";
import {
  auditLog,
  certificate,
  competition,
  institution,
  registration,
} from "../../db/schema";
import { confirmedSchool } from "../institution-submissions/testing";
import { managerOf, signedInWith } from "../judging/testing";
import { enrol } from "../payments/testing";
import { anotherSchool } from "../school-round/testing";
import { insertCertificate } from "./issue";
import { certificatePdfResponse } from "./read";

const worker = { kind: "system", process: "worker" } as const;

async function issueStudentCertificate(
  h: Harness,
  registrationId: string,
  options: {
    nameSnapshot?: string;
    type?: "participation" | "winner";
    awardLabel?: string | null;
    awardPosition?: number | null;
  } = {}
) {
  const [row] = await h.db
    .select()
    .from(registration)
    .where(eq(registration.id, registrationId));
  if (!row) throw new Error("Fixture missing registration");
  return insertCertificate(h.db, h.clock, {
    competitionId: row.competitionId,
    registrationId: row.id,
    participantProfileId: row.participantProfileId,
    type: options.type ?? "participation",
    awardLabel: options.awardLabel ?? null,
    awardPosition: options.awardPosition ?? null,
    nameSnapshot: options.nameSnapshot ?? "School Student",
  });
}

it("lets a verified school's coordinator and admin list certificates and download ready individual PDFs even while others remain pending", async () => {
  const h = await createHarness();
  const school = await confirmedSchool(h, { students: 2 });
  const certReady = await issueStudentCertificate(
    h,
    school.registrationIds[0]!,
    {
      nameSnapshot: "Aarav Sharma",
      type: "winner",
      awardLabel: "gold",
      awardPosition: 1,
    }
  );
  const certPending = await issueStudentCertificate(
    h,
    school.registrationIds[1]!,
    {
      nameSnapshot: "Diya Nair",
      type: "participation",
    }
  );

  const [comp] = await h.db
    .select({ name: competition.name })
    .from(competition)
    .where(eq(competition.id, school.competition.id));
  if (!comp) throw new Error("Missing competition fixture");

  const coord = h.as(school.coordinator.actor);
  const admin = h.as(await h.signIn(school.admin));

  // Before any render completes, both coordinator and admin see pending certificates.
  const beforeList = await coord.listInstitutionCertificates();
  expect(beforeList).toEqual([
    expect.objectContaining({
      id: certReady.id,
      institutionId: school.institutionId,
      registrationId: school.registrationIds[0],
      studentName: "Aarav Sharma",
      competitionName: comp.name,
      registrationRef: school.reference,
      number: certReady.number,
      type: "winner",
      awardLabel: "gold",
      renderStatus: "pending",
      downloadable: false,
    }),
    expect.objectContaining({
      id: certPending.id,
      institutionId: school.institutionId,
      registrationId: school.registrationIds[1],
      studentName: "Diya Nair",
      competitionName: comp.name,
      registrationRef: school.reference,
      number: certPending.number,
      type: "participation",
      awardLabel: null,
      renderStatus: "pending",
      downloadable: false,
    }),
  ]);
  expect(await admin.listInstitutionCertificates()).toEqual(beforeList);
  expect(
    await coord.getCertificateDownloadUrl({ certificateId: certPending.id })
  ).toEqual({ ok: false, error: "not_ready" });

  const pendingResponse = await certificatePdfResponse(() =>
    coord.getCertificateDownloadUrl({ certificateId: certPending.id })
  );
  expect(pendingResponse.status).toBe(409);
  expect(pendingResponse.headers.get("Cache-Control")).toBe(
    "private, no-store"
  );
  expect(pendingResponse.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(pendingResponse.headers.get("X-Robots-Tag")).toBe("noindex");

  // Render only the first student's certificate; the second remains pending.
  await h.as(worker).renderCertificate({ certificateId: certReady.id });

  // Bulk archive is still not ready because one certificate is pending.
  expect(
    await coord.requestInstitutionCertificateArchive({
      institutionId: school.institutionId,
      reference: school.reference,
    })
  ).toEqual({ ok: false, error: "not_ready" });

  // Yet the listing marks the ready certificate downloadable without blocking on the pending one.
  const partialList = await coord.listInstitutionCertificates({
    institutionId: school.institutionId,
    reference: school.reference,
  });
  expect(partialList).toEqual([
    expect.objectContaining({
      id: certReady.id,
      renderStatus: "rendered",
      downloadable: true,
    }),
    expect.objectContaining({
      id: certPending.id,
      renderStatus: "pending",
      downloadable: false,
    }),
  ]);

  // Coordinator can download the rendered individual PDF and gets a 302 redirect on the PDF route.
  const coordDownload = await coord.getCertificateDownloadUrl({
    certificateId: certReady.id,
  });
  if (!coordDownload.ok) throw new Error(coordDownload.error);
  expect(await h.storage.get(coordDownload.url)).toMatchObject({
    ok: true,
    contentType: "application/pdf",
    contentDisposition: `attachment; filename="${certReady.number}.pdf"`,
  });

  const coordRouteResponse = await certificatePdfResponse(() =>
    coord.getCertificateDownloadUrl({ certificateId: certReady.id })
  );
  expect(coordRouteResponse.status).toBe(302);
  expect(coordRouteResponse.headers.get("Location")).toBeTruthy();
  expect(coordRouteResponse.headers.get("Cache-Control")).toBe(
    "private, no-store"
  );
  expect(coordRouteResponse.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(coordRouteResponse.headers.get("X-Robots-Tag")).toBe("noindex");

  // Institution admin can also download the rendered individual PDF.
  const adminDownload = await admin.getCertificateDownloadUrl({
    certificateId: certReady.id,
  });
  if (!adminDownload.ok) throw new Error(adminDownload.error);
  expect(await h.storage.get(adminDownload.url)).toMatchObject({
    ok: true,
    contentType: "application/pdf",
    contentDisposition: `attachment; filename="${certReady.number}.pdf"`,
  });

  // Pending certificate still returns not_ready and does not break the ready one.
  expect(
    await admin.getCertificateDownloadUrl({ certificateId: certPending.id })
  ).toEqual({ ok: false, error: "not_ready" });

  // Audit entries record the institution roles used for the downloads.
  const audits = await h.db
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityId, certReady.id),
        eq(auditLog.action, "certificate.downloaded")
      )
    );
  expect(audits.map((row) => row.actorRole)).toEqual(
    expect.arrayContaining(["institution_coordinator", "institution_admin"])
  );
});

it("strictly isolates schools and refuses other schools, unverified schools, unrelated members, staff, and visitors", async () => {
  const h = await createHarness();
  const schoolA = await confirmedSchool(h, { students: 1 });
  const schoolB = await anotherSchool(h, schoolA.competition.id);
  const regB = await enrol(h, { ...schoolA, ...schoolB }, 2);
  const coordB = h.as(schoolB.coordinator.actor);
  const scopeB = {
    institutionId: schoolB.institutionId,
    registrationId: schoolB.registrationId,
  };
  const declarationB = await coordB.schoolDeclaration(scopeB);
  if (!declarationB.ok || !declarationB.document)
    throw new Error("Missing school declaration fixture");
  expect(
    await coordB.declareParticipation({
      ...scopeB,
      documentId: declarationB.document.id,
    })
  ).toMatchObject({ ok: true });
  expect(await coordB.payInstitutionFees(schoolB.ref)).toMatchObject({
    ok: true,
  });

  const certA = await issueStudentCertificate(h, schoolA.registrationIds[0]!, {
    nameSnapshot: "School A Student",
  });
  const certB = await issueStudentCertificate(h, regB, {
    nameSnapshot: "School B Student",
  });
  await h.drain();

  const coordA = h.as(schoolA.coordinator.actor);
  const adminA = h.as(await h.signIn(schoolA.admin));
  const adminB = h.as(
    await signedInWith(h, {
      role: "institution_admin",
      scope: { type: "institution", id: schoolB.institutionId },
    })
  );
  const unrelated = h.as(await h.signIn(await h.seed.member()));
  const manager = h.as(
    await signedInWith(h, managerOf(schoolA.competition.id))
  );
  const staffAdmin = h.as(
    await signedInWith(h, { role: "staff_admin", scope: { type: "global" } })
  );
  const visitor = h.as(h.visitor());

  // School A never sees School B's student and vice versa.
  const listA = await coordA.listInstitutionCertificates();
  const listB = await coordB.listInstitutionCertificates();
  expect(listA.map((row) => row.id)).toEqual([certA.id]);
  expect(listB.map((row) => row.id)).toEqual([certB.id]);

  // A coordinator who holds verified grants for both schools sees both, and can filter by institutionId.
  const dualCoord = await signedInWith(
    h,
    {
      role: "institution_coordinator",
      scope: { type: "institution", id: schoolA.institutionId },
    },
    {
      role: "institution_coordinator",
      scope: { type: "institution", id: schoolB.institutionId },
    }
  );
  const dualAll = await h.as(dualCoord).listInstitutionCertificates();
  expect(dualAll.map((row) => row.id).sort()).toEqual(
    [certA.id, certB.id].sort()
  );
  const dualOnlyA = await h
    .as(dualCoord)
    .listInstitutionCertificates({ institutionId: schoolA.institutionId });
  expect(dualOnlyA.map((row) => row.id)).toEqual([certA.id]);

  // Cross-school listing by explicit institutionId is refused.
  await expect(
    coordA.listInstitutionCertificates({ institutionId: schoolB.institutionId })
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    adminB.listInstitutionCertificates({ institutionId: schoolA.institutionId })
  ).rejects.toMatchObject({ code: "forbidden" });

  // Cross-school, unrelated, staff, and visitor PDF downloads are all refused (403).
  for (const refused of [
    coordB,
    adminB,
    unrelated,
    manager,
    staffAdmin,
    visitor,
  ]) {
    await expect(
      refused.getCertificateDownloadUrl({ certificateId: certA.id })
    ).rejects.toMatchObject({ code: "forbidden" });
    const response = await certificatePdfResponse(() =>
      refused.getCertificateDownloadUrl({ certificateId: certA.id })
    );
    expect(response.status).toBe(403);
  }

  // Unrelated users, staff, and visitors are refused from listing.
  for (const refused of [unrelated, manager, staffAdmin, visitor]) {
    await expect(refused.listInstitutionCertificates()).rejects.toMatchObject({
      code: "forbidden",
    });
  }

  // An unverified (pending_verification) school is strictly refused for listing and downloading.
  const unverified = await seedInstitution(h, {
    status: "pending_verification",
    name: "Pending School",
  });
  const unverifiedAdmin = h.as(await h.signIn(unverified.admin));
  const unverifiedCoord = h.as(
    await signedInWith(h, {
      role: "institution_coordinator",
      scope: { type: "institution", id: unverified.institution.id },
    })
  );
  for (const actorApi of [unverifiedAdmin, unverifiedCoord]) {
    await expect(actorApi.listInstitutionCertificates()).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      actorApi.listInstitutionCertificates({
        institutionId: unverified.institution.id,
      })
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      actorApi.getCertificateDownloadUrl({ certificateId: certA.id })
    ).rejects.toMatchObject({ code: "forbidden" });
  }

  // A suspended school is also strictly refused for both listing and downloading its students' certificates.
  await h.db
    .update(institution)
    .set({ status: "suspended", statusReason: "Under review" })
    .where(eq(institution.id, schoolA.institutionId));
  for (const actorApi of [coordA, adminA]) {
    await expect(actorApi.listInstitutionCertificates()).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      actorApi.listInstitutionCertificates({
        institutionId: schoolA.institutionId,
      })
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      actorApi.getCertificateDownloadUrl({ certificateId: certA.id })
    ).rejects.toMatchObject({ code: "forbidden" });
  }

  // Reinstate School A, then revoke coordinator's grant: coordinator loses access while admin keeps it.
  await h.db
    .update(institution)
    .set({ status: "verified", statusReason: "Reinstated" })
    .where(eq(institution.id, schoolA.institutionId));
  const superAdmin = await h.signIn(await h.seed.superAdmin());
  expect(
    await h.as(superAdmin).revokeRole({
      userId: schoolA.coordinator.userId,
      role: "institution_coordinator",
      scope: { type: "institution", id: schoolA.institutionId },
    })
  ).toMatchObject({ ok: true });
  await expect(coordA.listInstitutionCertificates()).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(
    coordA.getCertificateDownloadUrl({ certificateId: certA.id })
  ).rejects.toMatchObject({ code: "forbidden" });
  expect(
    await adminA.getCertificateDownloadUrl({ certificateId: certA.id })
  ).toMatchObject({ ok: true });

  // Revoking a student's certificate removes it from the school list and stops PDF downloads.
  expect(
    await manager.revokeCertificate({
      certificateId: certA.id,
      reason: "Issued in error",
    })
  ).toMatchObject({ ok: true });
  expect(await adminA.listInstitutionCertificates()).toEqual([]);
  expect(
    await adminA.getCertificateDownloadUrl({ certificateId: certA.id })
  ).toEqual({ ok: false, error: "not_ready" });
  expect(
    (
      await h.db
        .select({ status: certificate.status })
        .from(certificate)
        .where(eq(certificate.id, certA.id))
    )[0]
  ).toEqual({ status: "revoked" });
});

it("exposes /institution/certificates in workspace navigation only to institution roles", () => {
  const linksFor = (grants: Grant[]) =>
    memberNavigation(
      { grants, dashboards: dashboardsFor(grants) },
      false
    ).flatMap((group) => group.items.map((item) => item.href));

  expect(linksFor([])).not.toContain("/institution/certificates");
  expect(
    linksFor([
      {
        role: "institution_coordinator",
        scope: { type: "institution", id: "school-1" },
      },
    ])
  ).toContain("/institution/certificates");
  expect(
    linksFor([
      {
        role: "institution_admin",
        scope: { type: "institution", id: "school-1" },
      },
    ])
  ).toContain("/institution/certificates");
});
