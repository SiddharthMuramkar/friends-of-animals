import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { competitionCategory, entry, fileAsset } from "@/server/db/schema";
import { openToIndividuals } from "@/server/modules/participants/testing";
import { enrol, setInstitutionFee } from "@/server/modules/payments/testing";
import { registeredSchool } from "@/server/modules/registration/testing";
import { createHarness } from "@/test/harness";

import {
  confirmedAdult,
  confirmedChild,
  ENTRY_TEXT,
  ESSAY_PDF_UPLOAD,
  PDF,
  PHOTO,
  putEntryImage,
  submitImage,
  typedEssay,
} from "../testing";

const IMAGE_FILE = {
  name: "drawing.jpg",
  type: "image/jpeg",
  size: PHOTO.length,
};
const PDF_FILE = {
  name: "essay.pdf",
  type: "application/pdf",
  size: PDF.length,
};

describe("uploads match the competition's categories", () => {
  it("allows disciplines in the registration's category and refuses ones only offered to another age group", async () => {
    const h = await createHarness();
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const child = await confirmedChild(h, { competition: contest });
    const adult = await confirmedAdult(h, { competition: contest });

    // Upload options expose only disciplines offered to each registration's age group.
    expect(
      await h
        .as(child.actor)
        .getEntryUploadOptions({ registrationId: child.registrationId })
    ).toMatchObject({ ok: true, disciplines: ["drawing"] });
    expect(
      await h
        .as(adult.actor)
        .getEntryUploadOptions({ registrationId: adult.registrationId })
    ).toMatchObject({ ok: true, disciplines: ["essay"] });

    // Child (13–17) cannot upload or type an essay, even though Adults can.
    expect(
      await h.as(child.actor).startEntryUpload({
        registrationId: child.registrationId,
        discipline: "essay",
        file: PDF_FILE,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(
      await h.as(child.actor).submitEssayText({
        registrationId: child.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "Water bowls help neighbourhood dogs in summer.",
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(
      await h.as(child.actor).submitEssayText({
        registrationId: child.registrationId,
        ...ENTRY_TEXT,
        essay: "Water bowls help neighbourhood dogs in summer.",
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    // Adult (Adults) cannot upload a drawing, even though 13–17 can.
    expect(
      await h.as(adult.actor).startEntryUpload({
        registrationId: adult.registrationId,
        discipline: "drawing",
        file: IMAGE_FILE,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    expect(await h.db.select().from(fileAsset)).toEqual([]);
    expect(await h.db.select().from(entry)).toEqual([]);

    // Right categories succeed — including omitting discipline when only one matches the age group.
    const started = await h.as(child.actor).startEntryUpload({
      registrationId: child.registrationId,
      file: IMAGE_FILE,
    });
    expect(started).toMatchObject({ ok: true });
    if (!started.ok) return;
    expect(
      await h.storage.put(started.uploadUrl, PHOTO, started.headers)
    ).toEqual({ ok: true });
    expect(
      await h.as(child.actor).completeEntryUpload({
        registrationId: child.registrationId,
        fileId: started.fileId,
        ...ENTRY_TEXT,
      })
    ).toMatchObject({ ok: true, status: "processing" });
    expect(
      await h.as(adult.actor).submitEssayText({
        registrationId: adult.registrationId,
        ...ENTRY_TEXT,
        essay: "Water bowls help neighbourhood dogs in summer.",
      })
    ).toMatchObject({ ok: true, status: "submitted" });
  });

  it("allows an essay PDF upload in the matching category and refuses if the category is absent from this contest", async () => {
    const h = await createHarness();
    // Another contest offers essay for Adults, to prove categories are scoped per competition.
    await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "Adults" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [{ discipline: "essay", ageGroup: "Adults" }],
    });
    const adult = await confirmedAdult(h, { competition: contest });

    expect(await submitImage(h, adult, ESSAY_PDF_UPLOAD)).toMatchObject({
      ok: true,
      status: "processing",
    });

    // If the competition's category is removed after grant/entry creation, further uploads and essay updates are refused.
    const secondAdult = await confirmedAdult(h, {
      competition: contest,
      name: "Ravi Kumar",
    });
    const staged = await putEntryImage(h, secondAdult, ESSAY_PDF_UPLOAD);
    await h.db
      .delete(competitionCategory)
      .where(eq(competitionCategory.competitionId, contest.id));

    expect(await h.as(secondAdult.actor).completeEntryUpload(staged)).toEqual({
      ok: false,
      error: "discipline_not_offered",
    });
    expect(
      await h.as(adult.actor).startEntryUpload({
        registrationId: adult.registrationId,
        discipline: "essay",
        file: PDF_FILE,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(
      await h.as(adult.actor).submitEssayText({
        registrationId: adult.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "Updated essay after category disappeared.",
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
  });

  it("enforces competition categories for a coordinator submitting for a school student", async () => {
    const h = await createHarness();
    const school = await registeredSchool(h, {
      competition: {
        disciplines: ["drawing", "essay"],
        categories: [
          { discipline: "drawing", ageGroup: "6–9" },
          { discipline: "drawing", ageGroup: "10–13" },
          { discipline: "essay", ageGroup: "6–9" },
        ],
      },
    });
    await setInstitutionFee(h, school, 0n);
    const registrationId = await enrol(h, school, 1);
    const paid = await h.as(school.coordinator.actor).payInstitutionFees({
      institutionId: school.institutionId,
      reference: school.reference,
    });
    if (!paid.ok) throw new Error(JSON.stringify(paid));
    // Seeded school students are 10 years old (10–13), where only drawing is offered.
    const student = { actor: school.coordinator.actor, registrationId };

    expect(
      await h.as(student.actor).startEntryUpload({
        registrationId: student.registrationId,
        discipline: "essay",
        file: PDF_FILE,
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(
      await h.as(student.actor).submitEssayText({
        registrationId: student.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "A student essay in a disallowed category.",
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    expect(
      await submitImage(h, student, { discipline: "drawing" })
    ).toMatchObject({ ok: true, status: "processing" });
  });

  it("still lets an existing valid essay entry be updated when its category matches", async () => {
    const h = await createHarness();
    const contest = await openToIndividuals(h, {
      fee: 0n,
      disciplines: ["drawing", "essay"],
      categories: [
        { discipline: "drawing", ageGroup: "13–17" },
        { discipline: "essay", ageGroup: "Adults" },
      ],
    });
    const adult = await confirmedAdult(h, { competition: contest });
    const code = await typedEssay(h, adult, "First draft of the essay.");

    expect(
      await h.as(adult.actor).submitEssayText({
        registrationId: adult.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "Revised draft of the essay.",
      })
    ).toEqual({ ok: true, entryCode: code, status: "submitted" });
  });
});
