// Races on a guardian's no-account withdrawal (#408), from separate
// connections on real PostgreSQL (`pnpm test:pg`). Guesses at one code
// queue on its row (verify-code.ts, `for update`), so none is lost and a
// right code opens one session only. A withdrawal holds its session row
// (`for share`) and the child's profile (lockProfileSubject), so two at
// once record one event, and a session replaced meanwhile can't withdraw.

import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { solveProofOfWork } from "@/lib/proof-of-work";
import type { Actor } from "@/server/actor";
import {
  auditLog,
  consentEvent,
  participantProfile,
  registration,
} from "@/server/db/schema";
import { validRegistration } from "@/server/modules/institutions/testing";
import { guardianEmailHash } from "@/server/modules/registration/student-profile";
import { backfillGuardianEmailHashes } from "@/server/modules/registration/guardian-email-hashes";
import {
  AANYA,
  acceptSyntheticSchoolDeclaration,
  STUDENT_AGE_CUTOFF,
  STUDENT_AGE_GROUPS,
} from "@/server/modules/registration/testing";
import { createPgWorld, type PgWorld } from "@/test/pg";

let world: PgWorld;

beforeAll(() => {
  world = createPgWorld();
});

afterAll(async () => {
  await world?.close();
});

/** A competition code no earlier run in the shared database has used. */
function freshCode(): string {
  const letters = Array.from({ length: 5 }, () =>
    String.fromCharCode(65 + randomInt(26))
  ).join("");
  return `${letters}27`;
}

/**
 * A signed-out guardian on a network of its own, so reruns on the shared
 * database don't share the per-network code allowance.
 */
function visitor(): Actor {
  return {
    kind: "visitor",
    meta: {
      ip: `198.18.${randomInt(256)}.${randomInt(1, 255)}`,
      userAgent: "pg concurrency test",
    },
  };
}

/**
 * A verified school that declared participation for an open competition,
 * with one child enrolled under a fresh guardian email.
 */
async function enrolledChild() {
  const admin = await world.seed.member({ email: world.uniqueEmail() });
  const coordinator = world.as(await world.signedIn(admin));
  const school = await coordinator.registerInstitution(validRegistration());
  if (!school.ok) throw new Error("Could not register the fixture school");
  const { institutionId } = school;
  const reviewer = await world.seed.superAdmin({ email: world.uniqueEmail() });
  await world.seed.authenticator(reviewer);
  const verified = await world
    .as(await world.signedIn(reviewer, { secondFactor: true }))
    .decideInstitution({
      institutionId,
      decision: "verify",
      reason: "Synthetic institution review",
    });
  if (!verified.ok) throw new Error("Could not verify the fixture school");

  const code = freshCode();
  const competition = await world.seed.competition({
    status: "registration_open",
    participation: "institutions",
    code,
    name: `Guardian withdrawal race ${code}`,
    ageGroups: STUDENT_AGE_GROUPS,
    ageCutoffDate: STUDENT_AGE_CUTOFF,
  });
  const registered = await coordinator.registerInstitutionForCompetition({
    institutionId,
    competitionId: competition.id,
  });
  if (!registered.ok) throw new Error(registered.error);
  await acceptSyntheticSchoolDeclaration(world, coordinator, {
    institutionId,
    registrationId: registered.registrationId,
  });
  const email = world.uniqueEmail();
  const enrolled = await coordinator.enrolStudent({
    institutionId,
    reference: registered.reference,
    student: { ...AANYA, guardianEmail: email },
  });
  if (!enrolled.ok) throw new Error(enrolled.error);
  const [row] = await world.db
    .select({ childId: registration.participantProfileId })
    .from(registration)
    .where(eq(registration.id, enrolled.registrationId));
  return {
    email,
    emailHash: guardianEmailHash(world.deps.blindIndex, email),
    childId: row!.childId,
    competitionId: competition.id,
    guardian: world.as(visitor()),
  };
}

type Guardian = Awaited<ReturnType<typeof enrolledChild>>["guardian"];

/** Asks for a code after the human check, and returns the emailed code. */
async function requestCode(guardian: Guardian, email: string) {
  const challenge = await guardian.issueHumanCheckChallenge();
  const nonce = await solveProofOfWork(challenge);
  // The bot screen drops a form filled in under 3 seconds.
  world.clock.advance({ seconds: 5 });
  const requested = await guardian.requestGuardianWithdrawalCode({
    email,
    humanCheck: { token: challenge.token, nonce },
  });
  expect(requested).toEqual({ ok: true });
  const code = world.deps.email.codeFor(email);
  if (!code) throw new Error("No code was emailed");
  return code;
}

async function verifiedSession(guardian: Guardian, email: string) {
  const code = await requestCode(guardian, email);
  const verified = await guardian.verifyGuardianWithdrawalCode({
    email,
    code,
  });
  if (!verified.ok) throw new Error(verified.error);
  return verified.sessionToken;
}

const wrongFor = (code: string) => (code === "000000" ? "000001" : "000000");

it("indexes a legacy school profile even when another transaction locks it first", async () => {
  const { email, childId, guardian } = await enrolledChild();
  await world.db
    .update(participantProfile)
    .set({ guardianEmailHash: null })
    .where(eq(participantProfile.id, childId));
  const blocker = await world.sql.reserve();
  try {
    await blocker`begin`;
    await blocker`select 1 from participant_profile where id = ${childId} for update`;
    const backfill = backfillGuardianEmailHashes(world.deps);
    await Promise.race([
      world.waitForLockWaiters(1),
      backfill.then(() => {
        throw new Error("Backfill skipped a locked school profile");
      }),
    ]);
    await blocker`commit`;
    await backfill;
  } finally {
    await blocker`rollback`;
    blocker.release();
  }

  const sessionToken = await verifiedSession(guardian, email);
  expect(await guardian.viewGuardianWithdrawal({ sessionToken })).toMatchObject(
    {
      ok: true,
      children: [{ childId, participation: true }],
    }
  );
});

it("counts every wrong guess at one code made at once, then locks it", async () => {
  const { email, emailHash, guardian } = await enrolledChild();
  const code = await requestCode(guardian, email);
  const guess = (entered: string) =>
    guardian.verifyGuardianWithdrawalCode({ email, code: entered });
  for (const attemptsLeft of [4, 3]) {
    expect(await guess(wrongFor(code))).toEqual({
      ok: false,
      error: "wrong_code",
      attemptsLeft,
    });
  }

  // Another request holds the code's row, so four more guesses queue on
  // it and race once it lets go. Three tries are left for the four.
  const blocker = await world.sql.reserve();
  let results;
  try {
    await blocker`begin`;
    await blocker`select 1 from guardian_withdrawal_code where email_hash = ${emailHash} for update`;
    const guesses = Array.from({ length: 4 }, () => guess(wrongFor(code)));
    for (const each of guesses) each.catch(() => {});
    await world.waitForLockWaiters(4);
    await blocker`commit`;
    results = await Promise.all(guesses);
  } finally {
    blocker.release();
  }

  expect(
    results
      .flatMap((result) =>
        !result.ok && result.error === "wrong_code" ? [result.attemptsLeft] : []
      )
      .sort((a, b) => a - b)
  ).toEqual([0, 1, 2]);
  expect(
    results.filter((result) => !result.ok && result.error === "code_locked")
  ).toHaveLength(1);
  // Every guess counted: even the right code is refused now.
  expect(await guess(code)).toEqual({ ok: false, error: "code_locked" });
});

it("opens one session when the right code is entered twice at once", async () => {
  const { email, emailHash, guardian } = await enrolledChild();
  const code = await requestCode(guardian, email);

  const blocker = await world.sql.reserve();
  let results;
  try {
    await blocker`begin`;
    await blocker`select 1 from guardian_withdrawal_code where email_hash = ${emailHash} for update`;
    const attempts = [0, 1].map(() =>
      guardian.verifyGuardianWithdrawalCode({ email, code })
    );
    for (const each of attempts) each.catch(() => {});
    await world.waitForLockWaiters(2);
    await blocker`commit`;
    results = await Promise.all(attempts);
  } finally {
    blocker.release();
  }

  const opened = results.filter((result) => result.ok);
  expect(opened).toHaveLength(1);
  // The code was spent by the first: the second finds none to check.
  expect(results.filter((result) => !result.ok)).toEqual([
    { ok: false, error: "no_code" },
  ]);
  const [session] = opened;
  if (!session?.ok) throw new Error("Expected a session");
  expect(
    await guardian.viewGuardianWithdrawal({
      sessionToken: session.sessionToken,
    })
  ).toMatchObject({ ok: true, children: [{ participation: true }] });
});

it("records one withdrawal when the guardian withdraws twice at once", async () => {
  const { email, childId, competitionId, guardian } = await enrolledChild();
  const sessionToken = await verifiedSession(guardian, email);

  // Another request holds the child's profile, so both withdrawals queue
  // on it and race once it lets go.
  const blocker = await world.sql.reserve();
  let results;
  try {
    await blocker`begin`;
    await blocker`select 1 from participant_profile where id = ${childId} for no key update`;
    const withdrawals = [0, 1].map(() =>
      guardian.withdrawAsGuardian({
        sessionToken,
        childId,
        purpose: "participation",
      })
    );
    for (const each of withdrawals) each.catch(() => {});
    await world.waitForLockWaiters(2);
    await blocker`commit`;
    results = await Promise.all(withdrawals);
  } finally {
    blocker.release();
  }

  expect(results).toEqual(
    expect.arrayContaining([
      { ok: true, changed: true },
      { ok: true, changed: false },
    ])
  );
  const events = await world.db
    .select({ id: consentEvent.id })
    .from(consentEvent)
    .where(
      and(
        eq(consentEvent.subjectId, childId),
        eq(consentEvent.competitionId, competitionId),
        eq(consentEvent.purpose, "participation"),
        eq(consentEvent.action, "withdrawn")
      )
    );
  expect(events).toHaveLength(1);
  const audits = await world.db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "consent.guardian_email_withdrawal_recorded"),
        eq(auditLog.entityId, events[0]!.id)
      )
    );
  expect(audits).toHaveLength(1);
  expect(await guardian.viewGuardianWithdrawal({ sessionToken })).toMatchObject(
    { ok: true, children: [{ participation: false }] }
  );
});

it("refuses a withdrawal whose session is replaced while it waits", async () => {
  const { email, emailHash, childId, guardian } = await enrolledChild();
  const sessionToken = await verifiedSession(guardian, email);

  // Another request is replacing the session, as a new code request does
  // (request-code.ts), and hasn't committed yet.
  const blocker = await world.sql.reserve();
  let result;
  try {
    await blocker`begin`;
    await blocker`update guardian_withdrawal_code set session_token_hash = null where email_hash = ${emailHash}`;
    const withdrawing = guardian.withdrawAsGuardian({
      sessionToken,
      childId,
      purpose: "participation",
    });
    withdrawing.catch(() => {});
    await Promise.race([
      world.waitForLockWaiters(1),
      withdrawing.then(() => {
        throw new Error("The withdrawal didn't wait for its session's row");
      }),
    ]);
    await blocker`commit`;
    result = await withdrawing;
  } finally {
    blocker.release();
  }

  expect(result).toEqual({ ok: false, error: "not_verified" });
  const events = await world.db
    .select({ id: consentEvent.id })
    .from(consentEvent)
    .where(eq(consentEvent.subjectId, childId));
  expect(events).toHaveLength(0);
});
