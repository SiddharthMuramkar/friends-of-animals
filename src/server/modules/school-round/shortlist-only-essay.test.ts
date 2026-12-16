import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import {
  auditLog,
  competition,
  entry,
  entryFile,
  entryTransition,
  fileAsset,
  outbox,
  schoolRoundDeclaration,
  schoolRoundPick,
} from "@/server/db/schema";
import { DomainError } from "@/server/errors";
import type { Discipline } from "@/server/modules/competitions/domain/vocabulary";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { essayOf, PDF } from "@/server/modules/entries/testing";
import {
  globalManager,
  managerOf,
  signedInWith,
} from "@/server/modules/judging/testing";
import {
  enrol,
  guardianEmail,
  setInstitutionFee,
} from "@/server/modules/payments/testing";
import { registeredSchool } from "@/server/modules/registration/testing";
import { unconfiguredScanner } from "@/server/ports/malware-scanner";
import { unconfiguredStorage } from "@/server/ports/storage";
import { sanitizeEssayBody } from "@/server/rich-text/essay";
import type { SeedCompetitionOptions } from "@/server/seed/competitions";
import { createHarness, type Harness } from "@/test/harness";

import { SHORTLIST_ONLY_DECLARATIONS_VERSION } from "./domain/shortlist-only";
import {
  ALL_DECLARATIONS,
  anotherSchool,
  pastShortlistDeadline,
  schoolInJudging,
  setShortlistLimits,
  shortlistOnlySchool,
} from "./testing";

// Invisible characters, by name, so none sits in this file.
const ZWSP = String.fromCodePoint(0x200b);
const ZWJ = String.fromCodePoint(0x200d);
const POP = String.fromCodePoint(0x202c);
const RLO = String.fromCodePoint(0x202e);

async function approveSchoolRouteInTest(h: Harness) {
  const owner = h.as(await h.signIn(await h.seed.superAdmin()));
  expect(
    await owner.changeSetting({
      key: SCHOOL_CHILD_ROUTE,
      value: true,
      signOffIssue: 502,
    })
  ).toEqual({ ok: true, changed: true });
}

async function enterJudgingFor(
  h: Harness,
  competitionId: string,
  disciplines: readonly Discipline[]
) {
  const manager = await signedInWith(h, globalManager);
  for (const discipline of disciplines) {
    const draft = await h
      .as(manager)
      .createRubricDraft({ competitionId, discipline });
    if (!draft.ok) throw new Error(`createRubricDraft: ${draft.error}`);
    const published = await h
      .as(manager)
      .publishRubric({ rubricId: draft.rubric.id });
    if (!published.ok) throw new Error(`publishRubric: ${published.error}`);
  }
  await h.drain();
  h.clock.advance({ days: 81 });
  await h.drain();
}

async function shortlistOnlyEssaySchool(
  h: Harness,
  {
    code = "ESSAY27",
    students = 2,
    unconfirmed = 0,
    disciplines = ["essay"] as Discipline[],
    categories,
    beforeJudging,
  }: {
    code?: string;
    students?: number;
    unconfirmed?: number;
    disciplines?: Discipline[];
    categories?: SeedCompetitionOptions["categories"];
    beforeJudging?: (competitionId: string) => Promise<void>;
  } = {}
) {
  const school = await registeredSchool(h, {
    competition: {
      code,
      disciplines,
      ...(categories ? { categories } : {}),
    },
  });
  await setInstitutionFee(h, school, 0n);
  const registrationIds: string[] = [];
  for (let n = 1; n <= students; n++) {
    registrationIds.push(await enrol(h, school, n));
  }
  const paid = await h.as(school.coordinator.actor).payInstitutionFees({
    institutionId: school.institutionId,
    reference: school.reference,
  });
  if (!paid.ok) throw new Error(`payInstitutionFees: ${JSON.stringify(paid)}`);
  const unconfirmedIds: string[] = [];
  for (let n = 1; n <= unconfirmed; n++) {
    unconfirmedIds.push(await enrol(h, school, students + n));
  }
  await h.drain();
  await h.db
    .update(competition)
    .set({ digitalScope: "shortlist_only" })
    .where(eq(competition.id, school.competition.id));
  await beforeJudging?.(school.competition.id);
  await enterJudgingFor(h, school.competition.id, disciplines);
  return {
    ...school,
    registrationIds,
    unconfirmedIds,
    ref: { institutionId: school.institutionId, reference: school.reference },
  };
}

async function submittedEvents(h: Harness, entryId: string) {
  const rows = await h.db
    .select({ eventId: outbox.eventId })
    .from(outbox)
    .where(
      and(
        eq(outbox.eventType, "entry.submitted"),
        eq(outbox.aggregateId, entryId)
      )
    );
  return [...new Set(rows.map((row) => row.eventId))];
}

describe("submitShortlistedEssayText under shortlist-only scope", () => {
  it("submits a typed essay in production with essay_pdf off, stores it school_shortlisted with audit and emits one family receipt", async () => {
    const h = await createHarness();
    const school = await shortlistOnlyEssaySchool(h, { students: 2 });
    await approveSchoolRouteInTest(h);
    const productionCoordinator = createApp({
      ...h.deps,
      appEnv: "production",
      storage: unconfiguredStorage,
      scanner: unconfiguredScanner,
    }).as(school.coordinator.actor);
    const sentBefore = h.email.sent.length;

    const result = await productionCoordinator.submitShortlistedEssayText({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      title: "Water bowls on our street",
      description: "How neighbours care for community dogs in summer.",
      statement: "Written during our school kindness week.",
      essay:
        "Our lane has six dogs.\nThey wait near the banyan tree.\n\nWe fill their water bowls every morning.",
      position: 1,
      declarations: ALL_DECLARATIONS,
    });

    expect(result).toEqual({
      ok: true,
      entryCode: expect.stringMatching(/^ESSAY27-E-[0-9A-HJKMNP-TV-Z]{6}$/),
      status: "school_shortlisted",
    });
    if (!result.ok) return;

    const [row] = await h.db.select().from(entry);
    expect(row).toMatchObject({
      code: result.entryCode,
      status: "school_shortlisted",
      registrationId: school.registrationIds[0],
      discipline: "essay",
      title: "Water bowls on our street",
      description: "How neighbours care for community dogs in summer.",
      statement: "Written during our school kindness week.",
      createdByUserId: school.coordinator.userId,
      submittedAt: null,
    });
    const [file] = await h.db
      .select()
      .from(entryFile)
      .where(eq(entryFile.entryId, row!.id));
    expect(file).toMatchObject({
      attemptNumber: 1,
      kind: "text",
      status: "live",
      fileAssetId: null,
      wordCount: 18,
      becameLiveAt: h.clock.now(),
      essayBody: {
        paragraphs: [
          ["Our lane has six dogs.", "They wait near the banyan tree."],
          ["We fill their water bowls every morning."],
        ],
      },
    });
    expect(await h.db.select().from(fileAsset)).toEqual([]);
    expect(h.scanner.scans).toBe(0);

    expect(
      await h.db
        .select({
          from: entryTransition.fromStatus,
          to: entryTransition.toStatus,
          trigger: entryTransition.trigger,
          actorUserId: entryTransition.actorUserId,
        })
        .from(entryTransition)
        .orderBy(asc(entryTransition.sequence))
    ).toEqual([
      {
        from: null,
        to: "school_shortlisted",
        trigger: "shortlisted_entry_created",
        actorUserId: school.coordinator.userId,
      },
    ]);
    const audits = await h.db
      .select({ action: auditLog.action, entityId: auditLog.entityId })
      .from(auditLog)
      .where(eq(auditLog.actorUserId, school.coordinator.userId));
    expect(audits).toEqual(
      expect.arrayContaining([
        { action: "entry.created", entityId: row!.id },
        { action: "entry_file.status_changed", entityId: file!.id },
      ])
    );
    expect(
      await h.db
        .select({
          entryId: schoolRoundPick.entryId,
          position: schoolRoundPick.position,
        })
        .from(schoolRoundPick)
    ).toEqual([{ entryId: row!.id, position: 1 }]);
    expect(
      await h.db
        .select({
          declarations: schoolRoundDeclaration.declarations,
          statementVersion: schoolRoundDeclaration.statementVersion,
          declaredByUserId: schoolRoundDeclaration.declaredByUserId,
        })
        .from(schoolRoundDeclaration)
    ).toEqual([
      {
        declarations: ALL_DECLARATIONS,
        statementVersion: SHORTLIST_ONLY_DECLARATIONS_VERSION,
        declaredByUserId: school.coordinator.userId,
      },
    ]);

    // Exactly one entry.submitted event and family receipt without minor's title.
    expect(await submittedEvents(h, row!.id)).toHaveLength(1);
    await h.drain();
    const receipts = h.email.sent.slice(sentBefore);
    expect(receipts.map((mail) => mail.to)).toEqual([guardianEmail(1)]);
    expect(receipts[0]!.subject).toContain(result.entryCode);
    expect(receipts[0]!.text).toContain(result.entryCode);
    expect(receipts[0]!.text).toContain("Student A Rao");
    expect(receipts[0]!.text).toContain("Test School");
    expect(receipts[0]!.text).not.toContain("Water bowls on our street");

    // School round view exposes the live typed essay so edits prefill it.
    const view = await productionCoordinator.getSchoolRound(school.ref);
    if (!view.ok) throw new Error(view.error);
    expect(view.round.students[0]).toMatchObject({
      registrationId: school.registrationIds[0],
      entry: {
        code: result.entryCode,
        status: "school_shortlisted",
        upload: "live",
        hasLiveFile: true,
        position: 1,
        essay: {
          body: file!.essayBody,
          wordCount: 18,
        },
      },
    });
  });

  it("updates and replaces a typed essay while open or overdue without sending a duplicate receipt, and promotes immediately on finalise", async () => {
    const h = await createHarness();
    const school = await shortlistOnlyEssaySchool(h, { students: 2 });
    const coordinator = h.as(school.coordinator.actor);
    const sentBefore = h.email.sent.length;

    const first = await coordinator.submitShortlistedEssayText({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      title: "First title",
      description: "First description.",
      essay: "First draft of our essay.",
      position: 1,
      declarations: ALL_DECLARATIONS,
    });
    if (!first.ok) throw new Error(JSON.stringify(first));
    await h.drain();

    const [created] = await h.db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.code, first.entryCode));
    expect(await submittedEvents(h, created!.id)).toHaveLength(1);

    // Advance past shortlist deadline so the round is overdue (still editable).
    await pastShortlistDeadline(h);
    const beforeUpdateEmailCount = h.email.sent.length;
    const updated = await coordinator.submitShortlistedEssayText({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      title: "Revised title",
      description: "Revised description.",
      statement: "Updated statement.",
      essay:
        "<script>alert(1)</script> " +
        RLO +
        "safe" +
        POP +
        "\u0007 " +
        ZWJ +
        "text\n\nSecond paragraph here.",
      position: 2,
      declarations: ALL_DECLARATIONS,
    });

    expect(updated).toEqual({
      ok: true,
      entryCode: first.entryCode,
      status: "school_shortlisted",
    });
    await h.drain();

    // Still only one entry.submitted event and zero new emails after update.
    expect(await submittedEvents(h, created!.id)).toHaveLength(1);
    expect(h.email.sent.slice(beforeUpdateEmailCount)).toEqual([]);
    expect(
      h.email.sent
        .slice(sentBefore)
        .filter((mail) => mail.to === guardianEmail(1))
    ).toHaveLength(1);

    const [row] = await h.db
      .select()
      .from(entry)
      .where(eq(entry.id, created!.id));
    expect(row).toMatchObject({
      title: "Revised title",
      description: "Revised description.",
      statement: "Updated statement.",
      status: "school_shortlisted",
    });
    const files = await h.db
      .select({
        attemptNumber: entryFile.attemptNumber,
        status: entryFile.status,
        essayBody: entryFile.essayBody,
      })
      .from(entryFile)
      .where(eq(entryFile.entryId, created!.id))
      .orderBy(asc(entryFile.attemptNumber));
    expect(files).toEqual([
      {
        attemptNumber: 1,
        status: "superseded",
        essayBody: { paragraphs: [["First draft of our essay."]] },
      },
      {
        attemptNumber: 2,
        status: "live",
        essayBody: {
          paragraphs: [
            ["<script>alert(1)</script> safe " + ZWJ + "text"],
            ["Second paragraph here."],
          ],
        },
      },
    ]);
    expect(files[1]!.essayBody).toEqual(sanitizeEssayBody(files[1]!.essayBody));

    expect(
      await h.db
        .select({ position: schoolRoundPick.position })
        .from(schoolRoundPick)
        .where(eq(schoolRoundPick.entryId, created!.id))
    ).toEqual([{ position: 2 }]);

    // Finalising promotes the live typed essay to FOA right away.
    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "English teacher" }],
    });
    await coordinator.certifyConduct(school.ref);
    expect(
      await coordinator.finaliseSchoolRound({
        ...school.ref,
        judgingAttested: true,
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });
    const [promoted] = await h.db
      .select({ status: entry.status })
      .from(entry)
      .where(eq(entry.id, created!.id));
    expect(promoted?.status).toBe("submitted_to_foa");
  });

  it("lets a typed essay supersede a pending PDF upload and promotes immediately when retrying a failed PDF after finalisation", async () => {
    const h = await createHarness();
    const school = await shortlistOnlyEssaySchool(h, { students: 2 });
    const coordinator = h.as(school.coordinator.actor);

    // Student 1: pending PDF upload replaced by typed essay before scan completes.
    const started1 = await coordinator.startShortlistedEntry({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      file: { name: "essay.pdf", type: "application/pdf", size: PDF.length },
      restartPendingUpload: true,
    });
    if (!started1.ok) throw new Error(JSON.stringify(started1));
    await h.storage.put(started1.uploadUrl, PDF, started1.headers);
    const pdf1 = await coordinator.completeShortlistedEntry({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      fileId: started1.fileId,
      title: "PDF title",
      description: "PDF description",
      position: null,
      declarations: ALL_DECLARATIONS,
    });
    if (!pdf1.ok) throw new Error(JSON.stringify(pdf1));

    const typed1 = await coordinator.submitShortlistedEssayText({
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      title: "Typed replacement",
      description: "Typed description",
      essay: "Typed essay taking over from pending PDF.",
      position: 1,
      declarations: ALL_DECLARATIONS,
    });
    expect(typed1).toEqual({
      ok: true,
      entryCode: pdf1.entryCode,
      status: "school_shortlisted",
    });
    // Draining the superseded PDF job must not emit a duplicate receipt.
    await h.drain();

    // Student 2: failed PDF upload, round finalised, then retried with typed essay.
    h.media.failNext(1, "media_decode_failed");
    const started2 = await coordinator.startShortlistedEntry({
      ...school.ref,
      registrationId: school.registrationIds[1]!,
      discipline: "essay",
      file: { name: "bad.pdf", type: "application/pdf", size: PDF.length },
      restartPendingUpload: true,
    });
    if (!started2.ok) throw new Error(JSON.stringify(started2));
    await h.storage.put(started2.uploadUrl, PDF, started2.headers);
    const pdf2 = await coordinator.completeShortlistedEntry({
      ...school.ref,
      registrationId: school.registrationIds[1]!,
      discipline: "essay",
      fileId: started2.fileId,
      title: "Broken PDF",
      description: "Will fail processing",
      position: null,
      declarations: ALL_DECLARATIONS,
    });
    if (!pdf2.ok) throw new Error(JSON.stringify(pdf2));
    await h.drain();

    const [entry1] = await h.db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.code, pdf1.entryCode));
    const [entry2] = await h.db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.code, pdf2.entryCode));
    expect(await submittedEvents(h, entry1!.id)).toHaveLength(1);
    expect(await submittedEvents(h, entry2!.id)).toEqual([]);

    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "English teacher" }],
    });
    await coordinator.certifyConduct(school.ref);
    await coordinator.finaliseSchoolRound({
      ...school.ref,
      judgingAttested: true,
    });
    await h.drain();

    const retried2 = await coordinator.submitShortlistedEssayText({
      ...school.ref,
      registrationId: school.registrationIds[1]!,
      discipline: "essay",
      title: "Recovered as typed essay",
      description: "Typed after PDF failed",
      essay: "This essay replaces the unreadable PDF after finalisation.",
      position: null,
      declarations: ALL_DECLARATIONS,
    });
    expect(retried2).toEqual({
      ok: true,
      entryCode: pdf2.entryCode,
      status: "submitted_to_foa",
    });
    expect(await submittedEvents(h, entry2!.id)).toHaveLength(1);
  });

  it("refuses invalid essay text, missing declarations and shortlist limit violations", async () => {
    const h = await createHarness();
    const school = await shortlistOnlyEssaySchool(h, { students: 2 });
    await setShortlistLimits(h, school.competition.id, {
      shortlistSize: 1,
      positions: 1,
    });
    const coordinator = h.as(school.coordinator.actor);
    const base = {
      ...school.ref,
      registrationId: school.registrationIds[0]!,
      discipline: "essay",
      title: "Title",
      description: "Short description.",
      position: null as number | null,
      declarations: ALL_DECLARATIONS,
    };

    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        essay: "  \n\t " + ZWSP + " --- ... ",
      })
    ).toEqual({ ok: false, error: "empty" });
    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        essay: essayOf(1501),
      })
    ).toEqual({ ok: false, error: "too_many_words" });
    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        essay: "x".repeat(20_001),
      })
    ).toEqual({ ok: false, error: "too_long" });
    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        essay: "Valid essay.",
        declarations: ["original_work", "bogus"],
      })
    ).toEqual({
      ok: false,
      error: "declarations_invalid",
      missing: [
        "faithful_reproduction",
        "participation_covered",
        "physical_work_kept",
      ],
      unknown: ["bogus"],
    });
    expect(await h.db.select().from(entry)).toEqual([]);

    // Fill the single shortlist slot with position 1.
    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        essay: "Valid essay for student 1.",
        position: 1,
      })
    ).toMatchObject({ ok: true, status: "school_shortlisted" });

    // Second student overflows the category's shortlist size.
    expect(
      await coordinator.submitShortlistedEssayText({
        ...base,
        registrationId: school.registrationIds[1]!,
        essay: "Valid essay for student 2.",
        position: null,
      })
    ).toEqual({
      ok: false,
      error: "shortlist_invalid",
      problems: [{ code: "shortlist_full", limit: 1, count: 2 }],
    });
  });

  it("refuses non-essay contests, disallowed age-group categories (D2), all-participants scope, unconfirmed students, wrong school, outsiders and finalised/closed rounds", async () => {
    const h = await createHarness();

    // 1. Non-essay shortlist-only contest (drawing/painting/photography only).
    const artSchool = await shortlistOnlySchool(h, { students: 1 });
    expect(
      await h.as(artSchool.coordinator.actor).submitShortlistedEssayText({
        ...artSchool.ref,
        registrationId: artSchool.registrationIds[0]!,
        discipline: "essay",
        title: "Not offered",
        description: "Essay is not in this contest.",
        essay: "Some words.",
        position: null,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    // 2. Essay offered only to 6–9, while student is in 10–13 (D2 category check).
    const mismatchSchool = await shortlistOnlyEssaySchool(h, {
      code: "MISM27",
      students: 1,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "10–13" },
        { discipline: "essay", ageGroup: "6–9" },
      ],
    });
    expect(
      await h.as(mismatchSchool.coordinator.actor).submitShortlistedEssayText({
        ...mismatchSchool.ref,
        registrationId: mismatchSchool.registrationIds[0]!,
        discipline: "essay",
        title: "Wrong category",
        description: "Student is in 10–13, essay is only for 6–9.",
        essay: "Some words.",
        position: null,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    // 3. All-participants scope.
    const allScope = await schoolInJudging(h, { code: "ALL27", submit: [] });
    expect(
      await h.as(allScope.coordinator.actor).submitShortlistedEssayText({
        ...allScope.ref,
        registrationId: allScope.registrationIds[0]!,
        discipline: "essay",
        title: "Wrong scope",
        description: "Not shortlist only.",
        essay: "Some words.",
        position: null,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "not_shortlist_only" });

    // 4. Proper essay contest: test unconfirmed student, wrong school, outsiders, finalised & closed rounds.
    let other: Awaited<ReturnType<typeof anotherSchool>> | undefined;
    const school = await shortlistOnlyEssaySchool(h, {
      students: 2,
      unconfirmed: 1,
      beforeJudging: async (competitionId) => {
        other = await anotherSchool(h, competitionId);
      },
    });
    const coordinator = h.as(school.coordinator.actor);
    const validFor = (registrationId: string) => ({
      ...school.ref,
      registrationId,
      discipline: "essay",
      title: "Valid title",
      description: "Valid description.",
      essay: "Valid essay words.",
      position: null as number | null,
      declarations: ALL_DECLARATIONS,
    });

    // Unconfirmed student.
    expect(
      await coordinator.submitShortlistedEssayText(
        validFor(school.unconfirmedIds[0]!)
      )
    ).toEqual({ ok: false, error: "registration_not_confirmed" });

    // Student belonging to another school.
    expect(
      await coordinator.submitShortlistedEssayText(
        validFor(other!.registrationId)
      )
    ).toEqual({ ok: false, error: "student_not_found" });

    // Outsiders (other school coordinator, ordinary member, competition manager) are forbidden.
    const outsider = await h.signIn(await h.seed.member());
    const manager = await signedInWith(h, managerOf(school.competition.id));
    for (const actor of [other!.coordinator.actor, outsider, manager]) {
      await expect(
        h
          .as(actor)
          .submitShortlistedEssayText(validFor(school.registrationIds[0]!))
      ).rejects.toThrow(DomainError);
    }

    // Institution admin of the SAME school is authorised.
    const adminActor = await h.signIn(school.admin);
    expect(
      await h
        .as(adminActor)
        .submitShortlistedEssayText(validFor(school.registrationIds[0]!))
    ).toMatchObject({ ok: true, status: "school_shortlisted" });

    // Finalise the round: no new essay for student 2, and student 1's promoted essay is locked.
    await coordinator.recordPanel({
      ...school.ref,
      members: [{ fullName: "Lata Kulkarni", designation: "English teacher" }],
    });
    await coordinator.certifyConduct(school.ref);
    await coordinator.finaliseSchoolRound({
      ...school.ref,
      judgingAttested: true,
    });

    expect(
      await coordinator.submitShortlistedEssayText(
        validFor(school.registrationIds[1]!)
      )
    ).toEqual({ ok: false, error: "round_not_editable" });
    expect(
      await coordinator.submitShortlistedEssayText(
        validFor(school.registrationIds[0]!)
      )
    ).toEqual({ ok: false, error: "entry_locked" });
  });

  it("refuses typed essays before the round opens and after the round is closed on behalf", async () => {
    const h = await createHarness();
    const school = await registeredSchool(h, {
      competition: { code: "CLSD27", disciplines: ["essay"] },
    });
    await setInstitutionFee(h, school, 0n);
    const reg1 = await enrol(h, school, 1);
    const reg2 = await enrol(h, school, 2);
    await h.as(school.coordinator.actor).payInstitutionFees({
      institutionId: school.institutionId,
      reference: school.reference,
    });
    await h.drain();
    await h.db
      .update(competition)
      .set({ digitalScope: "shortlist_only" })
      .where(eq(competition.id, school.competition.id));

    const ref = {
      institutionId: school.institutionId,
      reference: school.reference,
    };
    const coordinator = h.as(school.coordinator.actor);

    // Before school judging begins: round is not open yet.
    expect(
      await coordinator.submitShortlistedEssayText({
        ...ref,
        registrationId: reg1,
        discipline: "essay",
        title: "Too early",
        description: "Round not open yet.",
        essay: "Early essay.",
        position: null,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "not_open" });

    // Enter school judging, submit for student 1, go past deadline, close on behalf.
    await enterJudgingFor(h, school.competition.id, ["essay"]);
    expect(
      await coordinator.submitShortlistedEssayText({
        ...ref,
        registrationId: reg1,
        discipline: "essay",
        title: "Shortlisted essay",
        description: "Submitted before close.",
        essay: "Essay before closing on behalf.",
        position: 1,
        declarations: ALL_DECLARATIONS,
      })
    ).toMatchObject({ ok: true, status: "school_shortlisted" });
    await pastShortlistDeadline(h);

    const view = await coordinator.getSchoolRound(ref);
    if (!view.ok) throw new Error(view.error);
    const manager = h.as(
      await signedInWith(h, managerOf(school.competition.id))
    );
    expect(
      await manager.closeSchoolRoundOnBehalf({
        competitionId: school.competition.id,
        roundId: view.round.id,
        reason: "Closed after deadline at school request",
      })
    ).toMatchObject({ ok: true, shortlisted: 1, notShortlisted: 1 });

    // Student 2 cannot be added after close_on_behalf; student 1 is promoted (entry_locked).
    expect(
      await coordinator.submitShortlistedEssayText({
        ...ref,
        registrationId: reg2,
        discipline: "essay",
        title: "Too late",
        description: "Round closed.",
        essay: "Late essay.",
        position: null,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "round_not_editable" });
    expect(
      await coordinator.submitShortlistedEssayText({
        ...ref,
        registrationId: reg1,
        discipline: "essay",
        title: "Edit after close",
        description: "Already promoted.",
        essay: "Edited after close.",
        position: 1,
        declarations: ALL_DECLARATIONS,
      })
    ).toEqual({ ok: false, error: "entry_locked" });
  });
});
