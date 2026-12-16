import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import {
  auditLog,
  consentEvent,
  participantProfile,
  registration,
} from "@/server/db/schema";
import {
  consentLinkWorld,
  deliveredToken,
  GUARDIAN_EMAIL,
} from "@/server/modules/consent-links/testing";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "@/server/modules/consent/domain/child-route-settings";
import { publicUse, schoolParticipationUse } from "@/server/modules/consent";
import { participationRefusals } from "@/server/modules/consent/participation-gate";
import { SCHOOL_DECLARATION_PURPOSE } from "@/server/modules/consent/school-declaration-version";
import {
  consentRows,
  publishNextVersion,
} from "@/server/modules/consent/testing";
import { schoolWithStudents } from "@/server/modules/payments/testing";
import { createHarness } from "@/test/harness";

import { signInReviewer } from "./testing";

it("requires staff step-up before looking up or withdrawing a school enrolment", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 1 });
  const lookup = {
    schoolReference: school.reference,
    studentName: "Student A Rao",
  };
  const input = {
    schoolReference: lookup.schoolReference,
    registrationId: school.registrationIds[0]!,
    purpose: "participation" as const,
    verification: "school_confirmed" as const,
  };

  for (const actor of [h.visitor(), school.coordinator.actor]) {
    await expect(
      h.as(actor).findSchoolStudentsForWithdrawal(lookup)
    ).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      h.as(actor).recordSchoolGuardianWithdrawal(input)
    ).rejects.toMatchObject({
      code: "forbidden",
    });
  }
  const reviewer = await signInReviewer(h);
  h.clock.advance({ minutes: 10, seconds: 1 });
  const staff = h.as(reviewer.actor);
  await expect(
    staff.findSchoolStudentsForWithdrawal(lookup)
  ).rejects.toMatchObject({
    code: "step_up_required",
  });
  await expect(
    staff.recordSchoolGuardianWithdrawal(input)
  ).rejects.toMatchObject({
    code: "step_up_required",
  });
  expect((await consentRows(h)).events).toHaveLength(0);
});

it("honours a staff-assisted withdrawal recorded before a school declaration was published", async () => {
  const h = await createHarness();
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  const school = await schoolWithStudents(h, {
    students: 1,
    declareParticipation: false,
    publishDeclaration: false,
    feePaise: 0n,
  });
  const staff = h.as((await signInReviewer(h)).actor);
  const withdrawal = {
    schoolReference: school.reference,
    registrationId: school.registrationIds[0]!,
    purpose: "participation" as const,
    verification: "school_confirmed" as const,
  };

  expect(await staff.recordSchoolGuardianWithdrawal(withdrawal)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await staff.recordSchoolGuardianWithdrawal(withdrawal)).toEqual({
    ok: true,
    changed: false,
  });
  const document = await publishNextVersion(h, SCHOOL_DECLARATION_PURPOSE);
  await h.settings.set(SCHOOL_CHILD_ROUTE, true);
  expect(
    await h.as(school.coordinator.actor).declareParticipation({
      institutionId: school.institutionId,
      registrationId: school.registrationId,
      documentId: document.id,
    })
  ).toMatchObject({ ok: true });
  expect(await school.pay()).toEqual({
    ok: false,
    error: "participation_withdrawn",
  });
});

it("records verified phone-only participation withdrawal while both routes are paused", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 2 });
  const unrelatedSchool = await schoolWithStudents(h, {
    name: "Unrelated School",
    code: "BIRD27",
    students: 1,
  });
  const [first] = school.registrationIds;
  const [student] = await h.db
    .select()
    .from(registration)
    .where(eq(registration.id, first!));
  if (!student) throw new Error("Missing synthetic enrolment");
  await h.db
    .update(participantProfile)
    .set({ guardianEmailCiphertext: null, guardianEmailHash: null })
    .where(eq(participantProfile.id, student.participantProfileId));
  // The latest declaration must not replace earlier scope evidence.
  const later = await publishNextVersion(h, SCHOOL_DECLARATION_PURPOSE);
  await h.settings.set(INDIVIDUAL_CHILD_ROUTE, false);
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  const admin = await h.seed.superAdmin();
  const staff = h.as(await h.signIn(admin, {}, { secondFactor: true }));
  const lookup = {
    schoolReference: school.reference,
    studentName: " student  a rao ",
  };

  expect(await staff.findSchoolStudentsForWithdrawal(lookup)).toEqual({
    ok: true,
    schoolReference: school.reference,
    students: [
      {
        registrationId: first,
        fullName: "Student A Rao",
        rollNumber: null,
        schoolName: "Test School",
        competitionName: "Paws on the Pavement",
        registrationNumber: null,
      },
    ],
  });
  expect(
    await staff.findSchoolStudentsForWithdrawal({
      ...lookup,
      schoolReference: "NOPE27-I-12345",
    })
  ).toEqual({ ok: false, error: "not_found" });

  const input = {
    schoolReference: school.reference,
    registrationId: first!,
    purpose: "participation" as const,
    verification: "school_confirmed" as const,
  };
  expect(
    await staff.recordSchoolGuardianWithdrawal({
      ...input,
      registrationId: unrelatedSchool.registrationIds[0]!,
    })
  ).toEqual({ ok: false, error: "not_found" });
  expect(await staff.recordSchoolGuardianWithdrawal(input)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await staff.recordSchoolGuardianWithdrawal(input)).toEqual({
    ok: true,
    changed: false,
  });

  const [withdrawal] = (await consentRows(h)).events;
  expect(withdrawal).toMatchObject({
    subjectId: student.participantProfileId,
    competitionId: school.competition.id,
    giverUserId: admin.id,
    giverContactHash: null,
    purpose: "participation",
    action: "withdrawn",
    method: "staff_recorded",
    documentId: school.declarationDocumentId,
  });
  expect(withdrawal?.documentId).not.toBe(later.id);
  const auditRows = await h.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "consent.staff_guardian_withdrawal_recorded"));
  expect(auditRows).toMatchObject([
    {
      actorRole: "super_admin",
      entityId: withdrawal?.id,
      after: {
        registrationId: first,
        documentId: school.declarationDocumentId,
        documentVersion: 1,
        purpose: "participation",
        verification: "school_confirmed",
        method: "staff_recorded",
      },
    },
  ]);
  const { outbox } = await consentRows(h);
  expect(outbox).toHaveLength(3);
  expect(outbox.map((row) => row.handler).sort()).toEqual([
    "gallery.withdraw_consent",
    "notifications.dispatch",
    "social_export.withdraw_consent",
  ]);
  expect(outbox.every((row) => row.eventType === "consent.withdrawn")).toBe(
    true
  );
  expect(
    await schoolParticipationUse(h.deps, {
      profileId: student.participantProfileId,
      competitionId: school.competition.id,
      use: "judging",
    })
  ).toEqual({ allowed: false, reason: "withdrawn" });
  expect(
    await participationRefusals(h.db, h.deps, school.registrationIds)
  ).toEqual(
    new Map([
      [first, "participation_withdrawn"],
      [school.registrationIds[1]!, "school_consent_paused"],
    ])
  );
});

it("lets stepped-up staff revoke existing code-link display consent without a new email", async () => {
  const h = await createHarness();
  const world = await consentLinkWorld(h);
  const [student] = await h.db
    .select({ id: registration.id })
    .from(registration)
    .where(eq(registration.participantProfileId, world.studentId));
  const admin = h.as((await signInReviewer(h)).actor);
  const withdrawal = {
    schoolReference: world.reference,
    registrationId: student!.id,
    purpose: "public_display" as const,
    verification: "staff_verified" as const,
  };
  expect(await admin.recordSchoolGuardianWithdrawal(withdrawal)).toEqual({
    ok: false,
    error: "no_link_grant",
  });

  expect(await world.coordinator.sendConsentLink(world.send)).toMatchObject({
    ok: true,
  });
  await h.drain();
  const token = deliveredToken(h);
  const visitor = h.as(h.visitor());
  expect(await visitor.sendConsentLinkCode({ token })).toMatchObject({
    ok: true,
  });
  const verified = await visitor.verifyConsentLinkCode({
    token,
    code: h.email.codeFor(GUARDIAN_EMAIL)!,
  });
  if (!verified.ok) throw new Error("Synthetic verification failed");
  expect(
    await visitor.answerConsentLink({
      token,
      sessionToken: verified.sessionToken,
      answers: { public_display: "give", social_media: "decline" },
    })
  ).toEqual({ ok: true });

  const scope = {
    profileId: world.studentId,
    competitionId: world.competition.id,
    use: "gallery" as const,
  };
  expect(await publicUse(h.deps, scope)).not.toBeNull();
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  expect(await admin.recordSchoolGuardianWithdrawal(withdrawal)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await publicUse(h.deps, scope)).toBeNull();
  expect(await admin.recordSchoolGuardianWithdrawal(withdrawal)).toEqual({
    ok: true,
    changed: false,
  });
  const events = await h.db
    .select()
    .from(consentEvent)
    .orderBy(consentEvent.id);
  expect(
    events.map(({ action, method, documentId }) => ({
      action,
      method,
      documentId,
    }))
  ).toEqual([
    {
      action: "given",
      method: "otp_link",
      documentId: world.documents.public_display.id,
    },
    {
      action: "withdrawn",
      method: "staff_recorded",
      documentId: world.documents.public_display.id,
    },
  ]);
});
