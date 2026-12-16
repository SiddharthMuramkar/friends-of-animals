import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { competition, entry } from "@/server/db/schema";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import {
  individualEntryAtFoa,
  schoolEntriesAtFoa,
  signedInVerifier,
} from "@/server/modules/verification/testing";
import { createHarness, type Harness } from "@/test/harness";

import {
  dispatchArtwork,
  dispatchArtworkIds,
  dispatchArtworks,
  selectedArtworkIds,
} from "./sender-action";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`REDIRECT:${url}`);
  }
}

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string): never => {
    throw new RedirectError(url);
  }),
}));

async function catchRedirect(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof RedirectError) return error.url;
    throw error;
  }
  throw new Error("Expected redirect to be thrown");
}

async function requestSchoolArtworks(h: Harness) {
  const school = await schoolEntriesAtFoa(h);
  const entryIds = [school.entryIds[1]!, school.entryIds[2]!];
  const [row] = await h.db
    .select()
    .from(entry)
    .where(eq(entry.id, entryIds[0]!));
  const competitionId = row!.competitionId;
  await h.db
    .update(competition)
    .set({ physicalArtwork: "all_shortlisted" })
    .where(eq(competition.id, competitionId));
  const verifier = await signedInVerifier(h);
  const manager = await signedInWith(h, managerOf(competitionId));
  for (const entryId of entryIds) {
    const verified = await h.as(verifier).verifyEntry({ entryId });
    if (!verified.ok) throw new Error(JSON.stringify(verified));
  }
  const requested = await h
    .as(manager)
    .requestPhysicalArtwork({ competitionId, entryIds });
  if (!requested.ok) throw new Error(JSON.stringify(requested));
  return {
    coordinator: school.coordinator.actor,
    institutionId: school.ref.institutionId,
    artworks: requested.artworks,
  };
}

describe("artwork dispatch actions", () => {
  it("redirects with result=error without calling recordArtworkDispatch when 0 artworks are selected", async () => {
    const empty = new FormData();
    empty.set("courier", "Blue Dart");
    empty.set("tracking", "BD12345");

    expect(
      await catchRedirect(() => dispatchArtworks("institution", empty))
    ).toBe("/institution/artwork?result=error");

    const blankOnly = new FormData();
    blankOnly.append("artworkId", "");
    blankOnly.set("courier", "India Post");
    blankOnly.set("tracking", "IN12345");

    expect(
      await catchRedirect(() => dispatchArtworks("individual", blankOnly))
    ).toBe("/dashboard/artwork?result=error");

    const getApp = vi.fn();
    expect(
      await catchRedirect(() =>
        dispatchArtworkIds(
          "institution",
          selectedArtworkIds(empty),
          empty,
          getApp
        )
      )
    ).toBe("/institution/artwork?result=error");
    expect(getApp).not.toHaveBeenCalled();
  });

  it("dispatches multiple selected artworks in one recordArtworkDispatch call and redirects with result=ok", async () => {
    const h = await createHarness();
    const { coordinator, artworks } = await requestSchoolArtworks(h);
    const [first, second] = artworks;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    const form = new FormData();
    form.append("artworkId", first!.artworkId);
    form.append("artworkId", second!.artworkId);
    form.set("courier", "  Blue Dart ");
    form.set("tracking", " bd 4321 ");

    const recordArtworkDispatch = vi.fn(
      (
        input: Parameters<ReturnType<Harness["as"]>["recordArtworkDispatch"]>[0]
      ) => h.as(coordinator).recordArtworkDispatch(input)
    );

    expect(
      await catchRedirect(() =>
        dispatchArtworkIds(
          "institution",
          selectedArtworkIds(form),
          form,
          async () => ({ recordArtworkDispatch })
        )
      )
    ).toBe("/institution/artwork?result=ok");

    expect(recordArtworkDispatch).toHaveBeenCalledTimes(1);
    expect(recordArtworkDispatch).toHaveBeenCalledWith({
      artworkIds: [first!.artworkId, second!.artworkId],
      courierName: "  Blue Dart ",
      trackingNumber: " bd 4321 ",
    });

    const after = await h.as(coordinator).listMyArtworks();
    expect(after.artworks).toHaveLength(2);
    for (const work of after.artworks) {
      expect(work).toMatchObject({
        status: "dispatched",
        courierName: "Blue Dart",
        trackingNumber: "BD4321",
      });
    }
  });

  it("keeps the single-item dispatch flow working", async () => {
    const h = await createHarness();
    const individual = await individualEntryAtFoa(h);
    const [row] = await h.db
      .select()
      .from(entry)
      .where(eq(entry.id, individual.entryId));
    const competitionId = row!.competitionId;
    await h.db
      .update(competition)
      .set({ physicalArtwork: "all_shortlisted" })
      .where(eq(competition.id, competitionId));
    const verifier = await signedInVerifier(h);
    const manager = await signedInWith(h, managerOf(competitionId));
    expect(
      await h.as(verifier).verifyEntry({ entryId: individual.entryId })
    ).toMatchObject({ ok: true });
    const requested = await h.as(manager).requestPhysicalArtwork({
      competitionId,
      entryIds: [individual.entryId],
    });
    if (!requested.ok) throw new Error(JSON.stringify(requested));
    const { artworkId } = requested.artworks[0]!;

    const form = new FormData();
    form.set("courier", "India Post");
    form.set("tracking", "IN 9988");

    expect(
      await catchRedirect(() => dispatchArtwork("individual", "", form))
    ).toBe("/dashboard/artwork?result=error");

    expect(
      await catchRedirect(() =>
        dispatchArtworkIds("individual", [artworkId], form, async () =>
          h.as(individual.actor)
        )
      )
    ).toBe("/dashboard/artwork?result=ok");

    expect(await h.as(individual.actor).listMyArtworks()).toMatchObject({
      ok: true,
      artworks: [
        {
          artworkId,
          status: "dispatched",
          courierName: "India Post",
          trackingNumber: "IN9988",
        },
      ],
    });
  });

  it("redirects with result=error when mixed senders are submitted together", async () => {
    const h = await createHarness();
    const school = await requestSchoolArtworks(h);
    const individual = await individualEntryAtFoa(h);
    const [indRow] = await h.db
      .select()
      .from(entry)
      .where(eq(entry.id, individual.entryId));
    const indCompetitionId = indRow!.competitionId;
    await h.db
      .update(competition)
      .set({ physicalArtwork: "all_shortlisted" })
      .where(eq(competition.id, indCompetitionId));
    const verifier = await signedInVerifier(h);
    const manager = await signedInWith(h, managerOf(indCompetitionId));
    expect(
      await h.as(verifier).verifyEntry({ entryId: individual.entryId })
    ).toMatchObject({ ok: true });
    const indRequested = await h.as(manager).requestPhysicalArtwork({
      competitionId: indCompetitionId,
      entryIds: [individual.entryId],
    });
    if (!indRequested.ok) throw new Error(JSON.stringify(indRequested));

    if (individual.actor.kind !== "user") throw new Error("expected user");
    await h.seed.grant(
      { id: individual.actor.userId },
      {
        role: "institution_coordinator",
        scope: { type: "institution", id: school.institutionId },
      }
    );

    const form = new FormData();
    form.append("artworkId", school.artworks[0]!.artworkId);
    form.append("artworkId", indRequested.artworks[0]!.artworkId);
    form.set("courier", "Blue Dart");
    form.set("tracking", "BD7777");

    let recordedResult: unknown;
    const recordArtworkDispatch = vi.fn(
      async (
        input: Parameters<ReturnType<Harness["as"]>["recordArtworkDispatch"]>[0]
      ) => {
        const res = await h.as(individual.actor).recordArtworkDispatch(input);
        recordedResult = res;
        return res;
      }
    );

    expect(
      await catchRedirect(() =>
        dispatchArtworkIds(
          "institution",
          selectedArtworkIds(form),
          form,
          async () => ({ recordArtworkDispatch })
        )
      )
    ).toBe("/institution/artwork?result=error");

    expect(recordedResult).toEqual({ ok: false, error: "mixed_senders" });
    const after = await h.as(school.coordinator).listMyArtworks();
    expect(after.artworks.every((work) => work.status === "requested")).toBe(
      true
    );
  });
});
