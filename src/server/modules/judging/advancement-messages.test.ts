import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  competition,
  entry,
  participantProfile,
  registration,
  user,
} from "@/server/db/schema";
import {
  confirmedAdult,
  submittedImage,
} from "@/server/modules/entries/testing";
import { adultForm } from "@/server/modules/participants/testing";
import { PROFILE_PURPOSE } from "@/server/modules/registration/student-profile";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "@/server/modules/verification/testing";
import { createHarness, type Harness } from "@/test/harness";

import { scoringWorld } from "./blind-testing";
import { managerOf, signedInWith } from "./testing";

function nonAuthEmails(h: Harness, since: number) {
  return h.email.sent
    .slice(since)
    .filter((m) => m.subject !== "Your Friends of Animals sign-in code");
}

async function completeAndLockRound(
  h: Harness,
  roundId: string,
  manager: Parameters<Harness["as"]>[0],
  entries: {
    judge: Parameters<Harness["as"]>[0];
    code: string;
    score: number;
  }[]
) {
  for (const { judge, code, score } of entries) {
    const actor = h.as(judge);
    const detail = await actor.getBlindEntry({ roundId, entryCode: code });
    if (!detail.ok) throw new Error(detail.error);
    const saved = await actor.saveScoreSheet({
      roundId,
      entryCode: code,
      baseVersion: 0,
      scores: Object.fromEntries(detail.criteria.map((c) => [c.id, score])),
    });
    if (!saved.ok) throw new Error(JSON.stringify(saved));
  }
  const locked = await h.as(manager).lockJudgingRound({ roundId });
  if (!locked.ok) throw new Error(JSON.stringify(locked));
}

describe("FoA round advancement notices (D6)", () => {
  it("notifies admitted school families and the school once, and skips non-admitted entries and initial rounds", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);

    // Initial round admission (inside scoringWorld) should not send advancement notices.
    await h.drain();
    const initialAdvancements = h.email.sent.filter((m) =>
      /advanced|moved up|next round/i.test(m.subject)
    );
    expect(initialAdvancements).toEqual([]);

    // Decrypt the two students' guardian emails so we can check who hears.
    const guardianEmailOf = async (entryId: string) => {
      const [row] = await h.db
        .select({ email: participantProfile.guardianEmailCiphertext })
        .from(entry)
        .innerJoin(
          participantProfile,
          eq(participantProfile.id, entry.participantProfileId)
        )
        .where(eq(entry.id, entryId));
      return row?.email
        ? h.deps.cipher.decrypt(PROFILE_PURPOSE.guardianEmail, row.email)
        : null;
    };
    const finalistEmail = await guardianEmailOf(w.entryId);
    const notFinalistEmail = await guardianEmailOf(w.otherEntryId);
    expect(finalistEmail).toBeTruthy();
    expect(notFinalistEmail).toBeTruthy();
    expect(finalistEmail).not.toBe(notFinalistEmail);

    await completeAndLockRound(h, w.roundId, w.manager, [
      { judge: w.judge, code: w.code, score: 8 },
      { judge: w.otherJudge, code: w.otherCode, score: 6 },
    ]);
    const tagged = await staff.tagRoundOutcomes({
      roundId: w.roundId,
      tags: [
        {
          entryId: w.entryId,
          outcome: "finalist",
          awardPosition: null,
          suitableForAuction: false,
        },
        {
          entryId: w.otherEntryId,
          outcome: "special_mention",
          awardPosition: null,
          suitableForAuction: false,
        },
      ],
    });
    expect(tagged).toMatchObject({ ok: true });

    const next = await staff.createJudgingRound({
      competitionId: w.school.competition.id,
      name: "State Final",
      level: "state",
      judgesPhysical: false,
      entrySource: "round_finalists",
      sourceRoundId: w.roundId,
    });
    if (!next.ok) throw new Error(next.error);

    const mark = h.email.sent.length;
    const admitted = await staff.admitToPool({
      roundId: next.roundId,
      entryIds: [w.entryId, w.otherEntryId],
    });
    expect(admitted).toMatchObject({ ok: true, admitted: 1 });
    await h.drain();

    const sent = nonAuthEmails(h, mark);
    // Admitted student's family gets exactly one email naming the round and entry code.
    const familyEmails = sent.filter((m) => m.to === finalistEmail);
    expect(familyEmails).toHaveLength(1);
    expect(familyEmails[0]?.text).toContain("State Final");
    expect(familyEmails[0]?.text).toContain(w.code);
    // Non-admitted student's family gets nothing.
    expect(sent.filter((m) => m.to === notFinalistEmail)).toEqual([]);

    const [coordUser] = await h.db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, w.school.coordinator.userId));
    expect(coordUser?.email).toBeTruthy();

    // School coordinator (and admin if distinct) gets one school advancement notice.
    const schoolEmails = sent.filter((m) => m.to === coordUser!.email);
    expect(schoolEmails).toHaveLength(1);
    expect(schoolEmails[0]?.text).toContain("State Final");
    expect(await h.as(w.school.coordinator.actor).listInbox()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining("State Final"),
        }),
      ])
    );

    // Re-running admitToPool emits nothing extra.
    const mark2 = h.email.sent.length;
    expect(await staff.admitToPool({ roundId: next.roundId })).toMatchObject({
      ok: true,
      admitted: 0,
      alreadyAdmitted: 1,
    });
    await h.drain();
    expect(nonAuthEmails(h, mark2)).toEqual([]);
  });

  it("sends one school notice when multiple students from the same school advance, and never emails a minor directly when guardian email is missing", async () => {
    const h = await createHarness();
    const w = await scoringWorld(h);
    const staff = h.as(w.manager);

    // Strip guardian contact from student 2 and add a student email to prove minor fallback never fires.
    const [entry2] = await h.db
      .select({ profileId: entry.participantProfileId })
      .from(entry)
      .where(eq(entry.id, w.otherEntryId));
    await h.db
      .update(participantProfile)
      .set({
        guardianRelationship: null,
        guardianNameCiphertext: null,
        guardianPhoneCiphertext: null,
        guardianEmailCiphertext: null,
        guardianEmailHash: null,
        emailCiphertext: h.deps.cipher.encrypt(
          PROFILE_PURPOSE.email,
          "minor-direct@example.test"
        ),
      })
      .where(eq(participantProfile.id, entry2!.profileId));

    await completeAndLockRound(h, w.roundId, w.manager, [
      { judge: w.judge, code: w.code, score: 9 },
      { judge: w.otherJudge, code: w.otherCode, score: 8 },
    ]);
    await staff.tagRoundOutcomes({
      roundId: w.roundId,
      tags: [
        {
          entryId: w.entryId,
          outcome: "finalist",
          awardPosition: null,
          suitableForAuction: false,
        },
        {
          entryId: w.otherEntryId,
          outcome: "finalist",
          awardPosition: null,
          suitableForAuction: false,
        },
      ],
    });
    const next = await staff.createJudgingRound({
      competitionId: w.school.competition.id,
      name: "National Round",
      level: "national",
      judgesPhysical: false,
      entrySource: "round_finalists",
      sourceRoundId: w.roundId,
    });
    if (!next.ok) throw new Error(next.error);

    await h.drain();
    const mark = h.email.sent.length;
    expect(await staff.admitToPool({ roundId: next.roundId })).toMatchObject({
      ok: true,
      admitted: 2,
    });
    await h.drain();

    const sent = nonAuthEmails(h, mark);
    // Minor without guardian contact is never emailed directly.
    expect(sent.filter((m) => m.to === "minor-direct@example.test")).toEqual(
      []
    );
    const [coordUser] = await h.db
      .select({ email: user.email })
      .from(user)
      .where(eq(user.id, w.school.coordinator.userId));
    // School still receives ONE deduplicated notice reporting both advancing entries.
    const schoolEmails = sent.filter((m) => m.to === coordUser!.email);
    expect(schoolEmails).toHaveLength(1);
    expect(schoolEmails[0]?.text).toContain("2");
    expect(schoolEmails[0]?.text).toContain("National Round");
  });

  it("notifies solo adults and minor guardians (with teen inbox-only) when their entry advances", async () => {
    const h = await createHarness();
    // Create an adult solo entry in an individuals competition.
    const adult = await confirmedAdult(h, {
      fee: 0n,
      participationMode: "individuals_only",
      disciplines: ["photography"],
      ageGroups: [
        { label: "6–12", minAge: 6, maxAge: 12 },
        { label: "13–17", minAge: 13, maxAge: 17 },
        { label: "Adults", minAge: 18, maxAge: 99 },
      ],
    });
    const adultCode = await submittedImage(h, adult);
    await h.drain();
    const adultEntryId = await entryIdOf(h, adultCode);

    // Add a 15-year-old teen with verified guardian to the same competition.
    const teenUser = await h.seed.member({
      name: "Meera Nair",
      email: "meera-teen@example.test",
    });
    const family = await h.seed.guardian({
      name: "Suresh Nair",
      email: "suresh-guardian@example.test",
      children: [{ fullName: "Meera Nair", age: 15, loginUserId: teenUser.id }],
    });
    const parentActor = await h.signIn(family.account);
    const {
      fullName: _n,
      dateOfBirth: _d,
      ...form
    } = adultForm(adult.competition);
    const regTeen = await h
      .as(parentActor)
      .registerAsIndividual({ ...form, forChildId: family.childIds[0]! });
    if (!regTeen.ok) throw new Error(JSON.stringify(regTeen));
    const paidTeen = await h
      .as(parentActor)
      .payForMyRegistration({ registrationId: regTeen.registrationId });
    if (!paidTeen.ok) throw new Error(JSON.stringify(paidTeen));
    const teenCode = await submittedImage(h, {
      ...adult,
      actor: parentActor,
      registrationId: regTeen.registrationId,
      registrationNumber:
        paidTeen.kind === "confirmed_free" ? paidTeen.registrationNumber : "",
      ageGroupId: adult.ageGroupId,
    });
    await h.drain();
    const teenEntryId = await entryIdOf(h, teenCode);

    // Publish rubric so closing submissions moves directly to foa_judging.
    const manager = await signedInWith(h, managerOf(adult.competition.id));
    const staff = h.as(manager);
    const draft = await staff.createRubricDraft({
      competitionId: adult.competition.id,
      discipline: "photography",
    });
    if (!draft.ok) throw new Error(draft.error);
    expect(
      await staff.publishRubric({ rubricId: draft.rubric.id })
    ).toMatchObject({ ok: true });

    // Advance competition to foa_judging and verify both entries.
    await closeSubmissions(h, 101);
    const [compRow] = await h.db
      .select({ status: competition.status })
      .from(competition)
      .where(eq(competition.id, adult.competition.id));
    expect(compRow?.status).toBe("foa_judging");
    const verifier = h.as(await signedInVerifier(h));
    expect(await verifier.verifyEntry({ entryId: adultEntryId })).toMatchObject(
      {
        ok: true,
      }
    );
    expect(await verifier.verifyEntry({ entryId: teenEntryId })).toMatchObject({
      ok: true,
    });

    // Score round 1, tag both finalists, admit to round 2.
    const r1 = await staff.createJudgingRound({
      competitionId: adult.competition.id,
      name: "City Round",
      level: "city_district",
      judgesPhysical: false,
    });
    if (!r1.ok) throw new Error(r1.error);
    expect(
      await staff.admitToPool({
        roundId: r1.roundId,
        entryIds: [adultEntryId, teenEntryId],
      })
    ).toMatchObject({ ok: true, admitted: 2 });

    // Lock round 1 after scoring with one judge.
    const judgeUser = await h.seed.member();
    await h.seed.grant(judgeUser, {
      role: "judge",
      scope: { type: "round", id: r1.roundId },
    });
    const judgeActor = await h.signIn(judgeUser);
    const { insertConsentDocumentVersion } =
      await import("@/server/modules/consent/insert-version");
    const docBody = {
      short: [["Terms"]],
      sections: [{ id: "s", title: "S", blocks: [{ p: ["T"] }] }],
    };
    const conduct = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_conduct",
        title: null,
        body: docBody,
        legalRevisionId: null,
      }
    );
    const conf = await insertConsentDocumentVersion(
      h.db,
      { now: h.clock.now(), publishedByUserId: null },
      {
        purpose: "judge_confidentiality",
        title: null,
        body: docBody,
        legalRevisionId: null,
      }
    );
    await h.as(judgeActor).acceptJudgeTerms({
      roundId: r1.roundId,
      conductDocumentId: conduct.id,
      confidentialityDocumentId: conf.id,
    });
    await h.as(judgeActor).declareConflicts({
      roundId: r1.roundId,
      declaration: { none: true },
    });
    await staff.assignEntries({
      roundId: r1.roundId,
      judgeUserId: judgeUser.id,
      entryIds: [adultEntryId, teenEntryId],
    });
    await staff.openJudgingRound({ roundId: r1.roundId });
    await completeAndLockRound(h, r1.roundId, manager, [
      { judge: judgeActor, code: adultCode, score: 9 },
      { judge: judgeActor, code: teenCode, score: 8 },
    ]);
    await staff.tagRoundOutcomes({
      roundId: r1.roundId,
      tags: [
        {
          entryId: adultEntryId,
          outcome: "finalist",
          awardPosition: null,
          suitableForAuction: false,
        },
        {
          entryId: teenEntryId,
          outcome: "finalist",
          awardPosition: null,
          suitableForAuction: false,
        },
      ],
    });
    const r2 = await staff.createJudgingRound({
      competitionId: adult.competition.id,
      name: "Grand Final",
      level: "global",
      judgesPhysical: false,
      entrySource: "round_finalists",
      sourceRoundId: r1.roundId,
    });
    if (!r2.ok) throw new Error(r2.error);

    await h.drain();
    const mark = h.email.sent.length;
    expect(await staff.admitToPool({ roundId: r2.roundId })).toMatchObject({
      ok: true,
      admitted: 2,
    });
    await h.drain();

    const sent = nonAuthEmails(h, mark);
    // Adult receives email + inbox notice.
    const adultEmails = sent.filter((m) => m.to === adult.email);
    expect(adultEmails).toHaveLength(1);
    expect(adultEmails[0]?.text).toContain("Grand Final");
    expect(adultEmails[0]?.text).toContain(adultCode);
    expect(await h.as(adult.actor).listInbox()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining("Grand Final"),
        }),
      ])
    );

    // Minor's verified guardian receives email + inbox; teen receives inbox only (no email).
    const guardianEmails = sent.filter(
      (m) => m.to === "suresh-guardian@example.test"
    );
    expect(guardianEmails).toHaveLength(1);
    expect(guardianEmails[0]?.text).toContain("Meera Nair");
    expect(guardianEmails[0]?.text).toContain("Grand Final");
    expect(guardianEmails[0]?.text).toContain(teenCode);
    expect(sent.filter((m) => m.to === "meera-teen@example.test")).toEqual([]);
    expect(await h.as(parentActor).listInbox()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining("Grand Final"),
        }),
      ])
    );
    expect(await h.as(await h.signIn(teenUser)).listInbox()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.stringContaining("Grand Final"),
        }),
      ])
    );
    // Ensure registration table import is exercised cleanly.
    const [regCheck] = await h.db
      .select({ id: registration.id })
      .from(registration)
      .where(eq(registration.id, regTeen.registrationId));
    expect(regCheck?.id).toBe(regTeen.registrationId);
  });
});
