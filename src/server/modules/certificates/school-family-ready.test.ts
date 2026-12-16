import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import {
  certificate,
  competition,
  consentLink,
  guardianLink,
  outbox,
  participantProfile,
  registration,
  user,
} from "@/server/db/schema";
import { LINK_CONTACT } from "@/server/modules/consent-links/repository";
import { scoringWorld } from "@/server/modules/judging/blind-testing";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import { PROFILE_PURPOSE } from "@/server/modules/registration/student-profile";
import { drainOutbox } from "@/server/outbox/relay";
import { emailSenderFor } from "@/server/ports/email-sender-for";
import { createHarness, type Harness } from "@/test/harness";
import { uuidv7 } from "@/server/ids";

const worker = { kind: "system", process: "worker" } as const;

function nonAuthEmails(h: Harness, since: number) {
  return h.email.sent
    .slice(since)
    .filter((m) => m.subject !== "Your Friends of Animals sign-in code");
}

async function publishAndIssueSchoolRelease(h: Harness) {
  const w = await scoringWorld(h);
  const comp = w.school.competition;

  // Add a separate institution_admin and also grant institution_admin to the existing coordinator
  // so we verify admin-only recipients and deduplication for dual-role users.
  const schoolAdmin = await h.seed.member({
    name: "Principal Menon",
    email: "principal-d8@example.test",
  });
  await h.seed.grant(schoolAdmin, {
    role: "institution_admin",
    scope: { type: "institution", id: w.school.institutionId },
  });
  const [coordUser] = await h.db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(eq(user.id, w.school.coordinator.userId));
  await h.seed.grant(
    { id: coordUser!.id },
    {
      role: "institution_admin",
      scope: { type: "institution", id: w.school.institutionId },
    }
  );

  for (const [actor, entryCode, score] of [
    [w.judge, w.code, 9],
    [w.otherJudge, w.otherCode, 6],
  ] as const) {
    const detail = await h
      .as(actor)
      .getBlindEntry({ roundId: w.roundId, entryCode });
    if (!detail.ok) throw new Error(detail.error);
    expect(
      await h.as(actor).saveScoreSheet({
        roundId: w.roundId,
        entryCode,
        baseVersion: detail.sheet.version,
        scores: Object.fromEntries(detail.criteria.map((c) => [c.id, score])),
      })
    ).toMatchObject({ ok: true });
  }
  h.clock.advance({ days: 20 });
  await h.drain();

  const manager = await signedInWith(h, managerOf(comp.id));
  const api = h.as(manager);
  expect(await api.lockJudgingRound({ roundId: w.roundId })).toMatchObject({
    ok: true,
  });

  const publishAt = new Date(
    h.clock.now().getTime() + 20 * 60_000
  ).toISOString();
  const prepared = await api.prepareResultsRelease({
    competitionId: comp.id,
    sourceRoundId: w.roundId,
    publishAt,
    deliveryNote: "Prizes will be dispatched to schools.",
  });
  if (!prepared.ok) throw new Error(prepared.error);

  const reviewer = h.as(await signedInWith(h, managerOf(comp.id)));
  expect(
    await reviewer.approveResultsRelease({
      competitionId: comp.id,
      releaseId: prepared.releaseId,
    })
  ).toMatchObject({ ok: true, status: "approved" });

  const [compRow] = await h.db
    .select({
      id: competition.id,
      name: competition.name,
      slug: competition.slug,
    })
    .from(competition)
    .where(eq(competition.id, comp.id));

  return {
    w,
    comp: compRow!,
    schoolAdmin,
    coordUser: coordUser!,
    releaseId: prepared.releaseId,
    publishAt,
  };
}

describe("certificate-ready notices for schools and school families (D8)", () => {
  it("notifies school admins/coordinators once all student PDFs render, notifies families with profile or verified consent-link email, skips families with none, and avoids duplicating linked guardian accounts", async () => {
    const h = await createHarness();
    const { w, comp, schoolAdmin, coordUser, releaseId, publishAt } =
      await publishAndIssueSchoolRelease(h);

    const regs = await h.db
      .select({
        registrationId: registration.id,
        profileId: registration.participantProfileId,
        institutionRegistrationId: registration.institutionRegistrationId,
        guardianEmail: participantProfile.guardianEmailCiphertext,
      })
      .from(registration)
      .innerJoin(
        participantProfile,
        eq(participantProfile.id, registration.participantProfileId)
      )
      .where(
        and(
          eq(registration.competitionId, comp.id),
          eq(registration.route, "institution"),
          eq(registration.status, "confirmed")
        )
      );
    expect(regs.length).toBeGreaterThanOrEqual(3);

    // Student 0: keeps profile guardian email (no guardian account).
    const profileGuardianEmail = h.deps.cipher.decrypt(
      PROFILE_PURPOSE.guardianEmail,
      regs[0]!.guardianEmail!
    );

    // Student 1: remove profile guardian contact, store a verified OTP consent_link email.
    const verifiedLinkEmail = "verified-link-guardian-d8@example.test";
    await h.db
      .update(participantProfile)
      .set({
        guardianNameCiphertext: null,
        guardianRelationship: null,
        guardianPhoneCiphertext: null,
        guardianEmailCiphertext: null,
        guardianEmailHash: null,
      })
      .where(eq(participantProfile.id, regs[1]!.profileId));
    const linkNow = h.clock.now();
    await h.db.insert(consentLink).values({
      id: uuidv7(linkNow),
      participantProfileId: regs[1]!.profileId,
      competitionId: comp.id,
      institutionRegistrationId: regs[1]!.institutionRegistrationId!,
      studentRegistrationId: regs[1]!.registrationId,
      channel: "email",
      contactCiphertext: h.deps.cipher.encrypt(LINK_CONTACT, verifiedLinkEmail),
      contactHash: h.deps.blindIndex.of(LINK_CONTACT, verifiedLinkEmail),
      tokenHash: `token-hash-d8-${regs[1]!.registrationId}`,
      status: "used",
      offeredUses: [],
      sentByUserId: coordUser.id,
      sentAt: linkNow,
      expiresAt: new Date(linkNow.getTime() + 7 * 24 * 60 * 60 * 1000),
      verifiedAt: linkNow,
      usedAt: linkNow,
      answers: {},
      updatedAt: linkNow,
    });

    // Student 2: remove profile guardian contact and give the minor a direct student email
    // to verify families without verified guardian contact are skipped cleanly and minors are never emailed directly.
    const minorOwnEmail = "minor-direct-d8@example.test";
    await h.db
      .update(participantProfile)
      .set({
        guardianNameCiphertext: null,
        guardianRelationship: null,
        guardianPhoneCiphertext: null,
        guardianEmailCiphertext: null,
        guardianEmailHash: null,
        emailCiphertext: h.deps.cipher.encrypt(
          PROFILE_PURPOSE.email,
          minorOwnEmail
        ),
        emailHash: h.deps.blindIndex.of(PROFILE_PURPOSE.email, minorOwnEmail),
      })
      .where(eq(participantProfile.id, regs[2]!.profileId));

    // If a 4th confirmed student exists, link a verified guardian account to ensure no duplicate family email.
    let linkedGuardianEmail: string | null = null;
    if (regs[3]) {
      const linkedGuardian = await h.seed.member({
        name: "Linked Guardian D8",
        email: "linked-guardian-d8@example.test",
      });
      linkedGuardianEmail = linkedGuardian.email;
      await h.db.insert(guardianLink).values({
        id: uuidv7(linkNow),
        guardianUserId: linkedGuardian.id,
        participantProfileId: regs[3].profileId,
        relationship: "Mother",
        verifiedAt: linkNow,
        createdAt: linkNow,
      });
    }

    // Publish release and issue certificates (without rendering PDFs yet).
    h.clock.set(new Date(publishAt));
    await drainOutbox(h.deps, { only: ["results.publish"] });
    await drainOutbox(h.deps, { only: ["certificates.issue"] });

    const issuedCerts = await h.db
      .select()
      .from(certificate)
      .where(eq(certificate.sourceReleaseId, releaseId));
    expect(issuedCerts.length).toBeGreaterThanOrEqual(3);

    const markBeforeRender = h.email.sent.length;

    // Render only the FIRST certificate: school must NOT be notified yet while other students' PDFs are pending.
    await h.as(worker).renderCertificate({ certificateId: issuedCerts[0]!.id });
    await drainOutbox(h.deps, {
      only: ["notifications.dispatch", "certificates.send_family_ready"],
    });
    expect(
      nonAuthEmails(h, markBeforeRender).filter(
        (m) =>
          (m.to === schoolAdmin.email || m.to === coordUser.email) &&
          /certificate/i.test(m.subject)
      )
    ).toEqual([]);

    // Drain the rest (all PDFs render + notifications dispatch).
    await h.drain();

    const sent = nonAuthEmails(h, markBeforeRender);

    // 1. School admins and coordinators each get exactly ONE certificate-ready email + ONE in-app message.
    for (const email of [schoolAdmin.email, coordUser.email]) {
      const schoolCertEmails = sent.filter(
        (m) => m.to === email && /certificate/i.test(m.subject)
      );
      expect(schoolCertEmails).toHaveLength(1);
      expect(schoolCertEmails[0]?.text).toContain(comp.name);
      expect(schoolCertEmails[0]?.text).toContain("/institution/certificates");
    }
    const adminInbox = await h.as(await h.signIn(schoolAdmin)).listInbox();
    expect(
      adminInbox.filter((item) => /certificate/i.test(item.title))
    ).toHaveLength(1);
    const coordInbox = await h.as(w.school.coordinator.actor).listInbox();
    expect(
      coordInbox.filter((item) => /certificate/i.test(item.title))
    ).toHaveLength(1);

    // 2. Family with guardian email on profile gets ONE certificate-ready email.
    const profileFamilyEmails = sent.filter(
      (m) => m.to === profileGuardianEmail && /certificate/i.test(m.subject)
    );
    expect(profileFamilyEmails).toHaveLength(1);
    expect(profileFamilyEmails[0]?.text).toContain(comp.name);

    // 3. Family without profile guardian email but with a verified consent_link email gets ONE email.
    const linkFamilyEmails = sent.filter(
      (m) => m.to === verifiedLinkEmail && /certificate/i.test(m.subject)
    );
    expect(linkFamilyEmails).toHaveLength(1);
    expect(linkFamilyEmails[0]?.text).toContain(comp.name);

    // 4. Family with no guardian contact is skipped cleanly; minor's own email gets nothing.
    expect(sent.filter((m) => m.to === minorOwnEmail)).toEqual([]);

    // 5. Linked guardian account receives certificates.ready once and NOT a duplicate family email.
    if (linkedGuardianEmail) {
      expect(
        sent.filter(
          (m) => m.to === linkedGuardianEmail && /certificate/i.test(m.subject)
        )
      ).toHaveLength(1);
    }

    // 6. No failed outbox rows; re-draining sends zero duplicates.
    const failedOutbox = await h.db
      .select()
      .from(outbox)
      .where(eq(outbox.status, "failed"));
    expect(failedOutbox).toEqual([]);

    const countAfterFirstDrain = h.email.sent.length;
    await h.drain();
    expect(h.email.sent.length).toBe(countAfterFirstDrain);
  });

  it("suppresses blocked production emails cleanly without retrying while still delivering school in-app notices", async () => {
    const h = await createHarness();
    const { comp, schoolAdmin, coordUser, releaseId, publishAt } =
      await publishAndIssueSchoolRelease(h);

    h.clock.set(new Date(publishAt));
    await drainOutbox(h.deps, { only: ["results.publish"] });
    await drainOutbox(h.deps, { only: ["certificates.issue"] });

    const prodDeps = {
      ...h.deps,
      email: emailSenderFor("production", h.email),
    };
    const issuedCerts = await h.db
      .select()
      .from(certificate)
      .where(eq(certificate.sourceReleaseId, releaseId));
    const app = createApp(prodDeps);
    for (const cert of issuedCerts) {
      await app.as(worker).renderCertificate({ certificateId: cert.id });
    }

    const mark = h.email.sent.length;
    await drainOutbox(prodDeps);

    // Disallowed certificate templates are never sent in production, and no outbox jobs stay pending/failed.
    expect(
      nonAuthEmails(h, mark).filter((m) => /certificate/i.test(m.subject))
    ).toEqual([]);
    const stuck = await h.db
      .select()
      .from(outbox)
      .where(
        and(eq(outbox.aggregateId, comp.id), eq(outbox.status, "pending"))
      );
    expect(
      stuck.filter(
        (r) =>
          r.eventType === "certificates.school_ready" ||
          r.eventType === "certificates.family_ready"
      )
    ).toEqual([]);

    // School admin & coordinator still receive their in-app certificate-ready notifications!
    const adminInbox = await h.as(await h.signIn(schoolAdmin)).listInbox();
    expect(
      adminInbox.filter((item) => /certificate/i.test(item.title))
    ).toHaveLength(1);
    const coordInbox = await h.as(await h.signIn(coordUser)).listInbox();
    expect(
      coordInbox.filter((item) => /certificate/i.test(item.title))
    ).toHaveLength(1);
  });
});
