import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import { registration } from "@/server/db/schema";
import { person } from "@/server/modules/campaigns/testing";
import { insertCertificate } from "@/server/modules/certificates/issue";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import {
  childForm,
  consentCompetition,
  guardianWithChild,
} from "@/server/modules/consent/testing";
import {
  registeredListing,
  signedInStaff as signedInDirectoryStaff,
  validListing,
} from "@/server/modules/directory/testing";
import {
  confirmedAdult,
  submittedImage,
} from "@/server/modules/entries/testing";
import { confirmedSchool } from "@/server/modules/institution-submissions/testing";
import {
  registeredInstitution,
  signedInStaff,
} from "@/server/modules/institutions/testing";
import {
  adultForm,
  openToIndividuals,
  signInMember,
} from "@/server/modules/participants/testing";
import { enrol, schoolWithStudents } from "@/server/modules/payments/testing";
import {
  openCompetition,
  registeredSchool,
} from "@/server/modules/registration/testing";
import {
  readyRound,
  schoolInJudging,
} from "@/server/modules/school-round/testing";
import { publishFixture } from "@/server/modules/surveys/testing";
import { EICAR_TEST_BYTES } from "@/test/eicar";
import { createHarness, type Harness } from "@/test/harness";
import { seedInstitution } from "@/test/institutions";

const steps = (h: Harness, actor: Actor) => h.as(actor).myNextSteps();
const codes = async (h: Harness, actor: Actor) =>
  (await steps(h, actor)).map(({ code }) => code);

describe("myNextSteps", () => {
  it("is only for the signed-in person", async () => {
    const h = await createHarness();
    await expect(steps(h, h.visitor())).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  describe("a new account", () => {
    it("is offered what is really open", async () => {
      const h = await createHarness();
      const { actor } = await signInMember(h);
      await h.settings.set("volunteers.applicationsOpen", false);
      expect(await codes(h, actor)).toEqual([
        "register_school",
        "add_organisation",
      ]);

      await h.settings.set("volunteers.applicationsOpen", true);
      await openToIndividuals(h);
      expect(await steps(h, actor)).toEqual([
        {
          code: "register_school",
          href: "/institutions/register",
          waiting: false,
        },
        { code: "find_competition", href: "/competitions", waiting: false },
        { code: "add_organisation", href: "/ngos/register", waiting: false },
        { code: "volunteer", href: "/dashboard/volunteer", waiting: false },
      ]);
    });

    it("is not told to look for a competition only schools can enter", async () => {
      const h = await createHarness();
      const { actor } = await signInMember(h);
      await openCompetition(h);
      expect(await codes(h, actor)).not.toContain("find_competition");
    });

    it("hears first about a competition closing within the week", async () => {
      const h = await createHarness();
      const { slug } = await openToIndividuals(h);
      const { actor } = await signInMember(h);
      expect(await codes(h, actor)).not.toContain("competition_closing");

      // The seed's registration closes 55 days from now.
      h.clock.advance({ days: 50 });
      const later = await h.signIn(await h.seed.member());
      const [first] = await steps(h, later);
      expect(first).toMatchObject({
        code: "competition_closing",
        href: `/competitions/${slug}`,
        target: "participant.register",
        dueAt: expect.any(Date),
      });

      h.clock.advance({ days: 6 });
      const tooLate = await h.signIn(await h.seed.member());
      expect(await codes(h, tooLate)).not.toContain("competition_closing");
      expect(await codes(h, tooLate)).not.toContain("find_competition");
    });

    it("offers nothing to staff, who have their own work", async () => {
      const h = await createHarness();
      await openToIndividuals(h);
      expect(await steps(h, await signedInStaff(h))).toEqual([]);
    });
  });

  describe("a school", () => {
    it("waits while FOA checks it, and says so", async () => {
      const h = await createHarness();
      const { actor } = await registeredInstitution(h);
      expect(await steps(h, actor)).toEqual([
        { code: "school_checking", href: "/institution", waiting: true },
      ]);
    });

    it("can register again when FOA sent it back", async () => {
      const h = await createHarness();
      const { actor, institutionId } = await registeredInstitution(h);
      const decided = await h.as(await signedInStaff(h)).decideInstitution({
        institutionId,
        decision: "reject",
        reason: "The PIN code doesn't match the city.",
      });
      expect(decided).toMatchObject({ ok: true });
      expect(await steps(h, actor)).toEqual([
        {
          code: "school_sent_back",
          href: "/institutions/register",
          waiting: false,
        },
      ]);
    });

    it("is told to wait, not to work, while it is suspended", async () => {
      const h = await createHarness();
      const { admin } = await seedInstitution(h, { status: "suspended" });
      expect(await steps(h, await h.signIn(admin))).toEqual([
        { code: "school_suspended", href: "/institution", waiting: true },
      ]);
    });

    it("enters an open competition once verified, and has nothing to do without one", async () => {
      const h = await createHarness();
      const { institution, admin } = await seedInstitution(h);
      const actor = await h.signIn(admin);
      expect(await steps(h, actor)).toEqual([]);

      const competition = await openCompetition(h);
      const [step, ...rest] = await steps(h, actor);
      expect(rest).toEqual([]);
      expect(step).toMatchObject({
        code: "enter_competition",
        href: `/institution/competitions?institution=${institution.id}`,
        waiting: false,
        target: "competition.enter",
        dueAt: expect.any(Date),
      });

      const entered = await h.as(actor).registerInstitutionForCompetition({
        institutionId: institution.id,
        competitionId: competition.id,
      });
      expect(entered).toMatchObject({ ok: true });
      expect(await codes(h, actor)).toEqual(["add_students"]);
    });

    it("goes from no students to declaring permission, confirming and sending entries", async () => {
      const h = await createHarness();
      const school = await registeredSchool(h, { declareParticipation: false });
      const { actor } = school.coordinator;
      const page = `/institution/registrations/${school.reference}?institution=${school.institutionId}`;
      expect(await steps(h, actor)).toMatchObject([
        { code: "add_students", href: page, target: "student.add" },
      ]);

      await enrol(h, school, 1);
      await enrol(h, school, 2);
      expect(await steps(h, actor)).toMatchObject([
        {
          code: "declare_permission",
          href: `${page}#participation-declaration`,
          count: 2,
        },
      ]);

      const declared = await h.as(actor).declareParticipation({
        institutionId: school.institutionId,
        registrationId: school.registrationId,
        documentId: school.declarationDocumentId!,
      });
      expect(declared).toMatchObject({ ok: true });
      expect(await steps(h, actor)).toMatchObject([
        {
          code: "confirm_students",
          href: page,
          count: 2,
          target: "fees.open",
          dueAt: expect.any(Date),
        },
      ]);
    });

    it("has entries to send once its students are confirmed, until sending closes", async () => {
      const h = await createHarness();
      const school = await confirmedSchool(h, { students: 2 });
      const { actor } = school.coordinator;
      expect(await steps(h, actor)).toMatchObject([
        {
          code: "send_school_entries",
          href: `/institution/registrations/${school.reference}/submissions?institution=${school.institutionId}`,
          count: 2,
          dueAt: expect.any(Date),
        },
      ]);
      await submittedImage(h, school.forStudent(1));
      expect(await steps(h, actor)).toMatchObject([
        { code: "send_school_entries", count: 1 },
      ]);
      h.clock.advance({ days: 81 });
      const later = await h.signIn(await userOf(h, school.coordinator.userId));
      expect(await codes(h, later)).not.toContain("send_school_entries");
    });

    it("finishes its school round, then has nothing left to do", async () => {
      const h = await createHarness();
      const world = await schoolInJudging(h);
      const { actor } = world.coordinator;
      expect(await steps(h, actor)).toMatchObject([
        {
          code: "finish_school_round",
          href: `/institution/registrations/${world.reference}/school-round?institution=${world.institutionId}`,
          dueAt: expect.any(Date),
        },
      ]);
      await readyRound(h, world);
      const finished = await h.as(actor).finaliseSchoolRound({
        ...world.ref,
        judgingAttested: true,
      });
      expect(finished).toMatchObject({ ok: true });
      expect(await steps(h, actor)).toEqual([]);
    });

    it("sees results and certificates while they are news", async () => {
      const h = await createHarness();
      const school = await confirmedSchool(h, { students: 1 });
      const { actor, userId } = school.coordinator;
      await publishFixture(h, school.competition.id);
      await issueCertificate(h, school.registrationIds[0]!);
      expect(await codes(h, actor)).toEqual(["results_out"]);

      await h.drain();
      expect(await steps(h, actor)).toEqual([
        {
          code: "school_certificates_ready",
          href: "/institution/certificates",
          waiting: false,
          count: 1,
        },
        {
          code: "results_out",
          href: `/competitions/${school.competition.slug}/results`,
          waiting: false,
        },
      ]);

      h.clock.advance({ days: 31 });
      const later = await h.signIn(await userOf(h, userId));
      expect(await steps(h, later)).toEqual([]);
    });

    it("isn't sent to type students' details while FOA can't confirm them", async () => {
      const h = await createHarness();
      const school = await registeredSchool(h);
      await h.settings.set(SCHOOL_CHILD_ROUTE, false);
      expect(await steps(h, school.coordinator.actor)).toMatchObject([
        { code: "students_paused", waiting: true },
      ]);
    });
  });

  describe("a participant", () => {
    it("pays, sends an entry and sends it again when the file fails", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const { actor } = await signInMember(h);
      const registered = await h
        .as(actor)
        .registerAsIndividual(adultForm(competition));
      if (!registered.ok) throw new Error(registered.error);
      expect(await steps(h, actor)).toMatchObject([
        {
          code: "pay_entry_fee",
          href: `/participant/registrations/${registered.registrationId}/pay`,
          waiting: false,
          dueAt: expect.any(Date),
        },
      ]);

      const entrant = await confirmedAdult(h);
      expect(await steps(h, entrant.actor)).toMatchObject([
        {
          code: "send_entry",
          href: `/participant/entries/new?registration=${entrant.registrationId}`,
          dueAt: expect.any(Date),
        },
      ]);
      const code = await submittedImage(h, entrant, {
        bytes: EICAR_TEST_BYTES,
      });
      // Nothing to do while the picture is being checked.
      expect(await steps(h, entrant.actor)).toEqual([]);
      await h.drain();
      expect(await steps(h, entrant.actor)).toMatchObject([
        { code: "fix_entry", href: `/participant/entries/${code}` },
      ]);
    });

    it("confirms a free place without a word about money", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h, { fee: 0n });
      const { actor } = await signInMember(h);
      const registered = await h
        .as(actor)
        .registerAsIndividual(adultForm(competition));
      expect(registered).toMatchObject({ ok: true });
      expect(await codes(h, actor)).toEqual(["confirm_entry"]);
    });

    it("isn't sent to pay once registration has closed", async () => {
      const h = await createHarness();
      const competition = await openToIndividuals(h);
      const { actor, userId } = await signInMember(h);
      await h.as(actor).registerAsIndividual(adultForm(competition));
      h.clock.advance({ days: 56 });
      const later = await h.signIn(await userOf(h, userId));
      expect(await steps(h, later)).toEqual([]);
    });
  });

  describe("a parent or guardian", () => {
    it("gives the consent a child's place waits for", async () => {
      const h = await createHarness();
      const competition = await consentCompetition(h);
      const family = await guardianWithChild(h, competition);
      expect(await steps(h, family.actor)).toMatchObject([
        {
          code: "give_consent",
          href: `/guardian/children/${family.childId}/consents`,
          waiting: false,
        },
      ]);
    });

    it("sees two children's places as one step to the page that names them", async () => {
      const h = await createHarness();
      const [step, ...rest] = await steps(h, await twoChildren(h));
      expect(rest).toEqual([]);
      expect(step).toMatchObject({
        code: "give_consent",
        href: "/participant",
        count: 2,
      });
      expect(JSON.stringify(step)).not.toMatch(/Kulkarni|Asha|Ravi/);
    });
  });

  it("has an invitation to answer until it is answered", async () => {
    const h = await createHarness();
    await h.settings.set("invitations.enabled", true);
    const competition = await consentCompetition(h, { fee: 0n });
    const entrant = await person(h, {
      name: "Asha Rao",
      email: "asha@example.test",
      registerFor: { competition },
    });
    const [place] = await h.as(entrant.actor).listMyRegistrations();
    await h
      .as(entrant.actor)
      .payForMyRegistration({ registrationId: place!.registrationId });
    await publishFixture(h, competition.id);
    await h.drain();
    const app = h.as(entrant.actor);
    expect(await steps(h, entrant.actor)).toContainEqual({
      code: "answer_invitation",
      href: "/dashboard/invitations",
      waiting: false,
      count: 1,
    });
    const [invitation] = await app.myCompetitionInvitations();
    await app.acceptCompetitionInvitation({
      invitationId: invitation!.id,
      action: invitation!.actions[0]!,
    });
    expect(await codes(h, entrant.actor)).not.toContain("answer_invitation");
  });

  it("follows an NGO's listing: being checked, sent back, sent again", async () => {
    const h = await createHarness();
    const { actor, listingId } = await registeredListing(h);
    expect(await steps(h, actor)).toEqual([
      {
        code: "listing_checking",
        href: `/organisation/${listingId}`,
        waiting: true,
      },
    ]);
    await h.as(await signedInDirectoryStaff(h)).rejectListing({
      listingId,
      reason: "We couldn't reach the phone number.",
    });
    expect(await steps(h, actor)).toEqual([
      {
        code: "listing_sent_back",
        href: `/organisation/${listingId}`,
        waiting: false,
      },
    ]);
    const again = await h.as(actor).registerListing(validListing());
    expect(again).toMatchObject({ ok: true });
    expect(await codes(h, actor)).toEqual(["listing_checking"]);
  });

  it("keeps the other steps when one part can't be read, and never says there is nothing to do", async () => {
    const h = await createHarness();
    const school = await schoolWithStudents(h, { students: 1 });
    const { actor: member } = await signInMember(h);
    await h.db.execute(
      sql`ALTER TABLE directory_listing RENAME TO directory_listing_gone`
    );
    await h.db.execute(sql`ALTER TABLE entry RENAME TO entry_gone`);
    expect(await steps(h, school.coordinator.actor)).toMatchObject([
      { code: "confirm_students", count: 1 },
    ]);
    await expect(steps(h, member)).rejects.toThrow("weren't read");
  });
});

async function userOf(h: Harness, id: string): Promise<{ email: string }> {
  const found = await h.db.query.user.findFirst({
    where: (user, { eq: is }) => is(user.id, id),
  });
  if (!found) throw new Error("No such user");
  return found;
}

async function issueCertificate(h: Harness, registrationId: string) {
  const [row] = await h.db
    .select()
    .from(registration)
    .where(eq(registration.id, registrationId));
  if (!row) throw new Error("No such registration");
  await insertCertificate(h.db, h.clock, {
    competitionId: row.competitionId,
    registrationId: row.id,
    participantProfileId: row.participantProfileId,
    type: "participation",
    awardLabel: null,
    awardPosition: null,
    nameSnapshot: "School Student",
  });
}

async function twoChildren(h: Harness) {
  const competition = await consentCompetition(h);
  const { account, childIds } = await h.seed.guardian({
    children: [
      { fullName: "Asha Kulkarni", age: 9 },
      { fullName: "Ravi Kulkarni", age: 10 },
    ],
  });
  const actor = await h.signIn(account);
  for (const childId of childIds) {
    const registered = await h
      .as(actor)
      .registerAsIndividual(childForm(competition, childId));
    if (!registered.ok) throw new Error(registered.error);
  }
  return actor;
}
