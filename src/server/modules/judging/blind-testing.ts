// Harness-only helpers: the real admission, onboarding and assignment use cases.
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { PgWorld } from "@/test/pg";
import type { Harness } from "@/test/harness";
import {
  entry,
  registration,
  participantProfile,
  institution,
} from "../../db/schema";
import { PROFILE_PURPOSE } from "../registration/student-profile";
import { uuidv7 } from "../../ids";
import { SEED_SCORING_COMPETITION } from "../../seed/competitions";
import { SEED_SCORING } from "../../seed/scoring";
import { insertConsentDocumentVersion } from "../consent/insert-version";
import { appendConsentEvent } from "../consent/consents";
import { currentConsent } from "../consent/domain/consent-state";
import { lockProfileSubject, subjectEvents } from "../consent/repository";
import { publishNextVersion } from "../consent/testing";
import { schoolEntriesAtFoa, signedInVerifier } from "../verification/testing";
import { managerOf, signedInWith } from "./testing";

export async function isolatedScoringEntry(world: PgWorld) {
  const [preview] = await world.db
    .select({
      ageGroupId: registration.ageGroupId,
      discipline: entry.discipline,
    })
    .from(entry)
    .innerJoin(registration, eq(registration.id, entry.registrationId))
    .where(eq(entry.code, SEED_SCORING.entryCodes[0]));
  if (!preview) throw new Error("Missing scoring preview category");

  // Leave the shared preview entries untouched. The withdrawal in this race
  // is permanent evidence, and later concurrency tests need those entries.
  const guardian = await world.seed.member({ email: world.uniqueEmail() });
  const now = world.clock.now();
  const profileId = uuidv7(now);
  const registrationId = uuidv7(now);
  const id = uuidv7(now);
  const suffix = randomUUID().slice(0, 6).toUpperCase();
  const competitionId = SEED_SCORING_COMPETITION.id;
  const code = `${SEED_SCORING_COMPETITION.code}-E-${suffix}`;
  await world.db.transaction(async (tx) => {
    await tx.insert(participantProfile).values({
      id: profileId,
      ownerKind: "guardian",
      ownerUserId: guardian.id,
      fullName: "Synthetic scoring entrant",
      dobCiphertext: world.deps.cipher.encrypt(
        PROFILE_PURPOSE.dob,
        "2015-02-02"
      ),
      identityHash: randomUUID(),
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(registration).values({
      id: registrationId,
      participantProfileId: profileId,
      competitionId,
      ageGroupId: preview.ageGroupId,
      route: "individual",
      status: "confirmed",
      registrationNumber: `${SEED_SCORING_COMPETITION.code}-R-${suffix}`,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(entry).values({
      id,
      code,
      competitionId,
      registrationId,
      participantProfileId: profileId,
      discipline: preview.discipline,
      status: "foa_verified",
      title: "Synthetic scoring work",
      description: "Private fixture for the score and withdrawal race.",
      submittedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  });
  return { id, code, registrationId, profileId };
}

export async function recordParticipationWithdrawal(
  h: Harness,
  registrationId: string
) {
  const [entrant] = await h.db
    .select({
      profileId: registration.participantProfileId,
      competitionId: registration.competitionId,
    })
    .from(registration)
    .where(eq(registration.id, registrationId));
  if (!entrant) throw new Error("Missing registration fixture");
  const document = await publishNextVersion(h, "participation");
  const staff = await h.seed.member();
  const subject = {
    type: "participant_profile",
    id: entrant.profileId,
  } as const;
  await h.db.transaction(async (tx) => {
    await lockProfileSubject(tx, subject.id);
    const state = currentConsent(
      await subjectEvents(tx, subject, "participation", entrant.competitionId),
      "id"
    );
    await appendConsentEvent(
      tx,
      { db: tx, clock: h.clock, actor: h.visitor() },
      state,
      {
        subject,
        giverUserId: staff.id,
        action: "withdrawn",
        purpose: "participation",
        documentId: document.id,
        competitionId: entrant.competitionId,
        method: "staff_recorded",
      }
    );
  });
}

export async function withdrawJudgedEntry(h: Harness, entryId: string) {
  const [entrant] = await h.db
    .select({ registrationId: entry.registrationId })
    .from(entry)
    .where(eq(entry.id, entryId));
  if (!entrant) throw new Error("Missing judged entry fixture");
  await recordParticipationWithdrawal(h, entrant.registrationId);
  return entrant.registrationId;
}

export async function scoringWorld(h: Harness) {
  const school = await schoolEntriesAtFoa(h);
  const manager = await signedInWith(h, managerOf(school.competition.id));
  const staff = h.as(manager);
  const verifier = h.as(await signedInVerifier(h));
  const entryId = school.entryIds[1]!;
  const otherEntryId = school.entryIds[2]!;
  for (const id of [entryId, otherEntryId]) {
    const verified = await verifier.verifyEntry({ entryId: id });
    if (!verified.ok) throw new Error(JSON.stringify(verified));
  }
  const made = await staff.createJudgingRound({
    competitionId: school.competition.id,
    name: "Blind final",
    judgesPhysical: false,
  });
  if (!made.ok) throw new Error(made.error);
  const roundId = made.roundId;
  const admitted = await staff.admitToPool({
    roundId,
    entryIds: [entryId, otherEntryId],
  });
  if (!admitted.ok || admitted.admitted !== 2)
    throw new Error(JSON.stringify(admitted));
  const body = {
    short: [["Sample"]],
    sections: [
      { id: "rules", title: "Rules", blocks: [{ p: ["Sample terms"] }] },
    ],
  };
  const conduct = await insertConsentDocumentVersion(
    h.db,
    { now: h.clock.now(), publishedByUserId: null },
    { purpose: "judge_conduct", title: null, body, legalRevisionId: null }
  );
  const confidentiality = await insertConsentDocumentVersion(
    h.db,
    { now: h.clock.now(), publishedByUserId: null },
    {
      purpose: "judge_confidentiality",
      title: null,
      body,
      legalRevisionId: null,
    }
  );
  const scope = { type: "round", id: roundId } as const;
  const readyJudge = async (id: string) => {
    const user = await h.seed.member();
    await h.seed.grant(user, { role: "judge", scope });
    const actor = await h.signIn(user);
    const judge = h.as(actor);
    const terms = await judge.acceptJudgeTerms({
      roundId,
      conductDocumentId: conduct.id,
      confidentialityDocumentId: confidentiality.id,
    });
    if (!terms.ok) throw new Error(terms.error);
    const conflicts = await judge.declareConflicts({
      roundId,
      declaration: { none: true },
    });
    if (!conflicts.ok) throw new Error(conflicts.error);
    const assigned = await staff.assignEntries({
      roundId,
      judgeUserId: user.id,
      entryIds: [id],
    });
    if (!assigned.ok || assigned.assigned !== 1)
      throw new Error(JSON.stringify(assigned));
    return { actor, user };
  };
  const a = await readyJudge(entryId);
  const b = await readyJudge(otherEntryId);
  const newJudge = await signedInWith(h, { role: "judge", scope });
  const outsider = await signedInWith(h, {
    role: "judge",
    scope: { type: "global" },
  });
  const opened = await staff.openJudgingRound({ roundId });
  if (!opened.ok) throw new Error(opened.error);
  const [row] = await h.db
    .select({ code: entry.code })
    .from(entry)
    .where(eq(entry.id, entryId));
  const [other] = await h.db
    .select({ code: entry.code })
    .from(entry)
    .where(eq(entry.id, otherEntryId));
  return {
    school,
    roundId,
    entryId,
    otherEntryId,
    code: row!.code,
    otherCode: other!.code,
    judge: a.actor,
    judgeUser: a.user,
    otherJudge: b.actor,
    otherJudgeUser: b.user,
    newJudge,
    outsider,
    manager,
  };
}

/** Distinctive identity and metadata values that must not enter a blind projection. */
export async function identifiableWork(
  h: Harness,
  w: Awaited<ReturnType<typeof scoringWorld>>
) {
  const [work] = await h.db.select().from(entry).where(eq(entry.id, w.entryId));
  const [reg] = await h.db
    .select()
    .from(registration)
    .where(eq(registration.id, work!.registrationId));
  const [profile] = await h.db
    .select()
    .from(participantProfile)
    .where(eq(participantProfile.id, work!.participantProfileId));
  const title = "Aarav’s private title";
  const description = "Private description sentinel";
  const statement = "Private statement sentinel";
  await h.db
    .update(entry)
    .set({ title, description, statement })
    .where(eq(entry.id, w.entryId));
  await h.db
    .update(participantProfile)
    .set({
      fullName: "Aarav Sharma",
      city: "Pune",
      schoolName: "St. Mary's School",
    })
    .where(eq(participantProfile.id, work!.participantProfileId));
  await h.db
    .update(institution)
    .set({ name: "St. Mary's School", city: "Pune" })
    .where(eq(institution.id, w.school.institutionId));
  return [
    "Aarav Sharma",
    "St. Mary's School",
    "Pune",
    "guardian-1@example.test",
    work!.participantProfileId,
    reg!.registrationNumber!,
    reg!.id,
    profile!.guardianEmailCiphertext!,
    profile!.guardianPhoneCiphertext!,
    ...(
      [
        [PROFILE_PURPOSE.guardianName, profile!.guardianNameCiphertext],
        [PROFILE_PURPOSE.guardianEmail, profile!.guardianEmailCiphertext],
        [PROFILE_PURPOSE.guardianPhone, profile!.guardianPhoneCiphertext],
      ] as const
    ).flatMap(([purpose, ciphertext]) =>
      ciphertext ? [h.deps.cipher.decrypt(purpose, ciphertext)] : []
    ),
    title,
    description,
    statement,
  ];
}
