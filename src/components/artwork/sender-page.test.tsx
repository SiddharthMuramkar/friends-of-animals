import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { competition, entry } from "@/server/db/schema";
import { managerOf, signedInWith } from "@/server/modules/judging/testing";
import {
  schoolEntriesAtFoa,
  signedInVerifier,
} from "@/server/modules/verification/testing";
import { createHarness } from "@/test/harness";
import { renderHtml, visibleText } from "@/test/render";

import { SenderArtworksView, type SenderArtwork } from "./sender-page";

vi.mock("next-intl/server", () => import("@/test/next-intl-server"));

function makeArtwork(overrides: Partial<SenderArtwork> = {}): SenderArtwork {
  const id = overrides.artworkId ?? "01938a00-0000-7000-8000-000000000001";
  return {
    artworkId: id,
    artworkCode: "ORIG27-A-000001",
    entryCode: "ORIG27-E-000001",
    entryTitle: "Kindness to birds",
    entryId: "01938a00-0000-7000-8000-000000000101",
    competitionId: "01938a00-0000-7000-8000-000000000201",
    registrationId: "01938a00-0000-7000-8000-000000000301",
    institutionRegistrationId: "01938a00-0000-7000-8000-000000000401",
    status: "requested",
    requestedAt: new Date("2027-01-10T06:00:00Z"),
    dispatchDeadline: new Date("2027-01-25T18:29:59Z"),
    packagingInstructions: "Pack flat in rigid cardboard.",
    shippingPayer: "sender",
    facilityAddress: "FOA Sample Facility, Test Road, Mumbai",
    courierName: null,
    trackingNumber: null,
    dispatchedAt: null,
    receivedAt: null,
    overdue: false,
    dispatchedLate: false,
    receivedWithoutDispatch: false,
    familySender: false,
    institutionSender: true,
    returnRequested: false,
    mayRequestReturn: false,
    returnWindow: null,
    ...overrides,
  };
}

function formsOf(html: string): string[] {
  return [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((m) => m[0]);
}

function inputsOf(html: string): string[] {
  return [...html.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
}

function idsOf(html: string): string[] {
  return [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]!);
}

describe("<SenderArtworksView>", () => {
  it("renders a batch dispatch form with checked checkboxes when 2+ requested artworks share an institutionRegistrationId", async () => {
    const h = await createHarness();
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
      expect(await h.as(verifier).verifyEntry({ entryId })).toMatchObject({
        ok: true,
      });
    }
    const requested = await h
      .as(manager)
      .requestPhysicalArtwork({ competitionId, entryIds });
    if (!requested.ok) throw new Error(JSON.stringify(requested));

    const list = await h.as(school.coordinator.actor).listMyArtworks();
    expect(list.artworks).toHaveLength(2);

    const html = await renderHtml(
      <SenderArtworksView
        route="institution"
        result={undefined}
        artworks={list.artworks}
      />
    );

    const forms = formsOf(html);
    expect(forms).toHaveLength(1);
    const batchForm = forms[0]!;
    expect(batchForm).toContain("<fieldset");
    expect(batchForm).toContain("Artworks in this parcel");
    const inputs = inputsOf(batchForm);
    for (const work of list.artworks) {
      const box = inputs.find((tag) =>
        tag.includes(`value="${work.artworkId}"`)
      );
      expect(box).toBeDefined();
      expect(box).toContain('type="checkbox"');
      expect(box).toContain('name="artworkId"');
      expect(box).toContain("checked");
      expect(visibleText(batchForm)).toContain(work.artworkCode);
      expect(visibleText(batchForm)).toContain(work.entryTitle);
      expect(visibleText(batchForm)).toContain(work.entryCode);
    }
    const courierInput = inputs.find((tag) => tag.includes('name="courier"'));
    const trackingInput = inputs.find((tag) => tag.includes('name="tracking"'));
    expect(courierInput).toContain("required");
    expect(trackingInput).toContain("required");
    expect(visibleText(batchForm)).toContain(
      "Record dispatch for selected artworks"
    );

    // Cards remain below with artwork facts, without duplicating dispatch inputs.
    for (const work of list.artworks) {
      expect(html).toContain(`id="artwork-${work.artworkId}"`);
      expect(html).not.toContain(`id="courier-${work.artworkId}"`);
    }
    const ids = idsOf(html);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("renders separate batch forms without mixing senders across two institutionRegistrationIds", async () => {
    const instA = "01938a00-0000-7000-8000-000000000401";
    const instB = "01938a00-0000-7000-8000-000000000402";
    const works = [
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000001",
        artworkCode: "COMP1-A-000001",
        entryCode: "COMP1-E-000001",
        entryTitle: "Sparrows at dawn",
        institutionRegistrationId: instA,
        registrationId: "01938a00-0000-7000-8000-000000000301",
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000002",
        artworkCode: "COMP1-A-000002",
        entryCode: "COMP1-E-000002",
        entryTitle: "Water for puppies",
        institutionRegistrationId: instA,
        registrationId: "01938a00-0000-7000-8000-000000000302",
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000003",
        artworkCode: "COMP2-A-000003",
        entryCode: "COMP2-E-000003",
        entryTitle: "Trees and squirrels",
        institutionRegistrationId: instB,
        registrationId: "01938a00-0000-7000-8000-000000000303",
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000004",
        artworkCode: "COMP2-A-000004",
        entryCode: "COMP2-E-000004",
        entryTitle: "Sheltering stray cats",
        institutionRegistrationId: instB,
        registrationId: "01938a00-0000-7000-8000-000000000304",
      }),
    ];

    const html = await renderHtml(
      <SenderArtworksView
        route="institution"
        result={undefined}
        artworks={works}
      />
    );

    const forms = formsOf(html);
    expect(forms).toHaveLength(2);
    expect(forms[0]).toContain('value="01938a00-0000-7000-8000-000000000001"');
    expect(forms[0]).toContain('value="01938a00-0000-7000-8000-000000000002"');
    expect(forms[0]).not.toContain(
      'value="01938a00-0000-7000-8000-000000000003"'
    );
    expect(forms[0]).not.toContain(
      'value="01938a00-0000-7000-8000-000000000004"'
    );

    expect(forms[1]).toContain('value="01938a00-0000-7000-8000-000000000003"');
    expect(forms[1]).toContain('value="01938a00-0000-7000-8000-000000000004"');
    expect(forms[1]).not.toContain(
      'value="01938a00-0000-7000-8000-000000000001"'
    );
    expect(forms[1]).not.toContain(
      'value="01938a00-0000-7000-8000-000000000002"'
    );

    const text = visibleText(html);
    expect(text).toContain("Dispatch artworks together (1)");
    expect(text).toContain("Dispatch artworks together (2)");

    const ids = idsOf(html);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("does not show a batch form when only 1 requested artwork exists in a group", async () => {
    const instA = "01938a00-0000-7000-8000-000000000401";
    const works = [
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000001",
        status: "requested",
        institutionRegistrationId: instA,
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000002",
        artworkCode: "ORIG27-A-000002",
        status: "dispatched",
        courierName: "India Post",
        trackingNumber: "IN1234",
        dispatchedAt: new Date("2027-01-12T06:00:00Z"),
        institutionRegistrationId: instA,
      }),
    ];

    const html = await renderHtml(
      <SenderArtworksView
        route="institution"
        result={undefined}
        artworks={works}
      />
    );

    expect(html).not.toContain("<fieldset");
    expect(html).not.toContain('type="checkbox"');
    expect(visibleText(html)).not.toContain("Dispatch artworks together");
    expect(formsOf(html)).toHaveLength(1);
    expect(html).toContain('id="courier-01938a00-0000-7000-8000-000000000001"');
    expect(visibleText(html)).toContain("Record dispatch");
  });

  it("shows a batch form for a multi-artwork group alongside a single-item form for a 1-artwork group with unique IDs", async () => {
    const instA = "01938a00-0000-7000-8000-000000000401";
    const instB = "01938a00-0000-7000-8000-000000000402";
    const works = [
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000001",
        institutionRegistrationId: instA,
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000002",
        artworkCode: "ORIG27-A-000002",
        institutionRegistrationId: instA,
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000003",
        artworkCode: "PAWS27-A-000003",
        institutionRegistrationId: instB,
      }),
    ];

    const html = await renderHtml(
      <SenderArtworksView
        route="institution"
        result={undefined}
        artworks={works}
      />
    );

    const forms = formsOf(html);
    expect(forms).toHaveLength(2);
    expect(forms[0]).toContain("<fieldset");
    expect(forms[1]).toContain(
      'id="courier-01938a00-0000-7000-8000-000000000003"'
    );
    const ids = idsOf(html);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("does not allow a guardian on the individual route to dispatch school-route artworks", async () => {
    const instA = "01938a00-0000-7000-8000-000000000401";
    const works = [
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000001",
        institutionRegistrationId: instA,
        familySender: true,
        institutionSender: false,
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000002",
        artworkCode: "ORIG27-A-000002",
        institutionRegistrationId: instA,
        familySender: true,
        institutionSender: false,
      }),
    ];

    const html = await renderHtml(
      <SenderArtworksView
        route="individual"
        result={undefined}
        artworks={works}
      />
    );

    expect(formsOf(html)).toHaveLength(0);
    expect(html).not.toContain('type="checkbox"');
  });

  it("keeps individual-route artworks with distinct registrationIds in separate single-item forms", async () => {
    const works = [
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000001",
        institutionRegistrationId: null,
        registrationId: "01938a00-0000-7000-8000-000000000301",
        familySender: true,
        institutionSender: false,
      }),
      makeArtwork({
        artworkId: "01938a00-0000-7000-8000-000000000002",
        artworkCode: "ORIG27-A-000002",
        institutionRegistrationId: null,
        registrationId: "01938a00-0000-7000-8000-000000000302",
        familySender: true,
        institutionSender: false,
      }),
    ];

    const html = await renderHtml(
      <SenderArtworksView
        route="individual"
        result={undefined}
        artworks={works}
      />
    );

    expect(html).not.toContain("<fieldset");
    expect(formsOf(html)).toHaveLength(2);
  });
});
