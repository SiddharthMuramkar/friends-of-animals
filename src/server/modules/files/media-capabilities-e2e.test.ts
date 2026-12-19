import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createApp } from "@/server/app";
import {
  competitionConsentDocument,
  competitionFee,
  entry,
  entryFile,
  fileAsset,
  fileDerivative,
  fileProcessing,
  outbox,
} from "@/server/db/schema";
import {
  completeFields,
  signInManager,
} from "@/server/modules/competitions/testing";
import {
  CLIP,
  confirmedAdult,
  ENTRY_TEXT,
  ESSAY_PDF_UPLOAD,
  PDF,
  submittedImage,
  VIDEO_UPLOAD,
} from "@/server/modules/entries/testing";
import {
  AGE_GROUPS,
  publishedDocument,
  signInMember,
} from "@/server/modules/participants/testing";
import { drainUntilIdle } from "@/server/outbox";
import { unconfiguredScanner } from "@/server/ports/malware-scanner";
import { createHarness } from "@/test/harness";

import {
  canProcess,
  canUpload,
  disciplineOffered,
  fileCapabilities,
} from "./domain/capabilities";

describe("video and essay-PDF end-to-end flows behind capabilities", () => {
  it("keeps video, essay_pdf, consent_uploads and stamping off in production defaults", () => {
    const prod = {
      appEnv: "production" as const,
      processing: { storage: true, steps: ["scan", "images"] as const },
    };
    expect([...fileCapabilities(prod)]).toEqual(["uploads", "pictures"]);
    for (const capability of [
      "video",
      "essay_pdf",
      "consent_uploads",
      "stamping",
    ] as const) {
      expect(canProcess(prod, capability)).toBe(false);
    }
    expect(canUpload(prod, "entry_video")).toBe(false);
    expect(canUpload(prod, "entry_document")).toBe(false);
    expect(disciplineOffered(prod, "videography")).toBe(false);
    expect(disciplineOffered(prod, "essay")).toBe(true);
  });

  it("refuses videography contest creation and update when files capability is off in production", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);
    const base = { code: "VIDP27", name: "Production video check" };
    const refused = {
      ok: false,
      error: "invalid_input",
      fields: ["disciplines"],
    };

    // Files config with production processing (video off) must be respected
    // even if a caller configures capabilities through ctx.files alone.
    const prodFilesOnly = createApp({
      ...h.deps,
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
    }).as(manager);
    const prodEnv = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
    }).as(manager);

    for (const app of [prodFilesOnly, prodEnv]) {
      expect(
        await app.createCompetition({ ...base, disciplines: ["videography"] })
      ).toEqual(refused);
    }

    const ordinary = await prodEnv.createCompetition({
      ...base,
      disciplines: ["drawing"],
    });
    if (!ordinary.ok) throw new Error(JSON.stringify(ordinary));

    for (const app of [prodFilesOnly, prodEnv]) {
      expect(
        await app.updateCompetition({
          competitionId: ordinary.competition.id,
          disciplines: ["drawing", "videography"],
        })
      ).toEqual(refused);
    }
  });

  it("creates a videography contest when video is enabled, scans and transcodes a video upload into a live entry, and refuses video entry in production", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);

    const created = await h.as(manager).createCompetition(
      completeFields({
        code: "FILM27",
        name: "Street Animals on Film",
        participation: "individuals",
        disciplines: ["videography"],
        ageGroups: AGE_GROUPS,
        categories: [
          { discipline: "videography", ageGroup: "13–17" },
          { discipline: "videography", ageGroup: "Adults" },
        ],
        ageCutoffDate: "2027-06-01",
        digitalScope: "all_participants",
        keyDates: {
          registration_opens: "2027-01-16T10:00",
          registration_closes: "2027-02-15T23:59",
          submissions_close: "2027-02-28T23:59",
        },
      })
    );
    if (!created.ok) throw new Error(JSON.stringify(created));

    const competitionId = created.competition.id;
    await h.db.insert(competitionFee).values({
      competitionId,
      route: "individual",
      amountMinor: 0n,
      updatedAt: h.clock.now(),
    });
    const documents: string[] = [];
    for (const purpose of ["competition_terms", "privacy_notice"] as const) {
      const documentId = await publishedDocument(h, purpose);
      await h.db.insert(competitionConsentDocument).values({
        competitionId,
        purpose,
        consentDocumentId: documentId,
        attachedAt: h.clock.now(),
      });
      documents.push(documentId);
    }
    const participationDocId = await publishedDocument(h, "participation");
    await h.db.insert(competitionConsentDocument).values({
      competitionId,
      purpose: "participation",
      consentDocumentId: participationDocId,
      attachedAt: h.clock.now(),
    });

    const published = await h.as(manager).publishCompetition({ competitionId });
    expect(published).toMatchObject({ ok: true });

    // Advance past registration_opens and drain scheduled status job.
    h.clock.advance({ days: 2 });
    await h.drain();

    const member = await signInMember(h);
    const registered = await h.as(member.actor).registerAsIndividual({
      competitionSlug: created.competition.slug,
      fullName: "Asha Rao",
      dateOfBirth: "1994-05-12",
      phone: "99999 00001",
      pinCode: "411 038",
      city: "Pune",
      state: "Maharashtra",
      country: "IN",
      schoolName: "",
      consents: documents,
    });
    if (!registered.ok) throw new Error(JSON.stringify(registered));
    const confirmed = await h
      .as(member.actor)
      .payForMyRegistration({ registrationId: registered.registrationId });
    if (!confirmed.ok) throw new Error(JSON.stringify(confirmed));

    // In production (video capability off), video upload for the same contest is refused.
    const prodMember = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
      scanner: unconfiguredScanner,
    }).as(member.actor);
    expect(
      await prodMember.startEntryUpload({
        registrationId: registered.registrationId,
        discipline: "videography",
        file: {
          name: VIDEO_UPLOAD.name,
          type: VIDEO_UPLOAD.type,
          size: CLIP.length,
          durationMs: VIDEO_UPLOAD.durationMs,
        },
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    // With video capability enabled in test, upload -> scan -> ffmpeg derivative + poster -> live entry.
    const code = await submittedImage(
      h,
      { actor: member.actor, registrationId: registered.registrationId },
      VIDEO_UPLOAD
    );
    const [uploaded] = await h.db.select().from(fileAsset);
    expect(uploaded).toMatchObject({
      purpose: "entry_video",
      contentType: "video/quicktime",
      status: "uploaded",
    });

    // Step 1: scan queue marks the file clean and queues files.process_video, entry stays processing.
    await drainUntilIdle(h.deps, { queue: ["default", "scan"] });
    expect(h.scanner.scans).toBe(1);
    expect((await h.db.select().from(fileAsset))[0]).toMatchObject({
      id: uploaded!.id,
      status: "clean",
    });
    expect((await h.db.select().from(fileProcessing))[0]).toMatchObject({
      fileAssetId: uploaded!.id,
      status: "queued",
    });
    expect(
      await h.db
        .select({ status: outbox.status })
        .from(outbox)
        .where(eq(outbox.handler, "files.process_video"))
    ).toEqual([{ status: "pending" }]);
    expect((await h.db.select().from(entry))[0]).toMatchObject({
      code,
      status: "processing",
    });

    // Step 2: media queue runs FFmpeg processor to create MP4 + JPEG poster, then entry goes live.
    await h.drain();
    expect(h.media.videos).toEqual([
      { sizeBytes: CLIP.length, maxDurationMs: 180_000 },
    ]);
    expect((await h.db.select().from(fileProcessing))[0]).toMatchObject({
      fileAssetId: uploaded!.id,
      status: "done",
      errorCode: null,
    });
    const derived = await h.db
      .select({
        kind: fileDerivative.kind,
        contentType: fileDerivative.contentType,
        storageKey: fileDerivative.storageKey,
      })
      .from(fileDerivative)
      .orderBy(asc(fileDerivative.kind));
    expect(derived).toEqual([
      {
        kind: "video_mp4",
        contentType: "video/mp4",
        storageKey: `local/derived/${uploaded!.id}/video_mp4.mp4`,
      },
      {
        kind: "video_poster",
        contentType: "image/jpeg",
        storageKey: `local/derived/${uploaded!.id}/video_poster.jpg`,
      },
    ]);
    expect((await h.db.select().from(entryFile))[0]).toMatchObject({
      kind: "video",
      status: "live",
      fileAssetId: uploaded!.id,
    });
    expect((await h.db.select().from(entry))[0]).toMatchObject({
      code,
      status: "submitted",
    });

    const shown = await h.as(member.actor).getEntry({ code });
    if (!shown.ok) throw new Error(JSON.stringify(shown));
    expect(shown.entry).toMatchObject({
      status: "submitted",
      format: "video",
      video: { width: 1920, height: 1080, durationMs: 40_000 },
    });
    expect(await h.storage.get(shown.entry.video!.url)).toMatchObject({
      ok: true,
      contentType: "video/mp4",
    });
    expect(await h.storage.get(shown.entry.video!.posterUrl!)).toMatchObject({
      ok: true,
      contentType: "image/jpeg",
    });
    expect(shown.entry.video!.url).not.toContain(uploaded!.storageKey);
  });

  it("scans an essay PDF and produces its Poppler raster preview before making the entry live, while refusing PDFs in production", async () => {
    const h = await createHarness();
    const participant = await confirmedAdult(h, { disciplines: ["essay"] });

    // In production (essay_pdf capability off), PDF upload is refused while typed essay still works.
    const prodParticipant = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
      scanner: unconfiguredScanner,
    }).as(participant.actor);
    expect(
      await prodParticipant.startEntryUpload({
        registrationId: participant.registrationId,
        discipline: "essay",
        file: {
          name: ESSAY_PDF_UPLOAD.name,
          type: ESSAY_PDF_UPLOAD.type,
          size: PDF.length,
        },
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    // With essay_pdf capability enabled in test, upload -> scan -> Poppler preview -> live entry.
    const code = await submittedImage(h, participant, ESSAY_PDF_UPLOAD);
    const [uploaded] = await h.db.select().from(fileAsset);
    expect(uploaded).toMatchObject({
      purpose: "entry_document",
      contentType: "application/pdf",
      status: "uploaded",
    });

    // Step 1: scan queue marks the PDF clean and queues files.process_pdf; entry waits for pdf_clean.
    await drainUntilIdle(h.deps, { queue: ["default", "scan"] });
    expect(h.scanner.scans).toBe(1);
    expect((await h.db.select().from(fileAsset))[0]).toMatchObject({
      id: uploaded!.id,
      status: "clean",
    });
    expect((await h.db.select().from(fileProcessing))[0]).toMatchObject({
      fileAssetId: uploaded!.id,
      status: "queued",
    });
    expect(
      await h.db
        .select({ status: outbox.status })
        .from(outbox)
        .where(eq(outbox.handler, "files.process_pdf"))
    ).toEqual([{ status: "pending" }]);
    expect((await h.db.select().from(entry))[0]).toMatchObject({
      code,
      status: "processing",
    });

    // Step 2: media queue runs Poppler processor to build pdf_clean, then entry becomes live.
    await h.drain();
    expect(h.media.pdfs).toEqual([PDF]);
    expect((await h.db.select().from(fileProcessing))[0]).toMatchObject({
      fileAssetId: uploaded!.id,
      status: "done",
      errorCode: null,
    });
    const allDerivatives = await h.db.select().from(fileDerivative);
    const preview = allDerivatives.find((d) => d.kind === "pdf_clean");
    expect(preview).toMatchObject({
      fileAssetId: uploaded!.id,
      kind: "pdf_clean",
      contentType: "application/pdf",
      storageKey: `local/derived/${uploaded!.id}/pdf_clean.pdf`,
      width: null,
      height: null,
      durationMs: null,
    });
    expect(allDerivatives.map((d) => d.kind).sort()).toEqual([
      "pdf_clean",
      "pdf_page_1",
      "pdf_page_2",
    ]);
    const renderedBytes = new Uint8Array(
      await new Response(
        await h.storage.read({
          bucket: preview!.bucket,
          key: preview!.storageKey,
        })
      ).arrayBuffer()
    );
    expect(renderedBytes).not.toEqual(PDF);
    expect((await h.db.select().from(entryFile))[0]).toMatchObject({
      kind: "document",
      status: "live",
      fileAssetId: uploaded!.id,
    });
    expect((await h.db.select().from(entry))[0]).toMatchObject({
      code,
      status: "submitted",
    });

    const shown = await h.as(participant.actor).getEntry({ code });
    if (!shown.ok) throw new Error(JSON.stringify(shown));
    expect(shown.entry).toMatchObject({
      status: "submitted",
      format: "essay",
      essay: { kind: "document" },
    });
    if (shown.entry.essay?.kind !== "document") {
      throw new Error("Expected essay document");
    }
    expect(await h.storage.get(shown.entry.essay.url)).toMatchObject({
      ok: true,
      contentType: "application/pdf",
    });

    // Typed essay still works in production on another registration.
    const typedParticipant = await confirmedAdult(h, {
      disciplines: ["essay"],
    });
    const prodTyped = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "images"] },
      },
      scanner: unconfiguredScanner,
    }).as(typedParticipant.actor);
    expect(
      await prodTyped.submitEssayText({
        ...ENTRY_TEXT,
        registrationId: typedParticipant.registrationId,
        discipline: "essay",
        essay: "Clean water bowls help street dogs through summer.",
      })
    ).toMatchObject({ ok: true, status: "submitted" });
  });

  it("enables production videography contests and video/essay PDF uploads only when sandboxMedia and FILE_PROCESSING are both set", async () => {
    const h = await createHarness();
    const manager = await signInManager(h);

    const noSnapshotProd = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "video", "essay_pdf"] },
      },
      scanner: unconfiguredScanner,
    }).as(manager);
    expect(
      await noSnapshotProd.createCompetition({
        code: "NOSNAP27",
        name: "No Snapshot Video Contest",
        disciplines: ["videography"],
      })
    ).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["disciplines"],
    });

    const withSnapshotProd = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: {
          storage: true,
          steps: ["scan", "video", "essay_pdf"],
          sandboxMedia: true,
        },
      },
      scanner: unconfiguredScanner,
    }).as(manager);
    expect(
      await withSnapshotProd.createCompetition({
        code: "SNAP27",
        name: "Hosted Sandbox Video Contest",
        disciplines: ["videography"],
      })
    ).toMatchObject({ ok: true });

    const participant = await confirmedAdult(h, {
      disciplines: ["videography", "essay"],
    });
    const prodParticipantOff = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: { storage: true, steps: ["scan", "video", "essay_pdf"] },
      },
      scanner: unconfiguredScanner,
    }).as(participant.actor);
    expect(
      await prodParticipantOff.startEntryUpload({
        registrationId: participant.registrationId,
        discipline: "videography",
        file: {
          name: VIDEO_UPLOAD.name,
          type: VIDEO_UPLOAD.type,
          size: CLIP.length,
          durationMs: VIDEO_UPLOAD.durationMs,
        },
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });
    expect(
      await prodParticipantOff.startEntryUpload({
        registrationId: participant.registrationId,
        discipline: "essay",
        file: {
          name: ESSAY_PDF_UPLOAD.name,
          type: ESSAY_PDF_UPLOAD.type,
          size: PDF.length,
        },
      })
    ).toEqual({ ok: false, error: "discipline_not_offered" });

    const prodParticipantOn = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: {
          storage: true,
          steps: ["scan", "video", "essay_pdf"],
          sandboxMedia: true,
        },
      },
      scanner: unconfiguredScanner,
    }).as(participant.actor);
    expect(
      await prodParticipantOn.startEntryUpload({
        registrationId: participant.registrationId,
        discipline: "videography",
        file: {
          name: VIDEO_UPLOAD.name,
          type: VIDEO_UPLOAD.type,
          size: CLIP.length,
          durationMs: VIDEO_UPLOAD.durationMs,
        },
      })
    ).toMatchObject({ ok: true });
    const essayParticipant = await confirmedAdult(h, {
      disciplines: ["essay"],
    });
    const prodEssayOn = createApp({
      ...h.deps,
      appEnv: "production",
      files: {
        ...h.deps.files,
        appEnv: "production",
        processing: {
          storage: true,
          steps: ["scan", "video", "essay_pdf"],
          sandboxMedia: true,
        },
      },
      scanner: unconfiguredScanner,
    }).as(essayParticipant.actor);
    expect(
      await prodEssayOn.startEntryUpload({
        registrationId: essayParticipant.registrationId,
        discipline: "essay",
        file: {
          name: ESSAY_PDF_UPLOAD.name,
          type: ESSAY_PDF_UPLOAD.type,
          size: PDF.length,
        },
      })
    ).toMatchObject({ ok: true });
  });
});
