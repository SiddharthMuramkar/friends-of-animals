import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { auditLog, competition, institution } from "@/server/db/schema";
import type { CompetitionStatus } from "@/server/modules/competitions/domain/vocabulary";
import { signedInStaff } from "@/server/modules/institutions/testing";
import { createHarness, type Harness } from "@/test/harness";

import { isConductCertified } from "./conduct";
import { confirmedSchool } from "./testing";

// Conduct certification re-checks inside the transaction (with row locks)
// that the institution is currently verified, the institution registration
// is active, and the competition is at a stage where conduct can be
// certified (registration_open, registration_closed, or school_judging).

async function setCompetitionStage(
  h: Harness,
  competitionId: string,
  status: CompetitionStatus
) {
  if (status === "draft") {
    await h.db
      .update(competition)
      .set({ status: "draft", publishedAt: null })
      .where(eq(competition.id, competitionId));
    return;
  }
  if (status === "cancelled") {
    await h.db
      .update(competition)
      .set({
        status: "cancelled",
        cancelledAt: h.clock.now(),
        cancelReason: "Cancelled in test",
      })
      .where(eq(competition.id, competitionId));
    return;
  }
  await h.db
    .update(competition)
    .set({ status })
    .where(eq(competition.id, competitionId));
}

describe("certifyConduct verification and stage checks", () => {
  it.each([
    "registration_open",
    "registration_closed",
    "school_judging",
  ] as const)(
    "succeeds for a verified school with an active registration during %s",
    async (stage) => {
      const h = await createHarness();
      const school = await confirmedSchool(h);
      await setCompetitionStage(h, school.competition.id, stage);
      const app = h.as(school.coordinator.actor);

      expect(await app.getConductCertification(school.ids)).toMatchObject({
        ok: true,
        canCertify: true,
        certification: null,
      });
      expect(await app.certifyConduct(school.ids)).toEqual({
        ok: true,
        certifiedAt: h.clock.now(),
      });
      expect(await isConductCertified(h.db, school.registrationId)).toBe(true);
    }
  );

  it.each(["draft", "published", "foa_judging", "results_published"] as const)(
    "refuses conduct certification when the competition is in %s",
    async (stage) => {
      const h = await createHarness();
      const school = await confirmedSchool(h);
      await setCompetitionStage(h, school.competition.id, stage);
      const app = h.as(school.coordinator.actor);

      expect(await app.getConductCertification(school.ids)).toMatchObject({
        ok: true,
        canCertify: false,
        certification: null,
      });
      expect(await app.certifyConduct(school.ids)).toEqual({
        ok: false,
        error: "not_found",
      });
      expect(await isConductCertified(h.db, school.registrationId)).toBe(false);
      expect(
        await h.db
          .select()
          .from(auditLog)
          .where(eq(auditLog.action, "conduct.certified"))
      ).toEqual([]);
    }
  );

  it("refuses conduct certification when the competition is cancelled", async () => {
    const h = await createHarness();
    const school = await confirmedSchool(h);
    await setCompetitionStage(h, school.competition.id, "cancelled");
    const app = h.as(school.coordinator.actor);

    expect(await app.getConductCertification(school.ids)).toMatchObject({
      ok: true,
      canCertify: false,
      certification: null,
    });
    expect(await app.certifyConduct(school.ids)).toEqual({
      ok: false,
      error: "competition_cancelled",
    });
    expect(await isConductCertified(h.db, school.registrationId)).toBe(false);
  });

  it("refuses a suspended school until FOA reinstates it", async () => {
    const h = await createHarness();
    const school = await confirmedSchool(h);
    const staff = await signedInStaff(h);
    await h.as(staff).decideInstitution({
      institutionId: school.institutionId,
      decision: "suspend",
      reason: "Safeguarding review",
    });
    const app = h.as(school.coordinator.actor);

    expect(await app.getConductCertification(school.ids)).toMatchObject({
      ok: true,
      canCertify: false,
      certification: null,
    });
    await expect(app.certifyConduct(school.ids)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(await isConductCertified(h.db, school.registrationId)).toBe(false);

    await h.as(staff).decideInstitution({
      institutionId: school.institutionId,
      decision: "verify",
      reason: "Review cleared",
    });
    expect(await app.getConductCertification(school.ids)).toMatchObject({
      ok: true,
      canCertify: true,
      certification: null,
    });
    expect(await app.certifyConduct(school.ids)).toEqual({
      ok: true,
      certifiedAt: h.clock.now(),
    });
  });

  it.each(["pending_verification", "rejected"] as const)(
    "refuses conduct certification when the institution status is %s",
    async (status) => {
      const h = await createHarness();
      const school = await confirmedSchool(h);
      await h.db
        .update(institution)
        .set({
          status,
          institutionCode: null,
          verifiedAt: null,
          statusReason: status === "rejected" ? "Rejected in test" : null,
        })
        .where(eq(institution.id, school.institutionId));
      const app = h.as(school.coordinator.actor);

      expect(await app.getConductCertification(school.ids)).toMatchObject({
        ok: true,
        canCertify: false,
        certification: null,
      });
      await expect(app.certifyConduct(school.ids)).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(await isConductCertified(h.db, school.registrationId)).toBe(false);
    }
  );

  it.each(["withdrawn", "cancelled"] as const)(
    "refuses conduct certification when the institution registration is %s",
    async (registrationStatus) => {
      const h = await createHarness();
      const school = await confirmedSchool(h);
      await h.db.execute(
        sql.raw(
          `ALTER TYPE institution_registration_status ADD VALUE '${registrationStatus}'`
        )
      );
      await h.db.execute(
        sql`UPDATE institution_registration SET status = ${registrationStatus}::institution_registration_status WHERE id = ${school.registrationId}`
      );
      const app = h.as(school.coordinator.actor);

      expect(await app.getConductCertification(school.ids)).toMatchObject({
        ok: true,
        canCertify: false,
        certification: null,
      });
      expect(await app.certifyConduct(school.ids)).toEqual({
        ok: false,
        error: "not_found",
      });
      expect(await isConductCertified(h.db, school.registrationId)).toBe(false);
    }
  );
});
