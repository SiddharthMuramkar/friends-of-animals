import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  certificate,
  competitionConsentDocument,
  consentDocument,
  entry,
  fileAsset,
  galleryItem,
  galleryPurge,
  institutionRegistration,
  outbox,
  registration,
} from "@/server/db/schema";
import { emit } from "@/server/outbox/emit";
import { EVENT_PAYLOADS } from "@/server/outbox/events";
import { createHarness } from "@/test/harness";
import { SEED_GUARDIANS } from "../../seed/guardians";
import { SEED_RESULTS } from "../../seed/results";
import {
  formWorld,
  signInReviewer,
  submitScan,
} from "../consent-forms/testing";
import { consentCompetition } from "../consent/testing";
import { confirmedChild, submittedImage } from "../entries/testing";
import { signedInWith } from "../judging/testing";
import { setInstitutionFee } from "../payments/testing";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "../verification/testing";

describe("withdrawing participation consent removes a child from public views", () => {
  it("unpublishes the child's gallery item, queues durable purge, withdraws social export, and leaves other children untouched", async () => {
    const h = await createHarness();
    const competition = await consentCompetition(h, { fee: 0n });
    const family1 = await confirmedChild(h, {
      competition,
      name: "Meera Nair",
    });
    const family2 = await confirmedChild(h, {
      competition,
      name: "Kabir Sen",
    });
    const code1 = await submittedImage(h, family1);
    const code2 = await submittedImage(h, family2);
    await h.drain();
    const entryId1 = await entryIdOf(h, code1);
    const entryId2 = await entryIdOf(h, code2);
    await closeSubmissions(h);
    const verifier = await signedInVerifier(h);
    expect(
      await h.as(verifier).verifyEntry({ entryId: entryId1 })
    ).toMatchObject({ ok: true });
    expect(
      await h.as(verifier).verifyEntry({ entryId: entryId2 })
    ).toMatchObject({ ok: true });

    const curator = h.as(
      await signedInWith(h, {
        role: "content_manager",
        scope: { type: "global" },
      })
    );
    const visitor = h.as(h.visitor());
    const guardian1 = h.as(family1.actor);
    const guardian2 = h.as(family2.actor);

    for (const [guardian, childId] of [
      [guardian1, family1.childId],
      [guardian2, family2.childId],
    ] as const) {
      expect(
        await guardian.giveChildConsent({
          childId,
          competitionId: competition.id,
          purpose: "public_display",
          documentId: competition.guardianDocuments.public_display!,
        })
      ).toMatchObject({ ok: true });
      expect(
        await guardian.giveChildConsent({
          childId,
          competitionId: competition.id,
          purpose: "social_media",
          documentId: competition.guardianDocuments.social_media!,
        })
      ).toMatchObject({ ok: true });
    }

    const pick1 = await curator.pickGalleryEntry({ entryId: entryId1 });
    const pick2 = await curator.pickGalleryEntry({ entryId: entryId2 });
    if (!pick1.ok) throw new Error(pick1.error);
    if (!pick2.ok) throw new Error(pick2.error);
    const ref1 = { itemId: pick1.itemId };
    const ref2 = { itemId: pick2.itemId };

    for (const [ref, title] of [
      [ref1, "Meera's sparrow"],
      [ref2, "Kabir's turtle"],
    ] as const) {
      expect(
        await curator.editGalleryItem({
          ...ref,
          title,
          story: "Kindness to animals.",
          featured: false,
        })
      ).toMatchObject({ ok: true });
    }
    await h.drain();
    expect(await curator.publishGalleryItem(ref1)).toMatchObject({ ok: true });
    expect(await curator.publishGalleryItem(ref2)).toMatchObject({ ok: true });

    const export1 = await curator.queueSocialExport(ref1);
    const export2 = await curator.queueSocialExport(ref2);
    if (!export1.ok) throw new Error(export1.error);
    if (!export2.ok) throw new Error(export2.error);

    expect(await visitor.getPublicGalleryItem(ref1)).not.toBeNull();
    expect(await visitor.getPublicGalleryItem(ref2)).not.toBeNull();

    // Withdraw participation for child 1 only.
    expect(
      await guardian1.withdrawChildConsent({
        childId: family1.childId,
        competitionId: competition.id,
        purpose: "participation",
      })
    ).toEqual({ ok: true, changed: true });

    // Immediate live check before outbox drain.
    expect(await visitor.getPublicGalleryItem(ref1)).toBeNull();
    expect(await visitor.readGalleryImage(ref1)).toMatchObject({ ok: false });
    expect(
      await curator.getSocialExportDownload({ exportId: export1.exportId })
    ).toMatchObject({ ok: false, error: "gallery_unavailable" });
    expect(await visitor.getPublicGalleryItem(ref2)).not.toBeNull();

    expect(await curator.pickGalleryEntry({ entryId: entryId1 })).toMatchObject(
      { ok: false, error: "no_public_display_consent" }
    );

    // Restoring participation before its withdrawal job runs cannot revive an old publication.
    h.clock.advance({ minutes: 1 });
    expect(
      await guardian1.giveChildConsent({
        childId: family1.childId,
        competitionId: competition.id,
        purpose: "participation",
        documentId: competition.guardianDocuments.participation!,
      })
    ).toEqual({ ok: true, changed: true });
    expect(await visitor.getPublicGalleryItem(ref1)).toBeNull();
    expect(await visitor.readGalleryImage(ref1)).toMatchObject({ ok: false });

    // Outbox drain unpublishes item 1, queues and completes CDN purge, and deletes export 1.
    await h.drain();

    const [row1] = await h.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, ref1.itemId));
    const [row2] = await h.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, ref2.itemId));
    expect(row1).toMatchObject({
      status: "unpublished",
      reason: "consent_withdrawn",
    });
    expect(row2).toMatchObject({ status: "published" });

    const purges = await h.db
      .select()
      .from(galleryPurge)
      .where(eq(galleryPurge.itemId, ref1.itemId));
    expect(purges).toHaveLength(1);
    expect(purges[0]?.status).toBe("completed");
    expect(
      h.cdn.purges.some((paths) => paths.includes(`/gallery/${ref1.itemId}`))
    ).toBe(true);

    expect(
      await curator.getSocialExportDownload({ exportId: export1.exportId })
    ).toEqual({ ok: false, error: "not_found" });
    expect(await curator.listSocialExports()).toMatchObject([
      { exportId: export2.exportId, status: "pending" },
    ]);

    const replayWithdrawal = async () => {
      const [withdrawal] = await h.db
        .select()
        .from(outbox)
        .where(eq(outbox.handler, "gallery.withdraw_consent"));
      if (!withdrawal) throw new Error("Expected a participation withdrawal");
      await h.db.transaction((tx) =>
        emit(tx, h.clock, {
          type: "consent.withdrawn",
          aggregate: { type: "consent_event", id: withdrawal.aggregateId },
          payload: EVENT_PAYLOADS["consent.withdrawn"].parse(
            withdrawal.payload
          ),
        })
      );
      await h.drain();
    };

    // A curator may publish a new review after consent is restored.
    expect(await curator.pickGalleryEntry({ entryId: entryId1 })).toMatchObject(
      { ok: true, itemId: ref1.itemId }
    );
    await replayWithdrawal();
    expect(
      await curator.editGalleryItem({
        ...ref1,
        title: "Meera's sparrow",
        story: "Reviewed again after participation was restored.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    expect(await curator.publishGalleryItem(ref1)).toMatchObject({ ok: true });
    const renewed = await curator.queueSocialExport(ref1);
    if (!renewed.ok) throw new Error(renewed.error);

    await replayWithdrawal();
    expect(await visitor.getPublicGalleryItem(ref1)).not.toBeNull();
    expect(await curator.listSocialExports()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          exportId: renewed.exportId,
          status: "pending",
        }),
      ])
    );

    // Existing public_display withdrawal for child 2 still works.
    expect(
      await guardian2.withdrawChildConsent({
        childId: family2.childId,
        competitionId: competition.id,
        purpose: "public_display",
      })
    ).toEqual({ ok: true, changed: true });
    await h.drain();
    const [row2After] = await h.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, ref2.itemId));
    expect(row2After).toMatchObject({
      status: "unpublished",
      reason: "consent_withdrawn",
    });
  });

  it("unpublishes and purges a school-route child's gallery item on staff-recorded participation withdrawal even without a declaration document", async () => {
    const w = await formWorld();
    const { h, target, school, coordinator, formScope } = w;
    expect(await coordinator.declareParticipation(formScope)).toMatchObject({
      ok: true,
    });
    await setInstitutionFee(h, school, 0n);
    expect(
      await coordinator.payInstitutionFees({
        institutionId: school.institutionId,
        reference: school.reference,
      })
    ).toMatchObject({ ok: true });
    const [reg] = await h.db
      .select({ id: registration.id })
      .from(registration)
      .where(
        and(
          eq(registration.participantProfileId, target.studentId),
          eq(registration.competitionId, school.competition.id)
        )
      );
    const entryCode = await submittedImage(h, {
      actor: school.coordinator.actor,
      registrationId: reg!.id,
    });
    await h.drain();
    const entryId = await entryIdOf(h, entryCode);
    await h.db
      .update(entry)
      .set({ status: "foa_verified" })
      .where(eq(entry.id, entryId));
    const { formId, fileId } = await submitScan(w, ["public_display"]);
    await h.db
      .update(fileAsset)
      .set({ status: "clean" })
      .where(eq(fileAsset.id, fileId));
    const reviewer = await signInReviewer(h);
    expect(
      await h
        .as(reviewer.actor)
        .reviewConsentForm({ formId, decision: "accept" })
    ).toMatchObject({ ok: true });

    const curator = h.as(
      await signedInWith(h, {
        role: "content_manager",
        scope: { type: "global" },
      })
    );
    const visitor = h.as(h.visitor());
    const pick = await curator.pickGalleryEntry({ entryId });
    if (!pick.ok) throw new Error(pick.error);
    const ref = { itemId: pick.itemId };
    expect(
      await curator.editGalleryItem({
        ...ref,
        title: "School artwork",
        story: "Painted in class.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    expect(await curator.publishGalleryItem(ref)).toMatchObject({ ok: true });
    expect(await visitor.getPublicGalleryItem(ref)).not.toBeNull();

    // Clear the declaration document reference to prove null documentId still purges.
    await h.db
      .update(institutionRegistration)
      .set({ participationDeclarationDocumentId: null })
      .where(eq(institutionRegistration.id, school.registrationId));

    expect(
      await h.as(reviewer.actor).recordSchoolGuardianWithdrawal({
        schoolReference: school.reference,
        registrationId: reg!.id,
        purpose: "participation",
        verification: "school_confirmed",
      })
    ).toEqual({ ok: true, changed: true });

    expect(await visitor.getPublicGalleryItem(ref)).toBeNull();
    await h.drain();

    const [row] = await h.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, ref.itemId));
    expect(row).toMatchObject({
      status: "unpublished",
      reason: "consent_withdrawn",
    });
    const purges = await h.db
      .select()
      .from(galleryPurge)
      .where(eq(galleryPurge.itemId, ref.itemId));
    expect(purges).toHaveLength(1);
    expect(purges[0]?.status).toBe("completed");
  });

  it("removes the child's public credit from results and certificate verification when participation is withdrawn", async () => {
    const h = await createHarness();
    await h.seed.preview();
    const { slug, competitionId } = SEED_RESULTS;
    const childId = SEED_GUARDIANS.children.teen.profileId;
    const visitor = h.as(h.visitor());
    const guardian = h.as(await h.signIn(SEED_GUARDIANS.guardian));

    const [participationDoc] = await h.db
      .select({ id: consentDocument.id })
      .from(consentDocument)
      .where(eq(consentDocument.purpose, "participation"));
    expect(participationDoc).toBeDefined();
    await h.db
      .insert(competitionConsentDocument)
      .values({
        competitionId,
        purpose: "participation",
        consentDocumentId: participationDoc!.id,
        attachedAt: h.clock.now(),
      })
      .onConflictDoNothing();
    expect(
      await guardian.giveChildConsent({
        childId,
        competitionId,
        purpose: "participation",
        documentId: participationDoc!.id,
      })
    ).toMatchObject({ ok: true });

    const [cert] = await h.db
      .select({ number: certificate.number })
      .from(certificate)
      .where(
        and(
          eq(certificate.participantProfileId, childId),
          eq(certificate.competitionId, competitionId)
        )
      );
    expect(cert).toBeDefined();

    const resultsBefore = await visitor.getPublicResults({ slug });
    expect(
      resultsBefore?.awards.some((a) => a.credit.name === "Rohan D.")
    ).toBe(true);
    expect(
      await visitor.verifyCertificate({ number: cert!.number })
    ).toMatchObject({ outcome: "valid", credit: { name: "Rohan D." } });

    expect(
      await guardian.withdrawChildConsent({
        childId,
        competitionId,
        purpose: "participation",
      })
    ).toEqual({ ok: true, changed: true });

    const resultsAfter = await visitor.getPublicResults({ slug });
    expect(resultsAfter?.awards.some((a) => a.credit.name === "Rohan D.")).toBe(
      false
    );
    expect(resultsAfter?.awards.some((a) => a.credit.name === "Asha Rao")).toBe(
      true
    );
    expect(
      await visitor.verifyCertificate({ number: cert!.number })
    ).toMatchObject({ outcome: "valid", credit: null });
  });
});
