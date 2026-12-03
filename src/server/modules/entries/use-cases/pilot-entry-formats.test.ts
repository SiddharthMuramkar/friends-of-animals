import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "@/server/app";
import {
  entry,
  entryUploadGrant,
  fileAsset,
  outbox,
  registration,
} from "@/server/db/schema";
import { signInManager } from "@/server/modules/competitions/testing";
import { SCHOOL_CHILD_ROUTE } from "@/server/modules/consent/domain/child-route-settings";
import { confirmedSchool } from "@/server/modules/institution-submissions/testing";
import { enrol, setInstitutionFee } from "@/server/modules/payments/testing";
import { registeredSchool } from "@/server/modules/registration/testing";
import {
  putShortlistedEntry,
  shortlistOnlySchool,
} from "@/server/modules/school-round/testing";
import { unconfiguredScanner } from "@/server/ports/malware-scanner";
import { unconfiguredStorage } from "@/server/ports/storage";
import { createHarness, type Harness } from "@/test/harness";

import {
  confirmedAdult,
  ENTRY_TEXT,
  ESSAY_PDF_UPLOAD,
  PHOTO,
  putEntryImage,
} from "../testing";

const photo = { name: "drawing.jpg", type: "image/jpeg", size: PHOTO.length };

async function approveSchoolFixture(h: Harness) {
  const owner = h.as(await h.signIn(await h.seed.superAdmin()));
  expect(
    await owner.changeSetting({
      key: SCHOOL_CHILD_ROUTE,
      value: true,
      signOffIssue: 502,
    })
  ).toEqual({ ok: true, changed: true });
}

describe("pilot entry formats", () => {
  it("offers a typed essay and refuses stale PDF and video requests before contacting storage or queuing work", async () => {
    const h = await createHarness();
    const participant = await confirmedAdult(h, {
      disciplines: ["drawing", "videography", "essay"],
    });
    const { registrationId } = participant;
    const stalePdf = await putEntryImage(h, participant, ESSAY_PDF_UPLOAD);
    const app = createApp({
      ...h.deps,
      appEnv: "production",
      scanner: unconfiguredScanner,
    }).as(participant.actor);
    const presign = vi.spyOn(h.storage, "presignPut");
    const head = vi.spyOn(h.storage, "head");
    const before = await h.db.select().from(outbox);

    expect(await app.getEntryUploadOptions({ registrationId })).toMatchObject({
      ok: true,
      disciplines: ["essay"],
    });
    expect(await app.completeEntryUpload(stalePdf)).toEqual({
      ok: false,
      error: "discipline_not_offered",
    });
    expect(
      await app.startEntryUpload({
        registrationId,
        discipline: "videography",
        file: { name: "entry.mov", type: "video/quicktime", size: 100 },
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(presign).not.toHaveBeenCalled();
    expect(head).not.toHaveBeenCalled();
    expect(await h.db.select().from(outbox)).toEqual(before);
    expect(await h.db.select().from(entry)).toHaveLength(0);
    expect(await h.db.select().from(fileAsset)).toHaveLength(1);
    expect((await h.db.select().from(entryUploadGrant))[0]?.prepared).toBe(
      false
    );

    expect(
      await app.submitEssayText({
        ...ENTRY_TEXT,
        registrationId,
        discipline: "essay",
        essay: "We fill a bowl of fresh water for the dogs on our street.",
      })
    ).toMatchObject({ ok: true, status: "submitted" });
  });

  it("blocks a coordinator without both services and keeps an authorized picture path when both are present", async () => {
    const h = await createHarness();
    const school = await confirmedSchool(h, { students: 1 });
    await approveSchoolFixture(h);
    const { actor, registrationId } = school.forStudent(1);
    const input = { registrationId, discipline: "drawing", file: photo };
    const presign = vi.spyOn(h.storage, "presignPut");

    const noScanner = createApp({
      ...h.deps,
      appEnv: "production",
      scanner: unconfiguredScanner,
    }).as(actor);
    const noStorage = createApp({
      ...h.deps,
      appEnv: "production",
      storage: unconfiguredStorage,
    }).as(actor);
    for (const app of [noScanner, noStorage]) {
      expect(await app.startEntryUpload(input)).toEqual({
        ok: false,
        error: "storage_unavailable",
      });
    }
    expect(presign).not.toHaveBeenCalled();
    expect(await h.db.select().from(fileAsset)).toHaveLength(0);

    const files = {
      ...h.deps.files,
      appEnv: "production" as const,
      processing: { storage: true, steps: ["scan", "images"] } as const,
    };
    const configured = createApp({
      ...h.deps,
      appEnv: "production",
      files,
      scanner: unconfiguredScanner,
    }).as(actor);
    expect(await configured.startEntryUpload(input)).toMatchObject({
      ok: true,
    });
    expect(presign).toHaveBeenCalledOnce();
  });

  it("lets an authorized coordinator submit, read and replace a typed essay on the full digital route", async () => {
    const h = await createHarness();
    const school = await registeredSchool(h, {
      competition: { disciplines: ["drawing", "essay"] },
    });
    await approveSchoolFixture(h);
    await setInstitutionFee(h, school, 0n);
    const registrationId = await enrol(h, school, 1);
    const { institutionId, reference, coordinator } = school;
    const app = createApp({
      ...h.deps,
      appEnv: "production",
      scanner: unconfiguredScanner,
    }).as(coordinator.actor);
    expect(
      await app.payInstitutionFees({ institutionId, reference })
    ).toMatchObject({
      ok: true,
    });
    const [row] = await h.db
      .select({ registrationNumber: registration.registrationNumber })
      .from(registration)
      .where(eq(registration.id, registrationId));
    if (!row?.registrationNumber) throw new Error("Student was not confirmed");
    const student = {
      institutionId,
      reference,
      registrationNumber: row.registrationNumber,
    };
    expect(await app.getStudentSubmission(student)).toMatchObject({
      ok: true,
      upload: { mode: "submit", disciplines: ["essay"] },
    });
    expect(
      await app.submitEssayText({
        ...ENTRY_TEXT,
        registrationId,
        discipline: "essay",
        essay: "Fresh water helps.",
      })
    ).toMatchObject({ ok: true, status: "submitted" });
    expect(await app.getStudentSubmission(student)).toMatchObject({
      ok: true,
      entry: { discipline: "essay", essay: { wordCount: 3 } },
      upload: { mode: "replace", disciplines: ["essay"] },
    });
  });

  it("does not prepare or queue a shortlisted photo after scanning becomes unavailable", async () => {
    const h = await createHarness();
    const world = await shortlistOnlySchool(h, { students: 1 });
    await approveSchoolFixture(h);
    const input = await putShortlistedEntry(h, world, 1);
    const head = vi.spyOn(h.storage, "head");
    const before = await h.db.select().from(outbox);
    const app = createApp({
      ...h.deps,
      appEnv: "production",
      scanner: unconfiguredScanner,
    }).as(world.coordinator.actor);

    expect(await app.completeShortlistedEntry(input)).toEqual({
      ok: false,
      error: "storage_unavailable",
    });
    expect(head).not.toHaveBeenCalled();
    expect(await h.db.select().from(outbox)).toEqual(before);
    expect(await h.db.select().from(entry)).toHaveLength(0);
  });

  it("refuses adding videography to a pilot competition while allowing edits to a legacy one", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const local = h.as(manager);
    const pilot = createApp({ ...h.deps, appEnv: "production" }).as(manager);
    const fields = { code: "PILOT27", name: "Neighbourhood wildlife" };
    const refused = {
      ok: false,
      error: "invalid_input",
      fields: ["disciplines"],
    };
    expect(
      await pilot.createCompetition({ ...fields, disciplines: ["videography"] })
    ).toEqual(refused);
    const ordinary = await pilot.createCompetition(fields);
    const legacy = await local.createCompetition({
      ...fields,
      code: "LEGACY27",
      disciplines: ["videography"],
    });
    if (!ordinary.ok || !legacy.ok) throw new Error("Competition setup failed");
    expect(
      await pilot.updateCompetition({
        competitionId: ordinary.competition.id,
        disciplines: ["videography"],
      })
    ).toEqual(refused);
    expect(
      await pilot.updateCompetition({
        competitionId: legacy.competition.id,
        name: "A corrected legacy title",
      })
    ).toEqual({ ok: true, changed: true });
  });
});
