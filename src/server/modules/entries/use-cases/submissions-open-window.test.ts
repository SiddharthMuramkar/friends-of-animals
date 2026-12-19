import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { competitionKeyDate, registration } from "@/server/db/schema";
import { confirmedSchool } from "@/server/modules/institution-submissions/testing";
import { createHarness } from "@/test/harness";

import { confirmedAdult, ENTRY_TEXT, PHOTO, putEntryImage } from "../testing";

describe("separate submissions_open key date in entry submission windows", () => {
  it("blocks upload options, start, complete, and typed essays before submissions_open and returns opensAt, then allows at submissions_open", async () => {
    const h = await createHarness();
    const asha = await confirmedAdult(h, {
      disciplines: ["drawing", "essay"],
    });

    // While submissions are currently open (no submissions_open set yet), start a file upload
    // so we can also test completeEntryUpload if staff moves submissions_open forward.
    const prepared = await putEntryImage(h, asha, { discipline: "drawing" });

    // Configure submissions_open 10 days after now (while registration is already open and confirmed).
    const submissionsOpenAt = new Date(
      h.clock.now().getTime() + 10 * 24 * 60 * 60_000
    );
    await h.db.insert(competitionKeyDate).values({
      competitionId: asha.competition.id,
      kind: "submissions_open",
      at: submissionsOpenAt,
    });

    const app = h.as(asha.actor);

    expect(
      await app.getEntryUploadOptions({ registrationId: asha.registrationId })
    ).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: submissionsOpenAt,
    });

    expect(
      await app.startEntryUpload({
        registrationId: asha.registrationId,
        discipline: "drawing",
        file: { name: "early.jpg", type: "image/jpeg", size: PHOTO.length },
      })
    ).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: submissionsOpenAt,
    });

    expect(await app.completeEntryUpload(prepared)).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: submissionsOpenAt,
    });

    expect(
      await app.submitEssayText({
        registrationId: asha.registrationId,
        discipline: "essay",
        ...ENTRY_TEXT,
        essay: "Waiting for submissions to open.",
      })
    ).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: submissionsOpenAt,
    });

    // One millisecond before submissions_open is still blocked.
    h.clock.set(new Date(submissionsOpenAt.getTime() - 1));
    expect(
      await app.getEntryUploadOptions({ registrationId: asha.registrationId })
    ).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: submissionsOpenAt,
    });

    // Exactly at submissions_open, submissions unlock.
    h.clock.set(submissionsOpenAt);
    expect(
      await app.getEntryUploadOptions({ registrationId: asha.registrationId })
    ).toMatchObject({
      ok: true,
      disciplines: ["drawing", "essay"],
    });

    const submitted = await app.submitEssayText({
      registrationId: asha.registrationId,
      discipline: "essay",
      ...ENTRY_TEXT,
      essay: "Submissions are open now.",
    });
    expect(submitted).toMatchObject({ ok: true, status: "submitted" });
  });

  it("falls back to registration_opens when submissions_open is omitted", async () => {
    const h = await createHarness();
    const asha = await confirmedAdult(h, {
      disciplines: ["drawing"],
    });
    const [regOpensRow] = await h.db
      .select({ at: competitionKeyDate.at })
      .from(competitionKeyDate)
      .where(
        and(
          eq(competitionKeyDate.competitionId, asha.competition.id),
          eq(competitionKeyDate.kind, "registration_opens")
        )
      );
    const registrationOpensAt = regOpensRow!.at;

    // Move clock before registration_opens: blocked with opensAt = registration_opens.
    h.clock.set(new Date(registrationOpensAt.getTime() - 60_000));
    expect(
      await h
        .as(asha.actor)
        .getEntryUploadOptions({ registrationId: asha.registrationId })
    ).toEqual({
      ok: false,
      error: "submission_not_open",
      opensAt: registrationOpensAt,
    });

    // At registration_opens, opens immediately without submissions_open.
    h.clock.set(registrationOpensAt);
    expect(
      await h
        .as(asha.actor)
        .getEntryUploadOptions({ registrationId: asha.registrationId })
    ).toMatchObject({ ok: true });
  });

  it("gates institution submission roster and student page until submissions_open and exposes opensAt", async () => {
    const h = await createHarness();
    const school = await confirmedSchool(h, { students: 1 });
    const [studentRow] = await h.db
      .select({ number: registration.registrationNumber })
      .from(registration)
      .where(eq(registration.id, school.registrationIds[0]!));

    const submissionsOpenAt = new Date(
      h.clock.now().getTime() + 7 * 24 * 60 * 60_000
    );
    await h.db.insert(competitionKeyDate).values({
      competitionId: school.competition.id,
      kind: "submissions_open",
      at: submissionsOpenAt,
    });

    const coord = h.as(school.coordinator.actor);

    const beforeList = await coord.listInstitutionSubmissions(school.ids);
    expect(beforeList).toMatchObject({
      ok: true,
      gate: "submission_not_open",
      opensAt: submissionsOpenAt,
    });
    if (beforeList.ok) {
      expect(beforeList.rows[0]).toMatchObject({
        hold: "submission_not_open",
        action: null,
      });
    }

    const beforeStudent = await coord.getStudentSubmission({
      ...school.ids,
      registrationNumber: studentRow!.number!,
    });
    expect(beforeStudent).toMatchObject({
      ok: true,
      opensAt: submissionsOpenAt,
      hold: "submission_not_open",
      upload: null,
    });

    h.clock.set(submissionsOpenAt);

    const afterList = await coord.listInstitutionSubmissions(school.ids);
    expect(afterList).toMatchObject({
      ok: true,
      gate: "open",
      opensAt: submissionsOpenAt,
    });

    const afterStudent = await coord.getStudentSubmission({
      ...school.ids,
      registrationNumber: studentRow!.number!,
    });
    expect(afterStudent).toMatchObject({
      ok: true,
      opensAt: submissionsOpenAt,
      hold: null,
      upload: { mode: "submit" },
    });
  });
});
