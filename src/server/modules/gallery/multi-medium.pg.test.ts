import { randomInt } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  entry,
  fileAsset,
  fileDerivative,
  galleryItem,
  galleryPurge,
} from "@/server/db/schema";
import { uuidv7 } from "@/server/ids";
import { createPgWorld, type PgWorld } from "@/test/pg";
import { adultForm, openToIndividuals } from "../participants/testing";
import {
  ESSAY_PDF_UPLOAD,
  putEntryImage,
  VIDEO_UPLOAD,
} from "../entries/testing";

let world: PgWorld;
beforeAll(async () => {
  world = createPgWorld();
  await world.deps.settings.set("privacy.erasureEnabled", true);
});
afterAll(async () => {
  await world.close();
});

function randomCode() {
  const letters = Array.from({ length: 3 }, () =>
    String.fromCharCode(65 + randomInt(26))
  ).join("");
  return `GM${letters}${randomInt(10, 99)}`;
}

async function createCurator() {
  const member = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(member, {
    role: "content_manager",
    scope: { type: "global" },
  });
  await world.seed.authenticator(member);
  return world.as(await world.signedIn(member, { secondFactor: true }));
}

async function createOfficer() {
  const member = await world.seed.member({ email: world.uniqueEmail() });
  await world.seed.grant(member, {
    role: "grievance_officer",
    scope: { type: "global" },
  });
  await world.seed.authenticator(member);
  return world.as(await world.signedIn(member, { secondFactor: true }));
}

describe("multi-medium gallery on real Postgres (#561)", () => {
  it("enforces DB CHECK constraints on gallery_item media_kind, file_id, and essay_excerpt", async () => {
    const code = randomCode();
    const competition = await openToIndividuals(world, {
      code,
      name: `Gallery constraint ${code}`,
      fee: 0n,
      publicDisplay: true,
      disciplines: ["photography", "essay"],
      guardianDocuments: ["participation", "public_display"],
    });
    const owner = await world.signedIn(
      await world.seed.member({ email: world.uniqueEmail() })
    );
    const reg = await world
      .as(owner)
      .registerAsIndividual(adultForm(competition));
    if (!reg.ok) throw new Error(reg.error);
    expect(
      await world.as(owner).payForMyRegistration({
        registrationId: reg.registrationId,
      })
    ).toMatchObject({ ok: true });
    const submitted = await world.as(owner).submitEssayText({
      registrationId: reg.registrationId,
      discipline: "essay",
      title: "Constraint test essay",
      description: "Testing DB constraints.",
      essay: "Water bowls help animals stay cool in summer.",
    });
    if (!submitted.ok) throw new Error(submitted.error);
    const [work] = await world.db
      .select()
      .from(entry)
      .where(eq(entry.registrationId, reg.registrationId));
    await world.db
      .update(entry)
      .set({ status: "foa_verified" })
      .where(eq(entry.id, work!.id));

    const curator = await createCurator();
    const picked = await curator.pickGalleryEntry({ entryId: work!.id });
    if (!picked.ok) throw new Error(picked.error);
    const [validRow] = await world.db
      .select()
      .from(galleryItem)
      .where(eq(galleryItem.id, picked.itemId));
    expect(validRow).toMatchObject({ mediaKind: "typed_essay", fileId: null });

    // 1. typed_essay with blank essay_excerpt must fail gallery_item_media_content
    await expect(
      world.db
        .update(galleryItem)
        .set({ essayExcerpt: "   " })
        .where(eq(galleryItem.id, picked.itemId))
    ).rejects.toThrow();

    // 2. typed_essay with NULL essay_excerpt must fail gallery_item_media_content
    await expect(
      world.db
        .update(galleryItem)
        .set({ essayExcerpt: null })
        .where(eq(galleryItem.id, picked.itemId))
    ).rejects.toThrow();

    // 3. typed_essay over 20,000 chars must fail gallery_item_essay_excerpt_length
    await expect(
      world.db
        .update(galleryItem)
        .set({ essayExcerpt: "a".repeat(20_001) })
        .where(eq(galleryItem.id, picked.itemId))
    ).rejects.toThrow();

    // 4. image/video/essay_pdf with NULL file_id must fail gallery_item_media_content
    for (const kind of ["image", "video", "essay_pdf"] as const) {
      await expect(
        world.db.insert(galleryItem).values({
          id: uuidv7(world.deps.clock.now()),
          entryId: work!.id,
          consentEventId: validRow!.consentEventId,
          fileId: null,
          mediaKind: kind,
          essayExcerpt: null,
          status: "draft",
          title: "Invalid row",
          story: "",
          reviewed: false,
          featured: false,
          createdAt: world.deps.clock.now(),
          updatedAt: world.deps.clock.now(),
        })
      ).rejects.toThrow();
    }
  });

  it("curates, publishes, serves, and purges/erases image, video, essay PDF, and typed essay items end to end", async () => {
    const code = randomCode();
    const competition = await openToIndividuals(world, {
      code,
      name: `Gallery multi ${code}`,
      fee: 0n,
      publicDisplay: true,
      disciplines: ["photography", "videography", "essay"],
      guardianDocuments: ["participation", "public_display"],
    });
    const curator = await createCurator();
    const officer = await createOfficer();
    const visitor = world.as({
      kind: "visitor",
      meta: { ip: "198.51.100.77", userAgent: "vitest" },
    });

    type KindFixture = {
      kind: "image" | "video" | "essay_pdf" | "typed_essay";
      account: Awaited<ReturnType<PgWorld["seed"]["member"]>>;
      actor: Awaited<ReturnType<PgWorld["signedIn"]>>;
      entryId: string;
      itemId: string;
      fileId: string | null;
    };

    const fixtures: KindFixture[] = [];
    for (const kind of [
      "image",
      "video",
      "essay_pdf",
      "typed_essay",
    ] as const) {
      const account = await world.seed.member({ email: world.uniqueEmail() });
      const actor = await world.signedIn(account);
      const reg = await world
        .as(actor)
        .registerAsIndividual(adultForm(competition));
      if (!reg.ok) throw new Error(reg.error);
      expect(
        await world.as(actor).payForMyRegistration({
          registrationId: reg.registrationId,
        })
      ).toMatchObject({ ok: true });

      if (kind === "typed_essay") {
        const res = await world.as(actor).submitEssayText({
          registrationId: reg.registrationId,
          discipline: "essay",
          title: `Work ${kind}`,
          description: `Description ${kind}`,
          essay: "Kindness to animals starts in our neighbourhood.",
        });
        if (!res.ok) throw new Error(res.error);
      } else {
        const uploadOpts =
          kind === "video"
            ? VIDEO_UPLOAD
            : kind === "essay_pdf"
              ? ESSAY_PDF_UPLOAD
              : {};
        const put = await putEntryImage(
          world,
          { actor, registrationId: reg.registrationId },
          uploadOpts
        );
        const completed = await world.as(actor).completeEntryUpload(put);
        if (!completed.ok) throw new Error(completed.error);
      }
      await world.drain();

      const [work] = await world.db
        .select()
        .from(entry)
        .where(eq(entry.registrationId, reg.registrationId));
      await world.db
        .update(entry)
        .set({ status: "foa_verified" })
        .where(eq(entry.id, work!.id));

      const picked = await curator.pickGalleryEntry({ entryId: work!.id });
      if (!picked.ok) throw new Error(`${kind} pick failed: ${picked.error}`);
      expect(picked.mediaKind).toBe(kind);
      expect(
        await curator.editGalleryItem({
          itemId: picked.itemId,
          title: `Published ${kind}`,
          story: `Story for ${kind}`,
          featured: false,
        })
      ).toMatchObject({ ok: true });
      await world.drain();
      expect(
        await curator.publishGalleryItem({ itemId: picked.itemId })
      ).toMatchObject({ ok: true });

      const [row] = await world.db
        .select()
        .from(galleryItem)
        .where(eq(galleryItem.id, picked.itemId));
      fixtures.push({
        kind,
        account,
        actor,
        entryId: work!.id,
        itemId: picked.itemId,
        fileId: row!.fileId,
      });
    }

    // All 4 items are publicly visible and readable!
    for (const fx of fixtures) {
      const pub = await visitor.getPublicGalleryItem({ itemId: fx.itemId });
      expect(pub?.mediaKind).toBe(fx.kind);
    }

    // Withdraw public_display consent on video & typed_essay -> unpublished + purged immediately.
    for (const kind of ["video", "typed_essay"] as const) {
      const fx = fixtures.find((f) => f.kind === kind)!;
      expect(
        await world.as(fx.actor).withdrawMyPublicUseConsent({
          competitionId: competition.id,
          purpose: "public_display",
        })
      ).toMatchObject({ ok: true, changed: true });
      expect(
        await visitor.getPublicGalleryItem({ itemId: fx.itemId })
      ).toBeNull();
      await world.drain();
      const [row] = await world.db
        .select()
        .from(galleryItem)
        .where(eq(galleryItem.id, fx.itemId));
      expect(row).toMatchObject({
        status: "unpublished",
        reason: "consent_withdrawn",
      });
      const purges = await world.db
        .select()
        .from(galleryPurge)
        .where(eq(galleryPurge.itemId, fx.itemId));
      expect(purges).toHaveLength(1);
      expect(purges[0]?.status).toBe("completed");
    }

    // Execute full subject erasure on image & essay_pdf -> gallery_item deleted, derivatives deleted, durable purge completed!
    for (const kind of ["image", "essay_pdf"] as const) {
      const fx = fixtures.find((f) => f.kind === kind)!;
      const filed = await world.as(fx.actor).submitPrivacyRequest({
        type: "erasure",
        subject: { kind: "self" },
      });
      if (!filed.ok) throw new Error("Cannot file erasure");
      await officer.startPrivacyRequest({ id: filed.requestId });
      const preview = await officer.previewErasure({ id: filed.requestId });
      if (!preview.ok) throw new Error("Cannot preview erasure");
      expect(
        await officer.executeErasure({
          id: filed.requestId,
          fingerprint: preview.preview.plan.fingerprint,
        })
      ).toEqual({ ok: true });
      await world.drain();

      expect(
        await visitor.getPublicGalleryItem({ itemId: fx.itemId })
      ).toBeNull();
      expect(
        await world.db
          .select()
          .from(galleryItem)
          .where(eq(galleryItem.id, fx.itemId))
      ).toEqual([]);
      if (fx.fileId) {
        expect(
          await world.db
            .select()
            .from(fileAsset)
            .where(eq(fileAsset.id, fx.fileId))
        ).toEqual([]);
        expect(
          await world.db
            .select()
            .from(fileDerivative)
            .where(inArray(fileDerivative.fileAssetId, [fx.fileId]))
        ).toEqual([]);
      }
      const purges = await world.db
        .select()
        .from(galleryPurge)
        .where(eq(galleryPurge.itemId, fx.itemId));
      expect(purges).toHaveLength(1);
      expect(purges[0]?.status).toBe("completed");
    }
  });
});
