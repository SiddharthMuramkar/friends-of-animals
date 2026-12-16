import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { announcementFormView } from "@/app/(staff)/admin/competitions/[id]/announcements/_lib/form";
import {
  announcement,
  auditLog,
  competition,
  competitionKeyDate,
} from "@/server/db/schema";
import { createHarness } from "@/test/harness";

import { announcementWorld, sampleContent, signedInWith } from "./testing";

describe("announcement drafts", () => {
  it("audits draft creation and editing under the authorizing manager role", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager({ competitionId: world.competitionId });
    if (manager.kind !== "user")
      throw new Error("Expected a signed-in manager");
    const id = await world.draft(manager);
    await expect(
      h.as(manager).updateAnnouncement({
        id,
        content: sampleContent({
          subject: "Changed subject",
          helpContacts: "rita@example.test",
        }),
      })
    ).resolves.toMatchObject({ ok: true });

    const entries = await h.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, id))
      .orderBy(auditLog.id);
    const actor = {
      entityType: "announcement",
      actorRole: "competition_manager",
      actorUserId: manager.userId,
    };
    expect(entries).toEqual([
      expect.objectContaining({
        ...actor,
        action: "announcement.created",
        before: null,
        after: { status: "draft" },
      }),
      expect.objectContaining({
        ...actor,
        action: "announcement.updated",
        before: { status: "draft" },
        after: { status: "draft" },
      }),
    ]);
  });

  it("keeps personal help contacts encrypted and renders their updated value in an authorized preview", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();
    const id = await world.draft(manager, {
      helpContacts: "Write to Rita at rita@example.test",
    });
    const storedDraft = () =>
      h.db.select().from(announcement).where(eq(announcement.id, id));
    expect(JSON.stringify(await storedDraft())).not.toContain(
      "rita@example.test"
    );

    const helpContacts = "Ask Radha at radha@example.test";
    const asManager = h.as(manager);
    await expect(
      asManager.updateAnnouncement({
        id,
        content: sampleContent({ helpContacts }),
      })
    ).resolves.toMatchObject({
      ok: true,
      announcement: { content: { helpContacts } },
    });
    expect(JSON.stringify(await storedDraft())).not.toContain(
      "radha@example.test"
    );
    await expect(asManager.previewAnnouncement({ id })).resolves.toMatchObject({
      ok: true,
      preview: {
        email: { text: expect.stringContaining(helpContacts) },
        inApp: { body: expect.stringContaining(helpContacts) },
      },
    });
  });

  it("a competition manager creates a draft and reads it back", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();

    const created = await world.as(manager).createAnnouncement({
      competitionId: world.competitionId,
      content: sampleContent(),
    });
    if (!created.ok) throw new Error(`Not created: ${created.error}`);
    const read = await world
      .as(manager)
      .getAnnouncement({ id: created.announcement.id });

    expect(read).toEqual({
      ok: true,
      competition: {
        id: world.competitionId,
        code: world.competition.code,
        name: "Paws for Thought",
      },
      announcement: {
        id: created.announcement.id,
        competitionId: world.competitionId,
        status: "draft",
        revision: 1,
        content: {
          subject: "Phase 3: the drawing day",
          eventAt: new Date("2027-02-06T04:30:00.000Z"),
          confirmedTheme: "Street dogs of our city",
          permittedMaterials: "Pencils, crayons and watercolours on A3 paper",
          duration: "Two hours",
          submissionSteps:
            "Photograph your drawing in daylight.\nUpload it from your dashboard.",
          physicalArtworkRequirements:
            "Post the original drawing to the FOA office.",
          deadlines: "Uploads close on 13 February 2027 at 11:59 pm IST.",
          helpContacts: "Write to competitions@foa.example",
          message: null,
        },
        createdAt: new Date("2027-01-15T04:30:00.000Z"),
        updatedAt: new Date("2027-01-15T04:30:00.000Z"),
        sentAt: null,
        recipientCount: null,
      },
    });
  });

  it("keeps an edit's content and when it was made", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();
    const id = await world.draft(manager);

    h.clock.advance({ hours: 2 });
    const updated = await world.as(manager).updateAnnouncement({
      id,
      content: sampleContent({
        subject: "  Phase 3: the drawing day (new time)  ",
        duration: "",
        message: "Bring a water bottle.\r\nWear old clothes.",
      }),
    });
    const read = await world.as(manager).getAnnouncement({ id });

    expect(updated).toMatchObject({ ok: true });
    expect(read).toMatchObject({
      ok: true,
      announcement: {
        content: {
          subject: "Phase 3: the drawing day (new time)",
          duration: null,
          message: "Bring a water bottle.\nWear old clothes.",
        },
        createdAt: new Date("2027-01-15T04:30:00.000Z"),
        updatedAt: new Date("2027-01-15T06:30:00.000Z"),
      },
    });
  });

  it("lists only this competition's announcements, newest first", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();
    await world.draft(manager, { subject: "First" });
    h.clock.advance({ minutes: 5 });
    await world.draft(manager, { subject: "Second" });
    await world.as(manager).createAnnouncement({
      competitionId: world.otherCompetitionId,
      content: sampleContent({ subject: "Another competition's" }),
    });

    const listed = await world
      .as(manager)
      .listAnnouncements({ competitionId: world.competitionId });

    expect(listed).toEqual({
      ok: true,
      competition: expect.objectContaining({ id: world.competitionId }),
      announcements: [
        expect.objectContaining({ subject: "Second", status: "draft" }),
        expect.objectContaining({ subject: "First", status: "draft" }),
      ],
    });
  });

  it("refuses content that fails its rules and names the fields", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();

    const tooLong = await world.as(manager).createAnnouncement({
      competitionId: world.competitionId,
      content: sampleContent({
        subject: "x".repeat(151),
        duration: "a\u0000b",
      }),
    });
    const empty = await world.as(manager).createAnnouncement({
      competitionId: world.competitionId,
      content: {
        subject: "Only a subject",
        eventAt: null,
        confirmedTheme: null,
        permittedMaterials: null,
        duration: null,
        submissionSteps: null,
        physicalArtworkRequirements: null,
        deadlines: null,
        helpContacts: null,
        message: null,
      },
    });
    const listed = await world
      .as(manager)
      .listAnnouncements({ competitionId: world.competitionId });

    expect(tooLong).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["subject", "duration"],
    });
    expect(empty).toEqual({
      ok: false,
      error: "invalid_input",
      fields: ["sections"],
    });
    expect(listed).toEqual({
      ok: true,
      competition: expect.objectContaining({ id: world.competitionId }),
      announcements: [],
    });
  });

  it("says not_found for an announcement that doesn't exist", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();

    const missing = "01938a00-0000-7000-8000-00000000dead";
    const results = [
      await world.as(manager).getAnnouncement({ id: missing }),
      await world.as(manager).getAnnouncement({ id: "not-a-uuid" }),
      await world
        .as(manager)
        .updateAnnouncement({ id: missing, content: sampleContent() }),
    ];

    expect(results).toEqual([
      { ok: false, error: "not_found" },
      { ok: false, error: "not_found" },
      { ok: false, error: "not_found" },
    ]);
  });

  it("pre-fills a new announcement from the competition's details and confirmed site facts, leaving existing drafts untouched", async () => {
    const h = await createHarness();
    const world = await announcementWorld(h);
    const manager = await world.manager();

    const opensAt = new Date("2027-01-20T04:30:00.000Z"); // 20 Jan 2027, 10:00 am IST
    const closesAt = new Date("2027-02-10T18:29:00.000Z"); // 10 Feb 2027, 11:59 pm IST
    const submissionsCloseAt = new Date("2027-02-20T18:29:00.000Z"); // 20 Feb 2027, 11:59 pm IST
    const schoolRoundClosesAt = new Date("2027-03-05T18:29:00.000Z"); // 5 Mar 2027, 11:59 pm IST

    await h.db
      .update(competition)
      .set({
        theme: "Kindness to birds in our neighbourhood",
        permittedMaterials: "Watercolours, crayons and pencils on A3 paper.",
        duration: "90 minutes",
        rules: "Make the work yourself without tracing.",
        participation: "both",
        digitalScope: "shortlist_only",
        shortlistPerCategory: 4,
        schoolPositions: 3,
        physicalArtwork: "top_n",
        physicalArtworkTopN: 10,
      })
      .where(eq(competition.id, world.competitionId));
    await h.db
      .delete(competitionKeyDate)
      .where(eq(competitionKeyDate.competitionId, world.competitionId));
    await h.db.insert(competitionKeyDate).values([
      {
        competitionId: world.competitionId,
        kind: "registration_opens",
        at: opensAt,
      },
      {
        competitionId: world.competitionId,
        kind: "registration_closes",
        at: closesAt,
      },
      {
        competitionId: world.competitionId,
        kind: "submissions_close",
        at: submissionsCloseAt,
      },
      {
        competitionId: world.competitionId,
        kind: "school_round_closes",
        at: schoolRoundClosesAt,
      },
    ]);

    // Before site_facts is published, helpContacts stays null (never a placeholder).
    const beforeFacts = await world
      .as(manager)
      .listAnnouncements({ competitionId: world.competitionId });
    if (!beforeFacts.ok) throw new Error(beforeFacts.error);
    expect(beforeFacts.competition.prefill.helpContacts).toBeNull();

    // Publish confirmed site_facts with email and phone.
    const contentManager = await signedInWith(h, {
      role: "content_manager",
      scope: { type: "global" },
    });
    const draftFacts = await h.as(contentManager).saveDraft({
      key: "site_facts",
      body: {
        email: "help@foa.example.test",
        phone: "+91 99999 00001",
        address: "",
        socials: [],
        grievanceOfficer: { name: "", email: "" },
      },
    });
    if (!draftFacts.ok) throw new Error(draftFacts.error);
    const publishedFacts = await h.as(contentManager).publishRevision({
      revisionId: draftFacts.revisionId,
    });
    if (!publishedFacts.ok) throw new Error(publishedFacts.error);

    // Save an existing draft with bespoke manager edits.
    const existingId = await world.draft(manager, {
      subject: "Bespoke draft",
      confirmedTheme: "Manager's edited theme",
      duration: "Custom duration",
      helpContacts: "Ask Meera at meera@example.test",
    });

    const listed = await world
      .as(manager)
      .listAnnouncements({ competitionId: world.competitionId });
    if (!listed.ok) throw new Error(listed.error);
    const { prefill } = listed.competition;

    expect(prefill).toEqual({
      subject: "",
      eventAt: opensAt,
      confirmedTheme: "Kindness to birds in our neighbourhood",
      permittedMaterials: "Watercolours, crayons and pencils on A3 paper.",
      duration: "90 minutes",
      submissionSteps: expect.stringContaining(
        "Only its shortlist is sent online"
      ),
      physicalArtworkRequirements: expect.stringContaining("top 10"),
      deadlines: expect.stringContaining("IST"),
      helpContacts: "Email: help@foa.example.test\nPhone: +91 99999 00001",
      message: null,
    });
    expect(prefill.submissionSteps).toContain("up to 4 entries");
    expect(prefill.submissionSteps).toContain(
      "Make the work yourself without tracing."
    );
    expect(prefill.deadlines).toContain("Registration opens: 20 January 2027");
    expect(prefill.deadlines).toContain(
      "Registration closes: 10 February 2027"
    );
    expect(prefill.deadlines).toContain("Submissions close: 20 February 2027");
    expect(prefill.deadlines).toContain("School round closes: 5 March 2027");

    // Composer form view maps the prefill cleanly and staff can save after adding a subject.
    const view = announcementFormView(prefill);
    expect(view.values.eventAt).toBe("2027-01-20T10:00");
    expect(view.values.confirmedTheme).toBe(
      "Kindness to birds in our neighbourhood"
    );
    expect(
      await world.as(manager).createAnnouncement({
        competitionId: world.competitionId,
        content: { ...prefill, subject: "Competition day details" },
      })
    ).toMatchObject({ ok: true });

    // Existing draft stays untouched.
    const existing = await world
      .as(manager)
      .getAnnouncement({ id: existingId });
    expect(existing).toMatchObject({
      ok: true,
      announcement: {
        content: {
          subject: "Bespoke draft",
          confirmedTheme: "Manager's edited theme",
          duration: "Custom duration",
          helpContacts: "Ask Meera at meera@example.test",
        },
      },
    });
  });
});
