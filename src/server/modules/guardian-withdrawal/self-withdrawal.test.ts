import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import type { Actor } from "@/server/actor";
import {
  auditLog,
  consentEvent,
  guardianWithdrawalCode,
  participantProfile,
  registration,
} from "@/server/db/schema";
import {
  consentLinkWorld,
  deliveredToken,
  GUARDIAN_EMAIL,
} from "@/server/modules/consent-links/testing";
import { publicUse, schoolParticipationUse } from "@/server/modules/consent";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "@/server/modules/consent/domain/child-route-settings";
import { participationRefusals } from "@/server/modules/consent/participation-gate";
import { consentRows } from "@/server/modules/consent/testing";
import {
  guardianEmail,
  schoolWithStudents,
} from "@/server/modules/payments/testing";
import { createHarness, type Harness } from "@/test/harness";
import { solvedHumanCheck } from "@/test/human-check";

/** Asks for a code as `actor`, after passing the human check. */
async function requestCode(h: Harness, actor: Actor, email: string) {
  const humanCheck = await solvedHumanCheck(h, actor);
  return h.as(actor).requestGuardianWithdrawalCode({ email, humanCheck });
}

/** Requests and enters the emailed code; returns the verified session. */
async function verify(h: Harness, actor: Actor, email: string) {
  expect(await requestCode(h, actor, email)).toEqual({ ok: true });
  const code = h.email.codeFor(email);
  if (!code) throw new Error(`No code went to ${email}`);
  const verified = await h
    .as(actor)
    .verifyGuardianWithdrawalCode({ email, code });
  if (!verified.ok) throw new Error(`Verification failed: ${verified.error}`);
  return verified.sessionToken;
}

async function profileOf(h: Harness, registrationId: string) {
  const [row] = await h.db
    .select({ profileId: registration.participantProfileId })
    .from(registration)
    .where(eq(registration.id, registrationId));
  return row!.profileId;
}

it("lets a guardian with no account withdraw a school enrolment by emailed code", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 2 });
  const visitor = h.visitor();
  const sessionToken = await verify(h, visitor, guardianEmail(1));
  const profileId = await profileOf(h, school.registrationIds[0]!);

  expect(await h.as(visitor).viewGuardianWithdrawal({ sessionToken })).toEqual({
    ok: true,
    children: [
      {
        childId: profileId,
        firstName: "Student",
        schoolName: "Test School",
        participation: true,
        publicDisplay: false,
      },
    ],
    expiresAt: expect.any(Date),
  });

  expect(
    await h.as(visitor).withdrawAsGuardian({
      sessionToken,
      childId: profileId,
      purpose: "participation",
    })
  ).toEqual({ ok: true, changed: true });

  const [withdrawal] = (await consentRows(h)).events;
  expect(withdrawal).toMatchObject({
    subjectId: profileId,
    competitionId: school.competition.id,
    giverUserId: null,
    consentLinkId: null,
    purpose: "participation",
    action: "withdrawn",
    method: "email_code",
    documentId: school.declarationDocumentId,
  });
  expect(withdrawal?.giverContactHash).toEqual(expect.any(String));
  expect(
    await schoolParticipationUse(h.deps, {
      profileId,
      competitionId: school.competition.id,
      use: "judging",
    })
  ).toEqual({ allowed: false, reason: "withdrawn" });
});

it("lets a guardian withdraw by email before the school declaration is published", async () => {
  const h = await createHarness();
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  const school = await schoolWithStudents(h, {
    students: 1,
    declareParticipation: false,
    publishDeclaration: false,
  });
  const visitor = h.visitor();
  const sessionToken = await verify(h, visitor, guardianEmail(1));
  const childId = await profileOf(h, school.registrationIds[0]!);
  const withdrawal = { sessionToken, childId, purpose: "participation" };
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: false,
  });
  expect(
    await h.as(visitor).viewGuardianWithdrawal({ sessionToken })
  ).toMatchObject({
    ok: true,
    children: [{ childId, participation: false }],
  });
});

it("answers every address alike and shows a verified address only its own children", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 2 });
  const visitor = h.visitor();
  const before = h.errors.reported.length;

  // Recorded, unknown, and one whose email fails: the same answer.
  expect(await requestCode(h, visitor, guardianEmail(1))).toEqual({ ok: true });
  expect(await requestCode(h, visitor, "nobody@example.test")).toEqual({
    ok: true,
  });
  h.email.failNext(1);
  expect(await requestCode(h, visitor, guardianEmail(2))).toEqual({ ok: true });
  expect(h.errors.reported).toHaveLength(before + 1);
  expect(
    JSON.stringify(
      h.errors.reported.map(({ message, tags, extra }) => ({
        message,
        tags,
        extra,
      }))
    )
  ).not.toContain(guardianEmail(2));
  expect(h.email.codeFor(guardianEmail(2))).toBeUndefined();

  // The unknown address gets a code too, and finds nothing behind it.
  const nobody = await verify(h, visitor, "nobody@example.test");
  expect(
    await h.as(visitor).viewGuardianWithdrawal({ sessionToken: nobody })
  ).toMatchObject({ ok: true, children: [] });

  // Another guardian's child can't be withdrawn through this session.
  const sessionToken = await verify(h, visitor, " Guardian-1@Example.TEST ");
  const otherChild = await profileOf(h, school.registrationIds[1]!);
  for (const token of [sessionToken, nobody]) {
    expect(
      await h.as(visitor).withdrawAsGuardian({
        sessionToken: token,
        childId: otherChild,
        purpose: "participation",
      })
    ).toEqual({ ok: false, error: "not_found" });
  }
  expect((await consentRows(h)).events).toHaveLength(0);
});

it("refuses wrong, expired, locked and replaced codes", async () => {
  const h = await createHarness();
  await schoolWithStudents(h, { students: 1 });
  const visitor = h.visitor();
  const email = guardianEmail(1);
  const guardian = h.as(visitor);
  const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

  expect(
    await guardian.verifyGuardianWithdrawalCode({ email, code: "123456" })
  ).toEqual({ ok: false, error: "no_code" });

  // Ten minutes, then the code is spent.
  await requestCode(h, visitor, email);
  const expired = h.email.codeFor(email)!;
  h.clock.advance({ minutes: 10 });
  expect(
    await guardian.verifyGuardianWithdrawalCode({ email, code: expired })
  ).toEqual({ ok: false, error: "code_expired" });

  // Five wrong tries lock the code, even for the right one.
  await requestCode(h, visitor, email);
  const locked = h.email.codeFor(email)!;
  for (const attemptsLeft of [4, 3, 2, 1, 0]) {
    expect(
      await guardian.verifyGuardianWithdrawalCode({
        email,
        code: wrong(locked),
      })
    ).toEqual({ ok: false, error: "wrong_code", attemptsLeft });
  }
  expect(
    await guardian.verifyGuardianWithdrawalCode({ email, code: locked })
  ).toEqual({ ok: false, error: "code_locked" });

  // A new code replaces the old one and its tries.
  await requestCode(h, visitor, email);
  const fresh = h.email.codeFor(email)!;
  await requestCode(h, visitor, email);
  const latest = h.email.codeFor(email)!;
  if (fresh !== latest) {
    expect(
      await guardian.verifyGuardianWithdrawalCode({ email, code: fresh })
    ).toEqual({ ok: false, error: "wrong_code", attemptsLeft: 4 });
  }
  const verified = await guardian.verifyGuardianWithdrawalCode({
    email,
    code: ` ${latest.slice(0, 3)} ${latest.slice(3)} `,
  });
  expect(verified).toMatchObject({ ok: true });
  // A right code works once.
  expect(
    await guardian.verifyGuardianWithdrawalCode({ email, code: latest })
  ).toEqual({ ok: false, error: "no_code" });

  // The verified window lasts 15 minutes.
  if (!verified.ok) throw new Error("unreachable");
  h.clock.advance({ minutes: 15 });
  expect(
    await guardian.viewGuardianWithdrawal({
      sessionToken: verified.sessionToken,
    })
  ).toEqual({ ok: false, error: "not_verified" });
});

it("needs the human check and limits codes per address and per network", async () => {
  const h = await createHarness();
  const visitor = h.visitor({ ip: "203.0.113.7" });
  const guardian = h.as(visitor);

  expect(
    await guardian.requestGuardianWithdrawalCode({ email: guardianEmail(1) })
  ).toEqual({ ok: false, error: "human_check_failed" });
  const proof = await solvedHumanCheck(h, visitor);
  expect(
    await guardian.requestGuardianWithdrawalCode({
      email: "not an address",
      humanCheck: proof,
    })
  ).toEqual({ ok: false, error: "invalid_input", fields: ["email"] });
  expect(
    await guardian.requestGuardianWithdrawalCode({
      email: guardianEmail(1),
      humanCheck: proof,
    })
  ).toEqual({ ok: true });
  expect(
    await guardian.requestGuardianWithdrawalCode({
      email: guardianEmail(1),
      humanCheck: proof,
    })
  ).toEqual({ ok: false, error: "human_check_failed" });

  for (let n = 2; n <= 5; n++) {
    expect(await requestCode(h, visitor, guardianEmail(1))).toEqual({
      ok: true,
    });
  }
  // The sixth code to one address in an hour waits, from any network.
  expect(
    await requestCode(h, h.visitor({ ip: "198.51.100.9" }), guardianEmail(1))
  ).toMatchObject({ ok: false, error: "rate_limited" });

  // Ten codes from one network in an hour, to any addresses.
  for (let n = 2; n <= 6; n++) {
    expect(await requestCode(h, visitor, guardianEmail(n))).toEqual({
      ok: true,
    });
  }
  expect(await requestCode(h, visitor, guardianEmail(7))).toMatchObject({
    ok: false,
    error: "rate_limited",
    retryAfter: expect.any(Date),
  });
  expect(h.email.codeFor(guardianEmail(7))).toBeUndefined();
});

it("shows FOA contact instead where codes can't be emailed", async () => {
  // Production today: emailSenderReady("production") is false (#388).
  for (const h of [
    await createHarness({ appEnv: "production", emailReady: false }),
    await createHarness({ emailReady: false }),
  ]) {
    const visitor = h.visitor();
    expect(await h.as(visitor).guardianWithdrawalAvailable()).toBe(false);
    expect(await requestCode(h, visitor, guardianEmail(1))).toEqual({
      ok: false,
      error: "email_unavailable",
    });
    expect(await h.db.$count(guardianWithdrawalCode)).toBe(0);
  }
  const h = await createHarness();
  expect(await h.as(h.visitor()).guardianWithdrawalAvailable()).toBe(true);
});

it("withdraws link-given public display while both child routes are paused", async () => {
  const h = await createHarness();
  const world = await consentLinkWorld(h);
  expect(await world.coordinator.sendConsentLink(world.send)).toMatchObject({
    ok: true,
  });
  await h.drain();
  const token = deliveredToken(h);
  const linkVisitor = h.as(h.visitor());
  await linkVisitor.sendConsentLinkCode({ token });
  const linkSession = await linkVisitor.verifyConsentLinkCode({
    token,
    code: h.email.codeFor(GUARDIAN_EMAIL)!,
  });
  if (!linkSession.ok) throw new Error("Synthetic link verification failed");
  expect(
    await linkVisitor.answerConsentLink({
      token,
      sessionToken: linkSession.sessionToken,
      answers: { public_display: "give", social_media: "decline" },
    })
  ).toEqual({ ok: true });
  const scope = {
    profileId: world.studentId,
    competitionId: world.competition.id,
    use: "gallery" as const,
  };
  expect(await publicUse(h.deps, scope)).not.toBeNull();

  await h.settings.set(INDIVIDUAL_CHILD_ROUTE, false);
  await h.settings.set(SCHOOL_CHILD_ROUTE, false);
  const visitor = h.visitor();
  const sessionToken = await verify(h, visitor, GUARDIAN_EMAIL);
  // The link's address gave display consent; the enrolment has another.
  expect(
    await h.as(visitor).viewGuardianWithdrawal({ sessionToken })
  ).toMatchObject({
    ok: true,
    children: [
      {
        childId: world.studentId,
        firstName: "Aanya",
        schoolName: "Test School",
        participation: false,
        publicDisplay: true,
      },
    ],
  });
  const withdrawal = {
    sessionToken,
    childId: world.studentId,
    purpose: "public_display" as const,
  };
  expect(
    await h
      .as(visitor)
      .withdrawAsGuardian({ ...withdrawal, purpose: "participation" })
  ).toEqual({ ok: true, changed: false });
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await publicUse(h.deps, scope)).toBeNull();
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: false,
  });

  const events = await h.db
    .select()
    .from(consentEvent)
    .where(eq(consentEvent.purpose, "public_display"))
    .orderBy(consentEvent.id);
  expect(
    events.map(({ action, method, documentId, giverContactHash }) => ({
      action,
      method,
      documentId,
      sameContact: giverContactHash === events[0]!.giverContactHash,
    }))
  ).toEqual([
    {
      action: "given",
      method: "otp_link",
      documentId: world.documents.public_display.id,
      sameContact: true,
    },
    {
      action: "withdrawn",
      method: "email_code",
      documentId: world.documents.public_display.id,
      sameContact: true,
    },
  ]);
  const { outbox } = await consentRows(h);
  expect(outbox).toContainEqual(
    expect.objectContaining({ eventType: "consent.withdrawn" })
  );
  const [audit] = await h.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, "consent.guardian_email_withdrawal_recorded"));
  expect(audit).toMatchObject({
    actorKind: "visitor",
    actorUserId: null,
    ip: null,
    entityId: events[1]!.id,
    after: {
      competitionId: world.competition.id,
      documentId: world.documents.public_display.id,
      documentVersion: world.documents.public_display.version,
      purpose: "public_display",
      method: "email_code",
    },
  });
});

it("blocks a withdrawn enrolment downstream and leaves phone-only families to staff", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 2 });
  const [first, second] = school.registrationIds;
  const phoneOnly = await profileOf(h, second!);
  await h.db
    .update(participantProfile)
    .set({ guardianEmailCiphertext: null, guardianEmailHash: null })
    .where(eq(participantProfile.id, phoneOnly));
  const visitor = h.visitor();

  const phoneOnlySession = await verify(h, visitor, guardianEmail(2));
  expect(
    await h
      .as(visitor)
      .viewGuardianWithdrawal({ sessionToken: phoneOnlySession })
  ).toMatchObject({ ok: true, children: [] });

  const sessionToken = await verify(h, visitor, guardianEmail(1));
  const childId = await profileOf(h, first!);
  const withdrawal = {
    sessionToken,
    childId,
    purpose: "participation" as const,
  };
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: true,
  });
  expect(await h.as(visitor).withdrawAsGuardian(withdrawal)).toEqual({
    ok: true,
    changed: false,
  });
  expect(
    await h.as(visitor).viewGuardianWithdrawal({ sessionToken })
  ).toMatchObject({
    ok: true,
    children: [{ childId, participation: false, publicDisplay: false }],
  });
  expect(
    await participationRefusals(h.db, h.deps, school.registrationIds)
  ).toEqual(new Map([[first, "participation_withdrawn"]]));
  expect((await consentRows(h)).events).toHaveLength(1);
});

it("names malformed input, and answers a well-formed address with no code like any other", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 1 });
  const visitor = h.visitor();
  const guardian = h.as(visitor);
  const email = guardianEmail(1);

  expect(
    await guardian.verifyGuardianWithdrawalCode({ email: "nope", code: "1" })
  ).toEqual({ ok: false, error: "invalid_input", fields: ["email", "code"] });
  // Recorded or not, an address with no code gets the same answer.
  for (const address of [email, "nobody@example.test"]) {
    expect(
      await guardian.verifyGuardianWithdrawalCode({
        email: address,
        code: "123456",
      })
    ).toEqual({ ok: false, error: "no_code" });
  }

  // Something that can't be a code costs no try.
  await requestCode(h, visitor, email);
  const code = h.email.codeFor(email)!;
  expect(
    await guardian.verifyGuardianWithdrawalCode({ email, code: "12-34-56" })
  ).toEqual({ ok: false, error: "invalid_input", fields: ["code"] });
  expect(
    await guardian.verifyGuardianWithdrawalCode({
      email,
      code: code === "000000" ? "000001" : "000000",
    })
  ).toEqual({ ok: false, error: "wrong_code", attemptsLeft: 4 });

  const verified = await guardian.verifyGuardianWithdrawalCode({
    email,
    code,
  });
  if (!verified.ok) throw new Error(verified.error);
  expect(
    await guardian.withdrawAsGuardian({
      sessionToken: verified.sessionToken,
      childId: "not-a-child",
      purpose: "everything",
    })
  ).toEqual({
    ok: false,
    error: "invalid_input",
    fields: ["childId", "purpose"],
  });
  expect(
    await guardian.withdrawAsGuardian({
      sessionToken: verified.sessionToken,
      childId: await profileOf(h, school.registrationIds[0]!),
      purpose: "participation",
    })
  ).toEqual({ ok: true, changed: true });
});

it("is not open to the platform's own processes, and needs a live session", async () => {
  const h = await createHarness();
  const system = h.as({ kind: "system", process: "worker" });
  await expect(
    system.requestGuardianWithdrawalCode({ email: guardianEmail(1) })
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    system.verifyGuardianWithdrawalCode({ email: guardianEmail(1), code: "1" })
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    system.viewGuardianWithdrawal({ sessionToken: "x" })
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    system.withdrawAsGuardian({
      sessionToken: "x",
      childId: crypto.randomUUID(),
      purpose: "participation",
    })
  ).rejects.toMatchObject({ code: "forbidden" });

  const visitor = h.as(h.visitor());
  expect(await visitor.viewGuardianWithdrawal({})).toEqual({
    ok: false,
    error: "not_verified",
  });
  expect(
    await visitor.withdrawAsGuardian({
      sessionToken: "A".repeat(43),
      childId: crypto.randomUUID(),
      purpose: "participation",
    })
  ).toEqual({ ok: false, error: "not_verified" });
});

it("ends a verified session early, so its token no longer withdraws", async () => {
  const h = await createHarness();
  const school = await schoolWithStudents(h, { students: 1 });
  const visitor = h.visitor();
  const sessionToken = await verify(h, visitor, guardianEmail(1));
  const guardian = h.as(visitor);

  expect(await guardian.endGuardianWithdrawalSession({ sessionToken })).toEqual(
    { ok: true }
  );
  expect(await guardian.viewGuardianWithdrawal({ sessionToken })).toEqual({
    ok: false,
    error: "not_verified",
  });
  expect(
    await guardian.withdrawAsGuardian({
      sessionToken,
      childId: await profileOf(h, school.registrationIds[0]!),
      purpose: "participation",
    })
  ).toEqual({ ok: false, error: "not_verified" });
  // Ending an unknown or ended session is harmless.
  expect(await guardian.endGuardianWithdrawalSession({ sessionToken })).toEqual(
    { ok: true }
  );
  expect(await guardian.endGuardianWithdrawalSession({})).toEqual({ ok: true });
  expect(await h.db.$count(guardianWithdrawalCode)).toBe(0);
});
