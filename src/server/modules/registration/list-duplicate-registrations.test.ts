import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { participantProfile, registration } from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import { signInManager } from "@/server/modules/competitions/testing";
import { verifiedGuardian } from "@/server/modules/guardians/testing";
import {
  adultForm,
  openToIndividuals,
  signInMember,
  type OpenCompetition,
} from "@/server/modules/participants/testing";
import { createHarness, type Harness } from "@/test/harness";
import { seedInstitution } from "@/test/institutions";

import type { EnrolStudentInput } from "./enrol-student";
import {
  AANYA,
  acceptSyntheticSchoolDeclaration,
  signInCoordinator,
  STUDENT_AGE_CUTOFF,
  STUDENT_AGE_GROUPS,
} from "./testing";

const ALL_AGE_GROUPS = [
  ...STUDENT_AGE_GROUPS,
  { label: "14–17", minAge: 14, maxAge: 17 },
  { label: "Adults", minAge: 18, maxAge: 99 },
];

async function registerSchoolForCompetition(
  h: Harness,
  competitionId: string,
  name: string
) {
  const { institution } = await seedInstitution(h, { name });
  const coordinator = await signInCoordinator(h, institution.id);
  const registered = await h
    .as(coordinator.actor)
    .registerInstitutionForCompetition({
      institutionId: institution.id,
      competitionId,
    });
  if (!registered.ok) {
    throw new Error(`Could not register school: ${registered.error}`);
  }
  await acceptSyntheticSchoolDeclaration(h, h.as(coordinator.actor), {
    institutionId: institution.id,
    registrationId: registered.registrationId,
  });
  return {
    institutionId: institution.id,
    institutionName: name,
    coordinator,
    reference: registered.reference,
    institutionRegistrationId: registered.registrationId,
  };
}

async function enrolAtSchool(
  h: Harness,
  school: Awaited<ReturnType<typeof registerSchoolForCompetition>>,
  student: Partial<EnrolStudentInput["student"]>
) {
  const result = await h.as(school.coordinator.actor).enrolStudent({
    institutionId: school.institutionId,
    reference: school.reference,
    student: {
      ...AANYA,
      guardianPhone: "9999900001",
      guardianEmail: "guardian@example.com",
      address: "12 Banyan Lane, Pune",
      ...student,
    },
  });
  if (!result.ok) {
    throw new Error(`Could not enrol student: ${result.error}`);
  }
  return result.registrationId;
}

function guardianChildForm(competition: OpenCompetition, childId: string) {
  const {
    fullName: _name,
    dateOfBirth: _dob,
    ...form
  } = adultForm(competition, { phone: "9999900002" });
  return { ...form, forChildId: childId };
}

describe("listDuplicateRegistrations", () => {
  it("refuses visitors, ordinary participants, coordinators and managers of other competitions, and allows the competition's manager", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const otherCompetition = await openToIndividuals(h, {
      code: "FUR27",
      name: "Fur 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const school = await registerSchoolForCompetition(
      h,
      competition.id,
      "Banyan Public School"
    );
    const participant = await signInMember(h, {
      name: "Ordinary Member",
      email: "member@example.com",
    });
    const otherManager = await signInManager(h, {
      type: "competition",
      id: otherCompetition.id,
    });
    const scopedManager = await signInManager(h, {
      type: "competition",
      id: competition.id,
    });
    const globalManager = await signInManager(h, { type: "global" });

    for (const actor of [
      h.visitor(),
      participant.actor,
      school.coordinator.actor,
      otherManager,
    ]) {
      await expect(
        h.as(actor).listDuplicateRegistrations({
          competitionId: competition.id,
        })
      ).rejects.toMatchObject({ code: "forbidden" } satisfies Partial<
        InstanceType<typeof DomainError>
      >);
    }

    expect(
      await h.as(scopedManager).listDuplicateRegistrations({
        competitionId: competition.id,
      })
    ).toEqual({
      ok: true,
      competition: {
        id: competition.id,
        code: "PAWS27",
        name: "Paws 2027",
      },
      groups: [],
    });

    expect(
      await h.as(globalManager).listDuplicateRegistrations({
        competitionId: competition.id,
      })
    ).toMatchObject({ ok: true, groups: [] });
  });

  it("validates competitionId as UUID and returns not_found for an unknown competition", async () => {
    const h = await createHarness();
    const manager = await signInManager(h, { type: "global" });

    expect(
      await h.as(manager).listDuplicateRegistrations({
        competitionId: "not-a-uuid",
      })
    ).toMatchObject({ ok: false, error: "invalid_input" });

    expect(
      await h.as(manager).listDuplicateRegistrations({
        competitionId: "01938a00-0000-7000-8000-000000009999",
      })
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("detects a child registered through a school and solo via a guardian despite casing, spacing and accent differences, without blocking either registration", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws on the Pavement",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const school = await registerSchoolForCompetition(
      h,
      competition.id,
      "Green Valley School"
    );
    const schoolRegId = await enrolAtSchool(h, school, {
      fullName: "  Aánya   Rao ",
      dateOfBirth: "2017-06-01",
    });
    const schoolCreatedAt = h.clock.now();

    h.clock.advance(60_000);
    const guardian = await verifiedGuardian(h, {
      name: "Kavita Rao",
      email: "kavita.rao@example.com",
    });
    const added = await h.as(guardian.actor).addChild({
      fullName: "aanya rao",
      dateOfBirth: "2017-06-01",
      relationship: "parent",
    });
    expect(added).toMatchObject({ ok: true });
    if (!added.ok) throw new Error(added.error);

    // Report-only: guardian registration succeeds even though the child is already enrolled via school.
    const solo = await h
      .as(guardian.actor)
      .registerAsIndividual(guardianChildForm(competition, added.childId));
    expect(solo).toMatchObject({ ok: true, status: "pending_payment" });
    if (!solo.ok) throw new Error(solo.error);
    const soloCreatedAt = h.clock.now();

    const manager = await signInManager(h, {
      type: "competition",
      id: competition.id,
    });
    const result = await h.as(manager).listDuplicateRegistrations({
      competitionId: competition.id,
    });

    expect(result).toEqual({
      ok: true,
      competition: {
        id: competition.id,
        code: "PAWS27",
        name: "Paws on the Pavement",
      },
      groups: [
        {
          groupIndex: 1,
          entries: [
            {
              registrationId: schoolRegId,
              registrationNumber: null,
              status: "enrolled",
              route: "institution",
              ownerKind: "institution",
              fullName: "Aánya Rao",
              ageGroupLabel: "10–13",
              institutionName: "Green Valley School",
              institutionReference: school.reference,
              createdAt: schoolCreatedAt,
            },
            {
              registrationId: solo.registrationId,
              registrationNumber: null,
              status: "pending_payment",
              route: "individual",
              ownerKind: "guardian",
              fullName: "aanya rao",
              ageGroupLabel: "10–13",
              institutionName: null,
              institutionReference: null,
              createdAt: soloCreatedAt,
            },
          ],
        },
      ],
    });
  });

  it("detects a child enrolled through two different schools without blocking either school", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const schoolA = await registerSchoolForCompetition(
      h,
      competition.id,
      "Lotus Academy"
    );
    const schoolB = await registerSchoolForCompetition(
      h,
      competition.id,
      "Sunrise High"
    );

    const regA = await enrolAtSchool(h, schoolA, {
      fullName: "Rohan Mehta",
      dateOfBirth: "2018-03-14",
    });
    const timeA = h.clock.now();

    h.clock.advance(120_000);
    const regB = await enrolAtSchool(h, schoolB, {
      fullName: "rohan  mehta",
      dateOfBirth: "2018-03-14",
    });
    const timeB = h.clock.now();

    const manager = await signInManager(h, {
      type: "competition",
      id: competition.id,
    });
    const result = await h.as(manager).listDuplicateRegistrations({
      competitionId: competition.id,
    });

    expect(result).toEqual({
      ok: true,
      competition: {
        id: competition.id,
        code: "PAWS27",
        name: "Paws 2027",
      },
      groups: [
        {
          groupIndex: 1,
          entries: [
            {
              registrationId: regA,
              registrationNumber: null,
              status: "enrolled",
              route: "institution",
              ownerKind: "institution",
              fullName: "Rohan Mehta",
              ageGroupLabel: "6–9",
              institutionName: "Lotus Academy",
              institutionReference: schoolA.reference,
              createdAt: timeA,
            },
            {
              registrationId: regB,
              registrationNumber: null,
              status: "enrolled",
              route: "institution",
              ownerKind: "institution",
              fullName: "rohan mehta",
              ageGroupLabel: "6–9",
              institutionName: "Sunrise High",
              institutionReference: schoolB.reference,
              createdAt: timeB,
            },
          ],
        },
      ],
    });
  });

  it("does not flag same name with different DOB, different competitions, single registrations, or withdrawn/refunded duplicates", async () => {
    const h = await createHarness();
    const competitionA = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const competitionB = await openToIndividuals(h, {
      code: "BARK27",
      name: "Bark 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const schoolA1 = await registerSchoolForCompetition(
      h,
      competitionA.id,
      "School One"
    );
    const schoolA2 = await registerSchoolForCompetition(
      h,
      competitionA.id,
      "School Two"
    );
    const schoolB1 = await registerSchoolForCompetition(
      h,
      competitionB.id,
      "School One Comp B"
    );

    // 1. Same name, different DOB in same competition -> NOT a duplicate
    await enrolAtSchool(h, schoolA1, {
      fullName: "Meera Nair",
      dateOfBirth: "2017-01-10",
    });
    await enrolAtSchool(h, schoolA2, {
      fullName: "Meera Nair",
      dateOfBirth: "2017-01-11",
    });

    // 2. Same child across DIFFERENT competitions -> NOT a duplicate
    await enrolAtSchool(h, schoolA1, {
      fullName: "Kabir Verma",
      dateOfBirth: "2016-05-05",
    });
    await enrolAtSchool(h, schoolB1, {
      fullName: "Kabir Verma",
      dateOfBirth: "2016-05-05",
    });

    // 3. Same child enrolled in two schools, then withdrawn from one -> NOT a duplicate
    const withdrawnReg = await enrolAtSchool(h, schoolA1, {
      fullName: "Tara Sen",
      dateOfBirth: "2018-08-20",
    });
    await enrolAtSchool(h, schoolA2, {
      fullName: "Tara Sen",
      dateOfBirth: "2018-08-20",
    });
    const withdrawal = await h.as(schoolA1.coordinator.actor).withdrawStudent({
      institutionId: schoolA1.institutionId,
      reference: schoolA1.reference,
      registrationId: withdrawnReg,
    });
    expect(withdrawal).toEqual({ ok: true });

    // 4. Same child enrolled in two schools, one refunded -> NOT a duplicate
    const refundedReg = await enrolAtSchool(h, schoolA1, {
      fullName: "Dev Patel",
      dateOfBirth: "2016-09-12",
    });
    await enrolAtSchool(h, schoolA2, {
      fullName: "Dev Patel",
      dateOfBirth: "2016-09-12",
    });
    await h.db
      .update(registration)
      .set({ status: "refunded" })
      .where(eq(registration.id, refundedReg));

    // 5. Single unique registration -> NOT a duplicate
    await enrolAtSchool(h, schoolA1, {
      fullName: "Nila Das",
      dateOfBirth: "2019-04-02",
    });

    const manager = await signInManager(h, { type: "global" });
    expect(
      await h.as(manager).listDuplicateRegistrations({
        competitionId: competitionA.id,
      })
    ).toMatchObject({ ok: true, groups: [] });
    expect(
      await h.as(manager).listDuplicateRegistrations({
        competitionId: competitionB.id,
      })
    ).toMatchObject({ ok: true, groups: [] });
  });

  it("never exposes identityHash, DOB, phone, email, address or guardian contact details", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const school = await registerSchoolForCompetition(
      h,
      competition.id,
      "Pinecrest School"
    );
    await enrolAtSchool(h, school, {
      fullName: "Aanya Rao",
      dateOfBirth: "2017-06-01",
      guardianName: "Kavita Secret Guardian",
      guardianPhone: "9999900011",
      guardianEmail: "secret.guardian@example.com",
      address: "99 Hidden Street, Pune",
    });
    const guardian = await verifiedGuardian(h, {
      name: "Kavita Secret Guardian",
      email: "secret.parent@example.com",
    });
    const child = await h.as(guardian.actor).addChild({
      fullName: "Aanya Rao",
      dateOfBirth: "2017-06-01",
      relationship: "parent",
    });
    if (!child.ok) throw new Error(child.error);
    const solo = await h
      .as(guardian.actor)
      .registerAsIndividual(guardianChildForm(competition, child.childId));
    if (!solo.ok) throw new Error(solo.error);

    const storedProfiles = await h.db
      .select({
        identityHash: participantProfile.identityHash,
        guardianEmailHash: participantProfile.guardianEmailHash,
      })
      .from(participantProfile);
    expect(storedProfiles.length).toBeGreaterThanOrEqual(2);

    const manager = await signInManager(h, {
      type: "competition",
      id: competition.id,
    });
    const result = await h.as(manager).listDuplicateRegistrations({
      competitionId: competition.id,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.groups).toHaveLength(1);

    const serialized = JSON.stringify(result);
    for (const profile of storedProfiles) {
      expect(serialized).not.toContain(profile.identityHash);
      if (profile.guardianEmailHash) {
        expect(serialized).not.toContain(profile.guardianEmailHash);
      }
    }
    for (const secret of [
      "identityHash",
      "dobCiphertext",
      "dateOfBirth",
      "guardianEmailHash",
      "2017-06-01",
      "9999900011",
      "9999900002",
      "secret.guardian@example.com",
      "secret.parent@example.com",
      "99 Hidden Street",
      "Kavita Secret Guardian",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("orders multiple groups deterministically, includes registrationNumber when confirmed, detects adult solo + school duplicates, and ignores cancelled or erased rows", async () => {
    const h = await createHarness();
    const competition = await openToIndividuals(h, {
      code: "PAWS27",
      name: "Paws 2027",
      ageGroups: ALL_AGE_GROUPS,
      ageCutoffDate: STUDENT_AGE_CUTOFF,
    });
    const schoolA = await registerSchoolForCompetition(
      h,
      competition.id,
      "Alpha College"
    );
    const schoolB = await registerSchoolForCompetition(
      h,
      competition.id,
      "Beta School"
    );

    // Group 1 (earliest): adult enrolled at school + registered solo (self)
    const adultSchoolReg = await enrolAtSchool(h, schoolA, {
      fullName: "Neha Kulkarni",
      dateOfBirth: "2006-05-10",
      phone: "9999900021",
      email: "neha.school@example.com",
      guardianName: undefined,
      guardianRelationship: undefined,
      guardianPhone: undefined,
      guardianEmail: undefined,
    });
    await h.db
      .update(registration)
      .set({ status: "confirmed", registrationNumber: "PAWS27-R-234567" })
      .where(eq(registration.id, adultSchoolReg));
    const adultSchoolTime = h.clock.now();

    h.clock.advance(60_000);
    const adultMember = await signInMember(h, {
      name: "Neha Kulkarni",
      email: "neha.self@example.com",
    });
    const adultSolo = await h.as(adultMember.actor).registerAsIndividual(
      adultForm(competition, {
        fullName: "NEHA  KULKARNI",
        dateOfBirth: "2006-05-10",
        phone: "9999900022",
      })
    );
    expect(adultSolo).toMatchObject({ ok: true, status: "pending_payment" });
    if (!adultSolo.ok) throw new Error(adultSolo.error);
    const adultSoloTime = h.clock.now();

    // Group 2 (later): two schools
    h.clock.advance(60_000);
    const secondChildA = await enrolAtSchool(h, schoolA, {
      fullName: "Arjun Joshi",
      dateOfBirth: "2018-02-15",
    });
    const secondChildATime = h.clock.now();

    h.clock.advance(60_000);
    const secondChildB = await enrolAtSchool(h, schoolB, {
      fullName: "Arjun Joshi",
      dateOfBirth: "2018-02-15",
    });
    const secondChildBTime = h.clock.now();

    // Cancelled duplicate -> excluded
    const cancelledReg = await enrolAtSchool(h, schoolA, {
      fullName: "Sana Ali",
      dateOfBirth: "2018-11-01",
    });
    await enrolAtSchool(h, schoolB, {
      fullName: "Sana Ali",
      dateOfBirth: "2018-11-01",
    });
    await h.db
      .update(registration)
      .set({ status: "cancelled" })
      .where(eq(registration.id, cancelledReg));

    // Erased profile -> excluded even if two profiles share an erased prefix
    const erasedRegA = await enrolAtSchool(h, schoolA, {
      fullName: "Erased Child",
      dateOfBirth: "2017-04-04",
    });
    await enrolAtSchool(h, schoolB, {
      fullName: "Erased Child",
      dateOfBirth: "2017-04-04",
    });
    const [erasedRegRow] = await h.db
      .select({ profileId: registration.participantProfileId })
      .from(registration)
      .where(eq(registration.id, erasedRegA));
    if (!erasedRegRow) throw new Error("Missing erased reg row");
    await h.db
      .update(participantProfile)
      .set({ identityHash: `erased:${erasedRegRow.profileId}` })
      .where(eq(participantProfile.id, erasedRegRow.profileId));

    const manager = await signInManager(h, {
      type: "competition",
      id: competition.id,
    });
    const result = await h.as(manager).listDuplicateRegistrations({
      competitionId: competition.id,
    });

    expect(result).toEqual({
      ok: true,
      competition: {
        id: competition.id,
        code: "PAWS27",
        name: "Paws 2027",
      },
      groups: [
        {
          groupIndex: 1,
          entries: [
            {
              registrationId: adultSchoolReg,
              registrationNumber: "PAWS27-R-234567",
              status: "confirmed",
              route: "institution",
              ownerKind: "institution",
              fullName: "Neha Kulkarni",
              ageGroupLabel: "Adults",
              institutionName: "Alpha College",
              institutionReference: schoolA.reference,
              createdAt: adultSchoolTime,
            },
            {
              registrationId: adultSolo.registrationId,
              registrationNumber: null,
              status: "pending_payment",
              route: "individual",
              ownerKind: "self",
              fullName: "NEHA KULKARNI",
              ageGroupLabel: "Adults",
              institutionName: null,
              institutionReference: null,
              createdAt: adultSoloTime,
            },
          ],
        },
        {
          groupIndex: 2,
          entries: [
            {
              registrationId: secondChildA,
              registrationNumber: null,
              status: "enrolled",
              route: "institution",
              ownerKind: "institution",
              fullName: "Arjun Joshi",
              ageGroupLabel: "6–9",
              institutionName: "Alpha College",
              institutionReference: schoolA.reference,
              createdAt: secondChildATime,
            },
            {
              registrationId: secondChildB,
              registrationNumber: null,
              status: "enrolled",
              route: "institution",
              ownerKind: "institution",
              fullName: "Arjun Joshi",
              ageGroupLabel: "6–9",
              institutionName: "Beta School",
              institutionReference: schoolB.reference,
              createdAt: secondChildBTime,
            },
          ],
        },
      ],
    });
  });
});
