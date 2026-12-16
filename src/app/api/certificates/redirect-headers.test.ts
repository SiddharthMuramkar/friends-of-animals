import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registration } from "@/server/db/schema";
import { insertCertificate } from "@/server/modules/certificates/issue";
import { certificatePdfResponse } from "@/server/modules/certificates/read";
import { confirmedSchool } from "@/server/modules/institution-submissions/testing";
import { StorageNotConfiguredError } from "@/server/ports/storage";
import { createHarness } from "@/test/harness";

import { GET as getPdf } from "./[id]/pdf/route";
import { GET as getShare } from "./[id]/share/route";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("certificate download and redirect routes", () => {
  it("wires pdf, share, and archive routes through certificatePdfResponse", () => {
    for (const relativePath of [
      "./[id]/pdf/route.ts",
      "./[id]/share/route.ts",
      "./archives/[id]/route.ts",
    ]) {
      const source = readFileSync(
        new URL(relativePath, import.meta.url),
        "utf8"
      );
      expect(source).toContain("certificatePdfResponse(");
    }
  });

  it("sends Referrer-Policy: no-referrer and private, no-store on route handler responses", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/foa");
    const request = new Request("https://foa.example.test/api/certificates/x");
    const ctx = { params: Promise.resolve({ id: "not-a-uuid" }) };

    for (const response of [
      await getPdf(request, ctx),
      await getShare(request, ctx),
    ]) {
      expect(response.status).toBe(403);
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
    }
  });

  it("sends Referrer-Policy: no-referrer on 302 redirects for PDF, share image, and school archives", async () => {
    const h = await createHarness();
    const member = await h.seed.member();
    const owner = await h.signIn(member);
    const personalCert = await insertCertificate(h.db, h.clock, {
      recipientUserId: member.id,
      type: "volunteer_service",
      approvedMinutesSnapshot: 120,
      nameSnapshot: "Asha Rao",
    });

    const school = await confirmedSchool(h, { students: 1 });
    const [studentReg] = await h.db
      .select()
      .from(registration)
      .where(eq(registration.id, school.registrationIds[0]!));
    if (!studentReg) throw new Error("Missing student registration fixture");
    await insertCertificate(h.db, h.clock, {
      competitionId: studentReg.competitionId,
      registrationId: studentReg.id,
      participantProfileId: studentReg.participantProfileId,
      type: "participation",
      nameSnapshot: "School Student",
    });

    await h.drain();

    const shareRequested = await h
      .as(owner)
      .requestCertificateShare({ certificateId: personalCert.id });
    expect(shareRequested).toMatchObject({ ok: true });

    const coord = h.as(school.coordinator.actor);
    const archiveRequested = await coord.requestInstitutionCertificateArchive({
      institutionId: school.institutionId,
      reference: school.reference,
    });
    if (!archiveRequested.ok) throw new Error(archiveRequested.error);

    await h.drain();

    const pdfRedirect = await certificatePdfResponse(() =>
      h.as(owner).getCertificateDownloadUrl({ certificateId: personalCert.id })
    );
    const shareRedirect = await certificatePdfResponse(() =>
      h.as(owner).getCertificateShareUrl({ certificateId: personalCert.id })
    );
    const archiveRedirect = await certificatePdfResponse(() =>
      coord.getInstitutionCertificateArchiveLink({
        archiveId: archiveRequested.archiveId,
      })
    );

    for (const response of [pdfRedirect, shareRedirect, archiveRedirect]) {
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toMatch(
        /^https:\/\/storage\.fake\.test\//
      );
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
    }

    const unavailable = await certificatePdfResponse(async () => {
      throw new StorageNotConfiguredError();
    });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("referrer-policy")).toBe("no-referrer");
    expect(unavailable.headers.get("cache-control")).toBe("private, no-store");
  });
});
