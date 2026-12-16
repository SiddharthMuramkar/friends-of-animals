import { and, eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import {
  competitionAgeGroup,
  competitionConsentDocument,
  consentEvent,
  entry,
  entryFile,
  fileAsset,
  fileDerivative,
  galleryItem,
  guardianLink,
  participantProfile,
  registration,
  user,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { seedGallery, SEED_GALLERY } from "@/server/seed/gallery";
import { createHarness, type Harness } from "@/test/harness";
import { seedAuctionResults } from "@/test/seed-auction-results";
import {
  formWorld,
  signInReviewer,
  submitScan,
} from "../consent-forms/testing";
import { consentCompetition } from "../consent/testing";
import { confirmedChild, submittedImage } from "../entries/testing";
import type { StoredDerivativeKind } from "../files/domain/derivatives";
import { derivativeKeyFor } from "../files/domain/media-work";
import { storageKeyFor, storagePrefixOf } from "../files/domain/storage-key";
import { readAll } from "../files/process-image";
import { signedInWith } from "../judging/testing";
import { setInstitutionFee } from "../payments/testing";
import {
  closeSubmissions,
  entryIdOf,
  signedInVerifier,
} from "../verification/testing";

async function addSyntheticItems(h: Harness, count: number, prefixTag: string) {
  const [sample] = await h.db
    .select({
      item: galleryItem,
      entry,
      registration,
      profile: participantProfile,
      file: fileAsset,
    })
    .from(galleryItem)
    .innerJoin(entry, eq(galleryItem.entryId, entry.id))
    .innerJoin(registration, eq(entry.registrationId, registration.id))
    .innerJoin(
      participantProfile,
      eq(entry.participantProfileId, participantProfile.id)
    )
    .innerJoin(fileAsset, eq(galleryItem.fileId, fileAsset.id))
    .where(eq(galleryItem.id, SEED_GALLERY.items[0]));
  if (!sample) throw new Error("Missing seeded sample gallery item");

  const copies = await h.db
    .select()
    .from(fileDerivative)
    .where(eq(fileDerivative.fileAssetId, sample.file.id));
  const ready = await Promise.all(
    copies.map(async (copy) => ({
      copy,
      bytes: await readAll(
        await h.storage.read({ bucket: copy.bucket, key: copy.storageKey })
      ),
    }))
  );

  const comp = await consentCompetition(h, {
    fee: 0n,
    ageGroups: [{ label: "Adults", minAge: 18, maxAge: 99 }],
  });
  const [group] = await h.db
    .select()
    .from(competitionAgeGroup)
    .where(eq(competitionAgeGroup.competitionId, comp.id));
  const [doc] = await h.db
    .select()
    .from(competitionConsentDocument)
    .where(eq(competitionConsentDocument.competitionId, comp.id))
    .then((rows) => rows.filter((row) => row.purpose === "public_display"));
  if (!group || !doc) throw new Error("Missing competition fixtures");

  const now = h.clock.now();
  const id = () => uuidv7(now);
  const prefix = storagePrefixOf(sample.file);
  const records = Array.from({ length: count }, (_, i) => {
    const accountId = id();
    const profileId = id();
    const registrationId = id();
    const entryId = id();
    const fileId = id();
    const grantId = id();
    const itemId = id();
    const suffix = String(i).padStart(6, "0");
    for (const { copy, bytes } of ready) {
      h.storage.plant({
        bucket: copy.bucket,
        key: derivativeKeyFor({
          prefix,
          fileId,
          kind: copy.kind as StoredDerivativeKind,
        }),
        bytes,
        contentType: copy.contentType,
      });
    }
    return {
      account: {
        id: accountId,
        name: `Artist ${prefixTag} ${i}`,
        email: `batch-${prefixTag.toLowerCase()}-${i}@example.test`,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
      profile: {
        ...sample.profile,
        id: profileId,
        ownerUserId: accountId,
        participantCode: `FOA-P-28${prefixTag.slice(0, 2).toUpperCase()}${String(i).padStart(4, "0")}`,
        identityHash: `batch-${prefixTag}-${i}`,
        fullName: `Artist ${prefixTag} ${i}`,
      },
      registration: {
        ...sample.registration,
        id: registrationId,
        participantProfileId: profileId,
        competitionId: comp.id,
        ageGroupId: group.id,
        registrationNumber: `${comp.code}-R-${suffix}`,
      },
      entry: {
        ...sample.entry,
        id: entryId,
        code: `${comp.code}-E-${suffix}`,
        registrationId,
        competitionId: comp.id,
        participantProfileId: profileId,
      },
      file: {
        ...sample.file,
        id: fileId,
        ownerUserId: accountId,
        storageKey: storageKeyFor({ prefix, purpose: "entry_image", fileId }),
      },
      entryFile: {
        id: id(),
        entryId,
        fileAssetId: fileId,
        attemptNumber: 1,
        kind: "image" as const,
        status: "live" as const,
        uploadCompletedAt: now,
        becameLiveAt: now,
        createdAt: now,
        updatedAt: now,
      },
      derivatives: copies.map((copy) => ({
        ...copy,
        id: id(),
        fileAssetId: fileId,
        storageKey: derivativeKeyFor({
          prefix,
          fileId,
          kind: copy.kind as StoredDerivativeKind,
        }),
      })),
      consent: {
        id: grantId,
        subjectType: "user" as const,
        subjectId: accountId,
        giverUserId: accountId,
        competitionId: comp.id,
        purpose: "public_display" as const,
        documentId: doc.consentDocumentId,
        action: "given" as const,
        method: "web_form" as const,
        occurredAt: now,
      },
      item: {
        ...sample.item,
        id: itemId,
        entryId,
        fileId,
        consentEventId: grantId,
        featured: false,
      },
    };
  });

  await h.db.transaction(async (tx) => {
    await tx.insert(user).values(records.map((r) => r.account));
    await tx.insert(participantProfile).values(records.map((r) => r.profile));
    await tx.insert(registration).values(records.map((r) => r.registration));
    await tx.insert(entry).values(records.map((r) => r.entry));
    await tx.insert(fileAsset).values(records.map((r) => r.file));
    await tx.insert(entryFile).values(records.map((r) => r.entryFile));
    await tx
      .insert(fileDerivative)
      .values(records.flatMap((r) => r.derivatives));
    await tx.insert(consentEvent).values(records.map((r) => r.consent));
    await tx.insert(galleryItem).values(records.map((r) => r.item));
  });

  return records.map((r) => r.item.id);
}

describe("listPublicGallery batching (D16)", () => {
  it("uses O(1) database queries as the number of gallery items grows from 3 to 13", async () => {
    const h = await createHarness();
    await seedAuctionResults(h.deps);
    await seedGallery(h.deps);
    const visitor = h.as(h.visitor());

    const querySpy = vi.spyOn(h.db.$client, "query");
    try {
      const small = await visitor.listPublicGallery();
      const queriesFor3 = querySpy.mock.calls.length;
      expect(small.items).toHaveLength(3);

      querySpy.mockClear();
      await addSyntheticItems(h, 10, "AA");

      querySpy.mockClear();
      const larger = await visitor.listPublicGallery();
      const queriesFor13 = querySpy.mock.calls.length;
      expect(larger.items).toHaveLength(13);

      // Query count must stay constant (O(1)), not grow with the number of items.
      expect(queriesFor13).toBe(queriesFor3);
      expect(queriesFor13).toBeLessThanOrEqual(10);
    } finally {
      querySpy.mockRestore();
    }
  });

  it("matches single-item eligibility, credits and safeguarding exclusions across guardian, school and adult routes", async () => {
    const h = await createHarness();
    await seedAuctionResults(h.deps);
    await seedGallery(h.deps);
    const visitor = h.as(h.visitor());

    // 1. Seeded gallery has adult + guardian-route minor + guardian-route minor with school & city.
    const listedSeed = await visitor.listPublicGallery();
    expect(listedSeed.items).toHaveLength(3);
    for (const item of listedSeed.items) {
      const single = await visitor.getPublicGalleryItem({
        itemId: item.itemId,
      });
      expect(item).toEqual(single);
    }

    // 2. Guardian-route minor: participation withdrawal, restore-without-republish,
    // display_school withdrawal, and revoked guardian link all behave identically.
    const comp = await consentCompetition(h, { fee: 0n });
    const familyKeep = await confirmedChild(h, {
      competition: comp,
      name: "Aanya Verma",
    });
    const familyWithdrawPart = await confirmedChild(h, {
      competition: comp,
      name: "Rohan Iyer",
    });
    const familyRevokeLink = await confirmedChild(h, {
      competition: comp,
      name: "Neha Rao",
    });
    const codeKeep = await submittedImage(h, familyKeep);
    const codePart = await submittedImage(h, familyWithdrawPart);
    const codeRevoke = await submittedImage(h, familyRevokeLink);
    await h.drain();
    const entryKeep = await entryIdOf(h, codeKeep);
    const entryPart = await entryIdOf(h, codePart);
    const entryRevoke = await entryIdOf(h, codeRevoke);
    await closeSubmissions(h);
    const verifier = await signedInVerifier(h);
    for (const entryId of [entryKeep, entryPart, entryRevoke]) {
      expect(await h.as(verifier).verifyEntry({ entryId })).toMatchObject({
        ok: true,
      });
    }

    await h.db
      .update(participantProfile)
      .set({ schoolName: "Green Valley School", city: "Pune" })
      .where(eq(participantProfile.id, familyKeep.childId));

    for (const fam of [familyKeep, familyWithdrawPart, familyRevokeLink]) {
      expect(
        await h.as(fam.actor).giveChildConsent({
          childId: fam.childId,
          competitionId: comp.id,
          purpose: "public_display",
          documentId: comp.guardianDocuments.public_display!,
        })
      ).toMatchObject({ ok: true });
    }
    for (const purpose of ["display_school", "display_city"] as const) {
      expect(
        await h.as(familyKeep.actor).giveChildConsent({
          childId: familyKeep.childId,
          competitionId: comp.id,
          purpose,
          documentId: comp.guardianDocuments.public_display!,
        })
      ).toMatchObject({ ok: true });
    }

    const curator = h.as(
      await signedInWith(h, {
        role: "content_manager",
        scope: { type: "global" },
      })
    );
    const pickAndPublish = async (entryId: string, title: string) => {
      const picked = await curator.pickGalleryEntry({ entryId });
      if (!picked.ok) throw new Error(picked.error);
      expect(
        await curator.editGalleryItem({
          itemId: picked.itemId,
          title,
          story: "Kindness matters.",
          featured: false,
        })
      ).toMatchObject({ ok: true });
      await h.drain();
      expect(
        await curator.publishGalleryItem({ itemId: picked.itemId })
      ).toMatchObject({ ok: true });
      return picked.itemId;
    };

    const keepItemId = await pickAndPublish(entryKeep, "Aanya's bird");
    const partItemId = await pickAndPublish(entryPart, "Rohan's puppy");
    const revokeItemId = await pickAndPublish(entryRevoke, "Neha's kitten");

    // Withdraw display_school only on keepItem -> city remains, school drops.
    expect(
      await h.as(familyKeep.actor).withdrawChildConsent({
        childId: familyKeep.childId,
        competitionId: comp.id,
        purpose: "display_school",
      })
    ).toMatchObject({ ok: true });

    // Withdraw participation on partItem (without draining outbox!) -> excluded immediately.
    expect(
      await h.as(familyWithdrawPart.actor).withdrawChildConsent({
        childId: familyWithdrawPart.childId,
        competitionId: comp.id,
        purpose: "participation",
      })
    ).toMatchObject({ ok: true });

    // Revoke guardian link on revokeItem -> excluded immediately.
    await h.db
      .update(guardianLink)
      .set({ revokedAt: h.clock.now() })
      .where(eq(guardianLink.participantProfileId, familyRevokeLink.childId));

    const beforeRestore = await visitor.listPublicGallery();
    const idsBefore = new Set(beforeRestore.items.map((i) => i.itemId));
    expect(idsBefore.has(keepItemId)).toBe(true);
    expect(idsBefore.has(partItemId)).toBe(false);
    expect(idsBefore.has(revokeItemId)).toBe(false);
    expect(
      beforeRestore.items.find((i) => i.itemId === keepItemId)?.credit
    ).toEqual({ name: "Isha D.", city: "Pune", country: "IN" });
    expect(beforeRestore.items.find((i) => i.itemId === keepItemId)).toEqual(
      await visitor.getPublicGalleryItem({ itemId: keepItemId })
    );
    expect(
      await visitor.getPublicGalleryItem({ itemId: partItemId })
    ).toBeNull();
    expect(
      await visitor.getPublicGalleryItem({ itemId: revokeItemId })
    ).toBeNull();

    // Restoring participation before worker unpublishes MUST NOT resurrect partItem.
    h.clock.advance({ minutes: 1 });
    expect(
      await h.as(familyWithdrawPart.actor).giveChildConsent({
        childId: familyWithdrawPart.childId,
        competitionId: comp.id,
        purpose: "participation",
        documentId: comp.guardianDocuments.participation!,
      })
    ).toEqual({ ok: true, changed: true });

    const afterRestore = await visitor.listPublicGallery();
    expect(afterRestore.items.some((i) => i.itemId === partItemId)).toBe(false);
    expect(
      await visitor.getPublicGalleryItem({ itemId: partItemId })
    ).toBeNull();
  });

  it("handles school-route paper-form consent and staff-recorded participation withdrawal identically in listPublicGallery", async () => {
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
    await h.db
      .update(participantProfile)
      .set({ schoolName: "Banyan Tree School", city: "Jaipur" })
      .where(eq(participantProfile.id, target.studentId));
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

    const { formId, fileId } = await submitScan(w, [
      "public_display",
      "display_city",
    ]);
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
    expect(
      await curator.editGalleryItem({
        itemId: pick.itemId,
        title: "School watercolour",
        story: "Painted in class.",
        featured: false,
      })
    ).toMatchObject({ ok: true });
    await h.drain();
    expect(
      await curator.publishGalleryItem({ itemId: pick.itemId })
    ).toMatchObject({ ok: true });

    const listed = await visitor.listPublicGallery();
    const single = await visitor.getPublicGalleryItem({ itemId: pick.itemId });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toEqual(single);
    expect(listed.items[0]?.credit).toMatchObject({ city: "Jaipur" });
    expect(listed.items[0]?.credit.school).toBeUndefined();

    // Staff-recorded participation withdrawal excludes immediately before outbox drain.
    expect(
      await h.as(reviewer.actor).recordSchoolGuardianWithdrawal({
        schoolReference: school.reference,
        registrationId: reg!.id,
        purpose: "participation",
        verification: "school_confirmed",
      })
    ).toEqual({ ok: true, changed: true });

    expect((await visitor.listPublicGallery()).items).toEqual([]);
    expect(
      await visitor.getPublicGalleryItem({ itemId: pick.itemId })
    ).toBeNull();
  });

  it("shows adult school, city and country with consent and omits them without consent across single and batched gallery reads", async () => {
    const h = await createHarness();
    await seedAuctionResults(h.deps);
    await seedGallery(h.deps);

    // Seeded adult item (items[0], Asha Rao) starts with public_display only.
    const itemId = SEED_GALLERY.items[0];
    const [row] = await h.db
      .select({
        entryId: galleryItem.entryId,
        competitionId: entry.competitionId,
        profileId: participantProfile.id,
        ownerUserId: participantProfile.ownerUserId,
      })
      .from(galleryItem)
      .innerJoin(entry, eq(galleryItem.entryId, entry.id))
      .innerJoin(
        participantProfile,
        eq(entry.participantProfileId, participantProfile.id)
      )
      .where(eq(galleryItem.id, itemId));
    if (!row?.ownerUserId) throw new Error("Missing seeded adult item");

    await h.db
      .update(participantProfile)
      .set({
        schoolName: "City Art College",
        city: "Bengaluru",
        country: "IN",
      })
      .where(eq(participantProfile.id, row.profileId));

    const [doc] = await h.db
      .select({ id: competitionConsentDocument.consentDocumentId })
      .from(competitionConsentDocument)
      .where(
        and(
          eq(competitionConsentDocument.competitionId, row.competitionId),
          eq(competitionConsentDocument.purpose, "public_display")
        )
      );
    if (!doc) throw new Error("Missing public_display pin");

    const visitor = h.as(h.visitor());
    const readBoth = async () => {
      const single = await visitor.getPublicGalleryItem({ itemId });
      const listed = (await visitor.listPublicGallery()).items.find(
        (i) => i.itemId === itemId
      );
      expect(listed).toEqual(single);
      return single?.credit;
    };

    // With public_display only: school, city and country are omitted.
    expect(await readBoth()).toEqual({ name: "Asha Rao" });

    // Unapproved display_city (staff_recorded instead of web_form) omits BOTH city and country.
    h.clock.advance({ minutes: 1 });
    await h.db.insert(consentEvent).values({
      id: uuidv7(h.clock.now()),
      subjectType: "user",
      subjectId: row.ownerUserId,
      giverUserId: row.ownerUserId,
      competitionId: row.competitionId,
      purpose: "display_city",
      documentId: doc.id,
      action: "given",
      method: "staff_recorded",
      occurredAt: h.clock.now(),
    });
    expect(await readBoth()).toEqual({ name: "Asha Rao" });

    // Adult grants display_school and display_city by web_form: all three appear identically in both paths.
    h.clock.advance({ minutes: 1 });
    await h.db.insert(consentEvent).values([
      {
        id: uuidv7(h.clock.now()),
        subjectType: "user",
        subjectId: row.ownerUserId,
        giverUserId: row.ownerUserId,
        competitionId: row.competitionId,
        purpose: "display_school",
        documentId: doc.id,
        action: "given",
        method: "web_form",
        occurredAt: h.clock.now(),
      },
      {
        id: uuidv7(h.clock.now()),
        subjectType: "user",
        subjectId: row.ownerUserId,
        giverUserId: row.ownerUserId,
        competitionId: row.competitionId,
        purpose: "display_city",
        documentId: doc.id,
        action: "given",
        method: "web_form",
        occurredAt: h.clock.now(),
      },
    ]);
    expect(await readBoth()).toEqual({
      name: "Asha Rao",
      school: "City Art College",
      city: "Bengaluru",
      country: "IN",
    });
  });
});
